import { z } from "zod";
import type { ExtractedContent, ModelResult } from "./types";

const DOCUMENT_DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

function normalizeDocumentDate(value: unknown): string | null {
  if (typeof value !== "string" || !DOCUMENT_DATE_PATTERN.test(value)) return null;

  const parsed = new Date(`${value}T00:00:00Z`);
  if (Number.isNaN(parsed.valueOf()) || parsed.toISOString().slice(0, 10) !== value) return null;

  return value;
}

const ModelResultSchema = z.object({
  title: z.string().min(1).max(160),
  documentDate: z.preprocess(normalizeDocumentDate, z.string().nullable()),
  dateEvidence: z.string().max(240).nullable(),
  confidence: z.number().min(0).max(1),
});

export function parseModelResult(value: unknown): ModelResult {
  return ModelResultSchema.parse(value);
}

const RESPONSE_SCHEMA = {
  type: "object",
  properties: {
    title: { type: "string", description: "Titolo italiano breve di 3-10 parole" },
    documentDate: { type: ["string", "null"], description: "Data principale in YYYY-MM-DD o null" },
    dateEvidence: { type: ["string", "null"], description: "Frase o elemento che prova la data" },
    confidence: { type: "number", minimum: 0, maximum: 1 },
  },
  required: ["title", "documentDate", "dateEvidence", "confidence"],
  additionalProperties: false,
};

export class OllamaClient {
  constructor(private baseUrl: string) {}

  setBaseUrl(baseUrl: string): void {
    this.baseUrl = baseUrl.replace(/\/$/, "");
  }

  async available(): Promise<boolean> {
    try {
      const response = await fetch(`${this.baseUrl}/api/tags`, { signal: AbortSignal.timeout(2_500) });
      return response.ok;
    } catch {
      return false;
    }
  }

  async listModels(): Promise<string[]> {
    const response = await fetch(`${this.baseUrl}/api/tags`, { signal: AbortSignal.timeout(5_000) });
    if (!response.ok) throw new Error("Ollama non è raggiungibile");
    const data = await response.json() as { models?: Array<{ name: string }> };
    return (data.models ?? []).map((model) => model.name);
  }

  async modelAvailable(model: string): Promise<boolean> {
    const models = await this.listModels();
    const normalized = model.replace(/:latest$/, "");
    return models.some((name) => name === model || name.replace(/:latest$/, "") === normalized);
  }

  async modelSupportsVision(model: string): Promise<boolean> {
    const response = await fetch(`${this.baseUrl}/api/show`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ model }),
      signal: AbortSignal.timeout(10_000),
    });
    if (!response.ok) return false;
    const data = await response.json() as { capabilities?: string[] };
    return data.capabilities?.includes("vision") ?? false;
  }

  async pullModel(model: string, onProgress: (progress: number) => void): Promise<void> {
    const response = await fetch(`${this.baseUrl}/api/pull`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ model, stream: true }),
    });
    if (!response.ok || !response.body) throw new Error("Download del modello non riuscito");
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let pending = "";
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      pending += decoder.decode(value, { stream: true });
      const lines = pending.split("\n");
      pending = lines.pop() ?? "";
      for (const line of lines) {
        if (!line.trim()) continue;
        const item = JSON.parse(line) as { total?: number; completed?: number; error?: string };
        if (item.error) throw new Error(item.error);
        if (item.total && item.completed != null) onProgress(Math.round((item.completed / item.total) * 100));
      }
    }
    onProgress(100);
  }

  async analyze(model: string, content: ExtractedContent): Promise<ModelResult> {
    const prompt = [
      "Analizza questo file e proponi un nome utile per archiviarlo.",
      "Scrivi sempre il titolo in italiano, in 3-10 parole, conservando nomi propri e sigle importanti.",
      "Non includere l'estensione e non usare caratteri vietati nei nomi file.",
      "documentDate deve essere la data principale di emissione o creazione chiaramente presente nel contenuto.",
      "Non usare scadenze, date di pagamento o la data odierna. Se la data manca o è ambigua usa null.",
      "dateEvidence deve riportare il breve elemento che dimostra la data, altrimenti null.",
      "confidence misura quanto titolo e identificazione del contenuto sono affidabili.",
    ].join(" ");

    const message: { role: string; content: string; images?: string[] } = {
      role: "user",
      content: content.kind === "text" ? `${prompt}\n\nCONTENUTO:\n${content.text ?? ""}` : prompt,
    };
    if (content.kind === "images") message.images = content.images;

    const response = await fetch(`${this.baseUrl}/api/chat`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        model,
        messages: [message],
        stream: false,
        format: RESPONSE_SCHEMA,
        options: { temperature: 0 },
        keep_alive: "5m",
      }),
      signal: AbortSignal.timeout(180_000),
    });
    if (!response.ok) {
      const body = await response.json().catch(() => ({})) as { error?: string };
      throw new Error(body.error ?? `Errore Ollama (${response.status})`);
    }
    const body = await response.json() as { message?: { content?: string } };
    if (!body.message?.content) throw new Error("Ollama non ha restituito un risultato");
    return parseModelResult(JSON.parse(body.message.content));
  }
}
