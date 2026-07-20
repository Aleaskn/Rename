import type { AppSettings, AppSnapshot } from "../electron/types";

export {};

declare global {
  interface Window {
    renameAI: {
      getSnapshot(): Promise<AppSnapshot>;
      chooseFolder(): Promise<AppSnapshot>;
      updateSettings(patch: Partial<AppSettings>): Promise<AppSnapshot>;
      pullModel(): Promise<AppSnapshot>;
      retry(historyId: string): Promise<AppSnapshot>;
      undo(historyId: string): Promise<AppSnapshot>;
      openPath(targetPath: string): Promise<void>;
      openOllamaDownload(): Promise<void>;
      onSnapshot(callback: (snapshot: AppSnapshot) => void): () => void;
    };
  }
}
