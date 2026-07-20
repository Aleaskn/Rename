import path from "node:path";
import { app, BrowserWindow, dialog, ipcMain, Menu, nativeImage, Notification, shell, Tray } from "electron";
import sharp from "sharp";
import { RenameEngine } from "./engine";
import { OllamaClient } from "./ollama";
import { StateStore } from "./store";
import type { AppSettings, AppSnapshot, HistoryEntry } from "./types";

let mainWindow: BrowserWindow | null = null;
let tray: Tray | null = null;
let store: StateStore;
let ollama: OllamaClient;
let engine: RenameEngine;
let ollamaAvailable = false;
let modelAvailable = false;
let pullProgress: number | null = null;
let quitting = false;

const singleInstance = app.requestSingleInstanceLock();
if (!singleInstance) app.quit();

app.on("second-instance", () => showWindow());

app.whenReady().then(async () => {
  store = new StateStore(app.getPath("userData"));
  await store.load();
  const settings = store.snapshot().settings;
  ollama = new OllamaClient(settings.ollamaBaseUrl);
  engine = new RenameEngine(store, ollama);
  configureEngineEvents();
  registerIpc();
  await createTray();
  createWindow();
  applyLoginSetting(settings.launchAtLogin);
  await refreshOllamaState();
  await engine.start().catch((error) => notifyError(error instanceof Error ? error.message : String(error)));
  broadcast();
});

app.on("before-quit", () => { quitting = true; });
app.on("window-all-closed", () => {
  // L'app resta attiva nella barra di sistema finché l'utente non sceglie Esci.
});
app.on("activate", () => showWindow());

function createWindow(): void {
  mainWindow = new BrowserWindow({
    width: 920,
    height: 760,
    minWidth: 760,
    minHeight: 620,
    title: "Rename AI",
    show: false,
    backgroundColor: "#f4f1eb",
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
    },
  });
  mainWindow.removeMenu();
  const developmentUrl = process.env.VITE_DEV_SERVER_URL;
  if (developmentUrl) void mainWindow.loadURL(developmentUrl);
  else void mainWindow.loadFile(path.join(__dirname, "../dist-renderer/index.html"));
  mainWindow.once("ready-to-show", () => mainWindow?.show());
  mainWindow.webContents.on("did-finish-load", () => broadcast());
  mainWindow.on("close", (event) => {
    if (!quitting) {
      event.preventDefault();
      mainWindow?.hide();
    }
  });
}

async function createTray(): Promise<void> {
  const svg = Buffer.from(`<svg width="32" height="32" xmlns="http://www.w3.org/2000/svg"><rect x="2" y="2" width="28" height="28" rx="8" fill="#315c4c"/><path d="M10 9h9l4 4v10H10z" fill="#fff"/><path d="M19 9v5h5" fill="none" stroke="#315c4c" stroke-width="2"/><path d="M13 18h7M13 21h5" stroke="#315c4c" stroke-width="1.5"/></svg>`);
  const imageBuffer = await sharp(svg).png().resize(32, 32).toBuffer();
  const icon = nativeImage.createFromBuffer(imageBuffer, { scaleFactor: 2 });
  if (process.platform === "darwin") icon.setTemplateImage(true);
  tray = new Tray(icon);
  tray.setToolTip("Rename AI");
  tray.on("click", () => showWindow());
  updateTrayMenu();
}

function updateTrayMenu(): void {
  if (!tray || !store || !engine) return;
  const { settings } = store.snapshot();
  const state = engine.getState();
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: state.message, enabled: false },
    { type: "separator" },
    { label: "Apri Rename AI", click: () => showWindow() },
    {
      label: settings.enabled ? "Metti in pausa" : "Riprendi monitoraggio",
      click: () => void setEnabled(!settings.enabled),
    },
    { type: "separator" },
    { label: "Esci", click: () => { quitting = true; app.quit(); } },
  ]));
}

function showWindow(): void {
  if (!mainWindow) return;
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.show();
  mainWindow.focus();
}

