export type ProcessingStatus = "idle" | "processing" | "paused" | "error";

export interface AppSettings {
  watchedFolder: string | null;
  enabled: boolean;
  launchAtLogin: boolean;
  model: string;
  ollamaBaseUrl: string;
  baselineInitialized: boolean;
}

export interface HistoryEntry {
  id: string;
  timestamp: string;
  originalPath: string;
  currentPath: string;
  status: "renamed" | "failed" | "undone";
  generatedTitle?: string;
  documentDate?: string | null;
  confidence?: number;
  error?: string;
}

export interface PersistedState {
  settings: AppSettings;
  history: HistoryEntry[];
  knownFiles: Record<string, string>;
}

export interface ModelResult {
  title: string;
  documentDate: string | null;
  dateEvidence: string | null;
  confidence: number;
}

export interface AppSnapshot {
  settings: AppSettings;
  history: HistoryEntry[];
  status: ProcessingStatus;
  statusMessage: string;
  ollamaAvailable: boolean;
  modelAvailable: boolean;
  pullProgress: number | null;
}

export interface ExtractedContent {
  kind: "text" | "images";
  text?: string;
  images?: string[];
}
