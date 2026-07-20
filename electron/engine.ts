import { EventEmitter } from "node:events";
import { randomUUID } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";
import chokidar, { type FSWatcher } from "chokidar";
import { extractContent, isSupportedFile } from "./extraction";
import { buildFilename, uniqueDestination } from "./naming";
import { OllamaClient } from "./ollama";
import { StateStore } from "./store";
import type { HistoryEntry, ProcessingStatus } from "./types";

export interface EngineState {
  status: ProcessingStatus;
  message: string;
}

export class RenameEngine extends EventEmitter {
  private watcher: FSWatcher | null = null;
  private queue: string[] = [];
  private queued = new Set<string>();
  private processing = false;
  private state: EngineState = { status: "idle", message: "In attesa di nuovi file" };

  constructor(
    private readonly store: StateStore,
    private readonly ollama: OllamaClient,
  ) {
    super();
  }

  getState(): EngineState {
    return { ...this.state };
  }

  async start(): Promise<void> {
    await this.stopWatcher();
    const { settings, knownFiles } = this.store.snapshot();
    if (!settings.enabled) {
      this.setState("paused", "Monitoraggio in pausa");
      return;
    }
    if (!settings.watchedFolder) {
      this.setState("paused", "Scegli una cartella da monitorare");
      return;
    }

    const folder = settings.watchedFolder;
    await fs.access(folder);
    const files = await directFiles(folder);
    if (!settings.baselineInitialized) {
      const baseline: Record<string, string> = {};
      for (const file of files) baseline[file] = await fingerprint(file);
      await this.store.replaceKnownFiles(baseline);
      await this.store.updateSettings({ baselineInitialized: true });
    } else {
      const current = new Set(files);
      const refreshed: Record<string, string> = {};
      for (const file of files) {
        const mark = await fingerprint(file);
        refreshed[file] = mark;
        if (!(file in knownFiles)) this.enqueue(file);
      }
      await this.store.replaceKnownFiles(refreshed);
      for (const knownPath of Object.keys(knownFiles)) {
        if (!current.has(knownPath)) delete knownFiles[knownPath];
      }
    }

    this.watcher = chokidar.watch(folder, {
      ignoreInitial: true,
      persistent: true,
      // Il polling evita eventi persi su alcune versioni di macOS e su cartelle Windows di rete/sincronizzate.
      usePolling: true,
      interval: 400,
      awaitWriteFinish: { stabilityThreshold: 1_500, pollInterval: 250 },
      ignored: (candidate) => shouldIgnore(candidate, folder),
    });
    this.watcher.on("add", (file) => {
      const resolved = path.resolve(file);
      if (path.dirname(resolved) === path.resolve(folder)) this.enqueue(resolved);
    });
    this.watcher.on("error", (error) => this.setState("error", `Errore cartella: ${String(error)}`));
    await new Promise<void>((resolve, reject) => {
      const timeout = setTimeout(() => reject(new Error("Il monitoraggio della cartella non si è avviato")), 10_000);
      this.watcher?.once("ready", () => {
        clearTimeout(timeout);
        resolve();
      });
    });
    this.setState("idle", "In attesa di nuovi file");
    void this.drain();
  }

  async stop(): Promise<void> {
    await this.stopWatcher();
    this.setState("paused", "Monitoraggio in pausa");
  }

  async retry(historyId: string): Promise<void> {
    const entry = this.store.snapshot().history.find((item) => item.id === historyId);
    if (!entry || entry.status !== "failed") throw new Error("Operazione non ripetibile");
    await fs.access(entry.currentPath);
    this.enqueue(entry.currentPath, true);
  }

  async undo(historyId: string): Promise<void> {
    const entry = this.store.snapshot().history.find((item) => item.id === historyId);
    if (!entry || entry.status !== "renamed") throw new Error("Rinomina non annullabile");
    if (await fileExists(entry.originalPath)) throw new Error("Il nome originale è già occupato");
    await fs.rename(entry.currentPath, entry.originalPath);
    await this.store.updateHistory(entry.id, { status: "undone", currentPath: entry.originalPath });
    await this.store.moveKnownFile(entry.currentPath, entry.originalPath, await fingerprint(entry.originalPath));
    this.setState("idle", "Rinomina annullata");
    this.emit("history");
  }

  private enqueue(filePath: string, force = false): void {
    if (this.queued.has(filePath)) return;
    if (!force && filePath in this.store.snapshot().knownFiles) return;
    this.queue.push(filePath);
    this.queued.add(filePath);
    void this.drain();
  }

