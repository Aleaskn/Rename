import path from "node:path";
import type { ModelResult } from "./types";

const WINDOWS_RESERVED = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i;
const DATE_PATTERN = /^\d{4}-(0[1-9]|1[0-2])-([0-2]\d|3[01])$/;

export function sanitizeTitle(value: string): string {
  let title = value
    .normalize("NFC")
    .replace(/[<>:"/\\|?*\u0000-\u001F]/g, " ")
    .replace(/\s+/g, " ")
    .replace(/[. ]+$/g, "")
    .trim();

  if (WINDOWS_RESERVED.test(title)) title = `Documento ${title}`;
  if (!title) title = "Documento senza titolo";
  return title.slice(0, 120).replace(/[. ]+$/g, "");
}

export function validDocumentDate(result: ModelResult): string | null {
  if (!result.documentDate || !DATE_PATTERN.test(result.documentDate)) return null;
  const parsed = new Date(`${result.documentDate}T00:00:00Z`);
  if (Number.isNaN(parsed.valueOf())) return null;
  if (parsed.toISOString().slice(0, 10) !== result.documentDate) return null;
  if (!result.dateEvidence?.trim()) return null;
  return result.documentDate;
}

export function buildFilename(originalPath: string, result: ModelResult): string {
  const extension = path.extname(originalPath);
  const title = sanitizeTitle(result.title);
  const date = validDocumentDate(result);
  return `${date ? `${date} - ` : ""}${title}${extension}`;
}

export async function uniqueDestination(
  originalPath: string,
  proposedFilename: string,
  exists: (candidate: string) => Promise<boolean>,
): Promise<string> {
  const folder = path.dirname(originalPath);
  const extension = path.extname(proposedFilename);
  const base = path.basename(proposedFilename, extension);
  let candidate = path.join(folder, proposedFilename);
  let suffix = 2;
  while (candidate !== originalPath && (await exists(candidate))) {
    candidate = path.join(folder, `${base} (${suffix})${extension}`);
    suffix += 1;
  }
  return candidate;
}
