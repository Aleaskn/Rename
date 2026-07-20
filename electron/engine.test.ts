import { mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { RenameEngine } from "./engine";
import { StateStore } from "./store";
import type { ExtractedContent, ModelResult } from "./types";

const temporaryFolders: string[] = [];

afterEach(async () => {
  await Promise.all(temporaryFolders.splice(0).map((folder) => rm(folder, { recursive: true, force: true })));
});

describe("RenameEngine", () => {
  it("ignora i file iniziali e rinomina un nuovo file stabile", async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), "rename-ai-engine-"));
    temporaryFolders.push(root);
    const watched = path.join(root, "inbox");
    const stateFolder = path.join(root, "state");
    await import("node:fs/promises").then(({ mkdir }) => Promise.all([mkdir(watched), mkdir(stateFolder)]));
    await writeFile(path.join(watched, "gia-presente.txt"), "Questo file non va elaborato");

    const store = new StateStore(stateFolder);
    await store.load();
    await store.updateSettings({ watchedFolder: watched, enabled: true, model: "test-model" });
    const ollama = {
      available: async () => true,
      modelAvailable: async () => true,
      modelSupportsVision: async () => true,
      analyze: async (_model: string, _content: ExtractedContent): Promise<ModelResult> => ({
        title: "Verbale riunione condominiale",
        documentDate: "2026-07-20",
        dateEvidence: "20 luglio 2026",
        confidence: 0.95,
      }),
    };
    const engine = new RenameEngine(store, ollama as never);
    await engine.start();
    const renamed = new Promise<void>((resolve, reject) => {
      const timeout = setTimeout(() => reject(new Error("Timeout in attesa della rinomina")), 6_000);
      engine.once("renamed", () => { clearTimeout(timeout); resolve(); });
      engine.once("failed", (entry) => { clearTimeout(timeout); reject(new Error(entry.error)); });
    });
    await writeFile(path.join(watched, "nuovo.txt"), "Verbale del 20 luglio 2026");
    await renamed;
    await engine.stop();

    const names = await readdir(watched);
    expect(names).toContain("gia-presente.txt");
    expect(names).toContain("2026-07-20 - Verbale riunione condominiale.txt");
    expect(store.snapshot().history[0]?.status).toBe("renamed");
  }, 10_000);
});