  private async drain(): Promise<void> {
    if (this.processing) return;
    const settings = this.store.snapshot().settings;
    if (!settings.enabled) return;
    this.processing = true;
    try {
      while (this.queue.length > 0 && this.store.snapshot().settings.enabled) {
        const filePath = this.queue.shift()!;
        this.queued.delete(filePath);
        await this.process(filePath);
      }
    } finally {
      this.processing = false;
      if (this.store.snapshot().settings.enabled && this.state.status !== "error") {
        this.setState("idle", "In attesa di nuovi file");
      }
    }
  }

  private async process(filePath: string): Promise<void> {
    const originalPath = path.resolve(filePath);
    this.setState("processing", `Analisi di ${path.basename(originalPath)}`);
    try {
      const stat = await fs.stat(originalPath);
      if (!stat.isFile()) return;
      if (!isSupportedFile(originalPath)) throw new Error("Formato non supportato");
      if (!(await this.ollama.available())) throw new Error("Ollama non è in esecuzione");

      const settings = this.store.snapshot().settings;
      if (!(await this.ollama.modelAvailable(settings.model))) {
        throw new Error(`Il modello ${settings.model} non è installato`);
      }
      const content = await extractContent(originalPath);
      if (content.kind === "images" && !(await this.ollama.modelSupportsVision(settings.model))) {
        throw new Error("Il modello selezionato non supporta le immagini");
      }
      const result = await this.ollama.analyze(settings.model, content);
      if (result.confidence < 0.6) throw new Error("Il contenuto non è stato riconosciuto con sufficiente affidabilità");

      const filename = buildFilename(originalPath, result);
      const destination = await uniqueDestination(originalPath, filename, fileExists);
      const mark = await fingerprint(originalPath);
      if (destination === originalPath) {
        await this.store.setKnownFile(originalPath, mark);
        this.setState("idle", "Il file ha già il nome suggerito");
        return;
      }

      await fs.rename(originalPath, destination);
      await this.store.moveKnownFile(originalPath, destination, mark);
      const entry: HistoryEntry = {
        id: randomUUID(),
        timestamp: new Date().toISOString(),
        originalPath,
        currentPath: destination,
        status: "renamed",
        generatedTitle: result.title,
        documentDate: result.documentDate,
        confidence: result.confidence,
      };
      await this.store.addHistory(entry);
      this.setState("idle", `Rinominato in ${path.basename(destination)}`);
      this.emit("renamed", entry);
      this.emit("history");
    } catch (error) {
      const message = readableError(error);
      if (await fileExists(originalPath)) {
        await this.store.setKnownFile(originalPath, await fingerprint(originalPath));
      }
      const entry: HistoryEntry = {
        id: randomUUID(),
        timestamp: new Date().toISOString(),
        originalPath,
        currentPath: originalPath,
        status: "failed",
        error: message,
      };
      await this.store.addHistory(entry);
      this.setState("error", `${path.basename(originalPath)}: ${message}`);
      this.emit("failed", entry);
      this.emit("history");
    }
  }

  private async stopWatcher(): Promise<void> {
    if (this.watcher) await this.watcher.close();
    this.watcher = null;
  }

  private setState(status: ProcessingStatus, message: string): void {
    this.state = { status, message };
    this.emit("state", this.getState());
  }
}

async function directFiles(folder: string): Promise<string[]> {
  const entries = await fs.readdir(folder, { withFileTypes: true });
  return entries
    .filter((entry) => entry.isFile() && !shouldIgnore(path.join(folder, entry.name), folder))
    .map((entry) => path.join(folder, entry.name));
}

function shouldIgnore(candidate: string, root: string): boolean {
  if (path.resolve(candidate) === path.resolve(root)) return false;
  const relative = path.relative(root, candidate);
  if (relative.split(path.sep).length > 1) return true;
  const name = path.basename(candidate);
  return name.startsWith(".") || name.startsWith("~$") || /\.(tmp|part|crdownload|download)$/i.test(name);
}

async function fingerprint(filePath: string): Promise<string> {
  const stat = await fs.stat(filePath);
  return `${stat.dev}:${stat.ino}:${stat.size}:${Math.trunc(stat.mtimeMs)}`;
}

async function fileExists(filePath: string): Promise<boolean> {
  try {
    await fs.access(filePath);
    return true;
  } catch {
    return false;
  }
}

function readableError(error: unknown): string {
  if (error instanceof Error) return error.message;
  return String(error);
}
