import { describe, expect, it } from "vitest";
import { buildFilename, sanitizeTitle, uniqueDestination, validDocumentDate } from "./naming";
import type { ModelResult } from "./types";

const result: ModelResult = {
  title: "Fattura Enel giugno",
  documentDate: "2026-06-18",
  dateEvidence: "Emessa il 18/06/2026",
  confidence: 0.94,
};

describe("naming", () => {
  it("genera un nome ordinabile preservando l'estensione", () => {
    expect(buildFilename("/tmp/scansione.PDF", result)).toBe("2026-06-18 - Fattura Enel giugno.PDF");
  });

  it("omette la data quando manca la prova", () => {
    expect(buildFilename("/tmp/file.docx", { ...result, dateEvidence: null })).toBe("Fattura Enel giugno.docx");
  });

  it("rifiuta date impossibili", () => {
    expect(validDocumentDate({ ...result, documentDate: "2026-02-31" })).toBeNull();
  });

  it("rimuove caratteri non validi e protegge i nomi Windows riservati", () => {
    expect(sanitizeTitle('  Preventivo: impianto / casa?  ')).toBe("Preventivo impianto casa");
    expect(sanitizeTitle("CON")).toBe("Documento CON");
  });

  it("aggiunge un suffisso senza sovrascrivere file esistenti", async () => {
    const occupied = new Set(["/tmp/Titolo.pdf", "/tmp/Titolo (2).pdf"]);
    await expect(uniqueDestination("/tmp/originale.pdf", "Titolo.pdf", async (value) => occupied.has(value)))
      .resolves.toBe("/tmp/Titolo (3).pdf");
  });
});
