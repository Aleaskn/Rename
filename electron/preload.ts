import { contextBridge, ipcRenderer } from "electron";
import type { AppSettings, AppSnapshot } from "./types";

contextBridge.exposeInMainWorld("renameAI", {
  getSnapshot: (): Promise<AppSnapshot> => ipcRenderer.invoke("app:get-snapshot"),
  chooseFolder: (): Promise<AppSnapshot> => ipcRenderer.invoke("app:choose-folder"),
  updateSettings: (patch: Partial<AppSettings>): Promise<AppSnapshot> => ipcRenderer.invoke("app:update-settings", patch),
  pullModel: (): Promise<AppSnapshot> => ipcRenderer.invoke("ollama:pull-model"),
  retry: (historyId: string): Promise<AppSnapshot> => ipcRenderer.invoke("history:retry", historyId),
  undo: (historyId: string): Promise<AppSnapshot> => ipcRenderer.invoke("history:undo", historyId),
  openPath: (targetPath: string): Promise<void> => ipcRenderer.invoke("shell:open-path", targetPath),
  openOllamaDownload: (): Promise<void> => ipcRenderer.invoke("shell:open-ollama-download"),
  onSnapshot: (callback: (snapshot: AppSnapshot) => void) => {
    const listener = (_event: Electron.IpcRendererEvent, snapshot: AppSnapshot) => callback(snapshot);
    ipcRenderer.on("app:snapshot", listener);
    return () => ipcRenderer.removeListener("app:snapshot", listener);
  },
});
