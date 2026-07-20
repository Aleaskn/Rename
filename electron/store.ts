import { promises as fs } from "node:fs";
import path from "node:path";
import type { AppSettings, HistoryEntry, PersistedState } from "./types";

const DEFAULT_SETTINGS: AppSettings = {
  watchedFolder: null,
  enabled: true,
  launchAtLogin: true,
  model: "gemma3:4b",
  ollamaBaseUrl: "http://127.0.0.1:11434",
  baselineInitialized: false,
};

export class StateStore {
  private state: PersistedState = {
    settings: { ...DEFAULT_SETTINGS },
    history: [],
    knownFiles: {},
  };

  private readonly filePath: string;
  private saveQueue: Promise<void> = Promise.resolve();

  constructor(userDataPath: string) {
    this.filePath = path.join(userDataPath, "state.json");
  }

  async load(): Promise<PersistedState> {
    try {
      const raw = await fs.readFile(this.filePath, "utf8");
      const parsed = JSON.parse(raw) as Partial<PersistedState>;
      this.state = {
        settings: { ...DEFAULT_SETTINGS, ...(parsed.settings ?? {}) },
        history: Array.isArray(parsed.history) ? parsed.history.slice(0, 500) : [],
        knownFiles: parsed.knownFiles ?? {},
      };
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") {
        console.error("Impossibile leggere lo stato; uso i valori predefiniti", error);
      }
    }
    return this.snapshot();
  }

  snapshot(): PersistedState {
    return structuredClone(this.state);
  }

  async updateSettings(patch: Partial<AppSettings>): Promise<void> {
    this.state.settings = { ...this.state.settings, ...patch };
    await this.save();
  }

  async replaceKnownFiles(knownFiles: Record<string, string>): Promise<void> {
    this.state.knownFiles = knownFiles;
    await this.save();
  }

  async setKnownFile(filePath: string, fingerprint: string): Promise<void> {
    this.state.knownFiles[filePath] = fingerprint;
    await this.save();
  }

  async moveKnownFile(oldPath: string, newPath: string, fingerprint: string): Promise<void> {
    delete this.state.knownFiles[oldPath];
    this.state.knownFiles[newPath] = fingerprint;
    await this.save();
  }

  async addHistory(entry: HistoryEntry): Promise<void> {
    this.state.history.unshift(entry);
    this.state.history = this.state.history.slice(0, 500);
    await this.save();
  }

  async updateHistory(id: string, patch: Partial<HistoryEntry>): Promise<void> {
    const item = this.state.history.find((entry) => entry.id === id);
    if (item) Object.assign(item, patch);
    await this.save();
  }

  private async save(): Promise<void> {
    const serialized = JSON.stringify(this.state, null, 2);
    const operation = this.saveQueue
      .catch(() => undefined)
      .then(async () => {
        await fs.mkdir(path.dirname(this.filePath), { recursive: true });
        const temporaryPath = `${this.filePath}.tmp`;
        await fs.writeFile(temporaryPath, serialized, "utf8");
        await fs.rename(temporaryPath, this.filePath);
      });
    this.saveQueue = operation;
    await operation;
  }
}
