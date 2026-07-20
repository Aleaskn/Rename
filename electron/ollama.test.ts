import { describe, expect, it } from "vitest";
import { parseModelResult } from "./ollama";

const result = {
  title: "Documento LIRE",
  documentDate: "2026-07-20",
  dateEvidence: "Data documento: 20/07/2026",
  confidence: 0.9,
};

describe("parseModelResult", () => {
  it.each([
    ["una stringa vuota", ""],
    ["un formato diverso da YYYY-MM-DD", "20/07/2026"],
    ["una data impossibile", "2026-02-31"],
    ["un valore non testuale", 20260720],
    ["un campo mancante", undefined],
  ])("tratta %s come data assente", (_description, documentDate) => {
    expect(parseModelResult({ ...result, documentDate }).documentDate).toBeNull();
  });

  it("mantiene una data valida", () => {
    expect(parseModelResult(result).documentDate).toBe("2026-07-20");
  });
});