function configureEngineEvents(): void {
  engine.on("state", () => { updateTrayMenu(); broadcast(); });
  engine.on("history", () => broadcast());
  engine.on("failed", (entry: HistoryEntry) => notifyError(entry.error ?? "Elaborazione non riuscita"));
}

function registerIpc(): void {
  ipcMain.handle("app:get-snapshot", async () => {
    await refreshOllamaState();
    return snapshot();
  });
  ipcMain.handle("app:choose-folder", async () => {
    const result = await dialog.showOpenDialog(mainWindow!, { properties: ["openDirectory", "createDirectory"] });
    if (!result.canceled && result.filePaths[0]) {
      const oldFolder = store.snapshot().settings.watchedFolder;
      await store.updateSettings({
        watchedFolder: result.filePaths[0],
        baselineInitialized: oldFolder === result.filePaths[0] && store.snapshot().settings.baselineInitialized,
      });
      if (oldFolder !== result.filePaths[0]) await store.replaceKnownFiles({});
      await engine.start();
    }
    broadcast();
    return snapshot();
  });
  ipcMain.handle("app:update-settings", async (_event, patch: Partial<AppSettings>) => {
    const allowed: Partial<AppSettings> = {};
    if (typeof patch.enabled === "boolean") allowed.enabled = patch.enabled;
    if (typeof patch.launchAtLogin === "boolean") allowed.launchAtLogin = patch.launchAtLogin;
    if (typeof patch.model === "string" && patch.model.trim()) allowed.model = patch.model.trim();
    await store.updateSettings(allowed);
    if (allowed.launchAtLogin != null) applyLoginSetting(allowed.launchAtLogin);
    if (allowed.enabled != null) await (allowed.enabled ? engine.start() : engine.stop());
    await refreshOllamaState();
    broadcast();
    return snapshot();
  });
  ipcMain.handle("ollama:pull-model", async () => {
    if (!(await ollama.available())) throw new Error("Avvia Ollama prima di scaricare il modello");
    pullProgress = 0;
    broadcast();
    try {
      await ollama.pullModel(store.snapshot().settings.model, (progress) => {
        pullProgress = progress;
        broadcast();
      });
    } finally {
      pullProgress = null;
    }
    await refreshOllamaState();
    broadcast();
    return snapshot();
  });
  ipcMain.handle("history:undo", async (_event, id: string) => {
    await engine.undo(id);
    broadcast();
    return snapshot();
  });
  ipcMain.handle("history:retry", async (_event, id: string) => {
    await engine.retry(id);
    broadcast();
    return snapshot();
  });
  ipcMain.handle("shell:open-path", async (_event, targetPath: string) => {
    if (!targetPath) return;
    await shell.openPath(targetPath);
  });
  ipcMain.handle("shell:open-ollama-download", async () => {
    await shell.openExternal("https://ollama.com/download");
  });
}

async function setEnabled(enabled: boolean): Promise<void> {
  await store.updateSettings({ enabled });
  await (enabled ? engine.start() : engine.stop());
  broadcast();
}

async function refreshOllamaState(): Promise<void> {
  ollama.setBaseUrl(store.snapshot().settings.ollamaBaseUrl);
  ollamaAvailable = await ollama.available();
  modelAvailable = ollamaAvailable
    ? await ollama.modelAvailable(store.snapshot().settings.model).catch(() => false)
    : false;
}

function snapshot(): AppSnapshot {
  const state = engine.getState();
  const persisted = store.snapshot();
  return {
    settings: persisted.settings,
    history: persisted.history,
    status: state.status,
    statusMessage: state.message,
    ollamaAvailable,
    modelAvailable,
    pullProgress,
  };
}

function broadcast(): void {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  mainWindow.webContents.send("app:snapshot", snapshot());
}

function applyLoginSetting(enabled: boolean): void {
  app.setLoginItemSettings({ openAtLogin: enabled, openAsHidden: true });
}

function notifyError(message: string): void {
  if (Notification.isSupported()) new Notification({ title: "Rename AI", body: message }).show();
}
