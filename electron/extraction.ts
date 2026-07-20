import { createCanvas } from "@napi-rs/canvas";
import { promises as fs } from "node:fs";
import path from "node:path";
import JSZip from "jszip";
import sharp from "sharp";
import type { ExtractedContent } from "./types";

export const SUPPORTED_EXTENSIONS = new Set([
  ".pdf", ".docx", ".xlsx", ".pptx", ".txt", ".rtf", ".csv",
  ".jpg", ".jpeg", ".png", ".heic", ".tif", ".tiff",
]);

const IMAGE_EXTENSIONS = new Set([".jpg", ".jpeg", ".png", ".heic", ".tif", ".tiff"]);
const OFFICE_EXTENSIONS = new Set([".docx", ".xlsx", ".pptx"]);
const MAX_DOCUMENT_BYTES = 100 * 1024 * 1024;
const MAX_IMAGE_BYTES = 50 * 1024 * 1024;
const MAX_TEXT_LENGTH = 30_000;

export function isSupportedFile(filePath: string): boolean {
  return SUPPORTED_EXTENSIONS.has(path.extname(filePath).toLowerCase());
}

export async function extractContent(filePath: string): Promise<ExtractedContent> {
  const extension = path.extname(filePath).toLowerCase();
  const stat = await fs.stat(filePath);
  if (!stat.isFile()) throw new Error("L'elemento non è un file");
  const maximum = IMAGE_EXTENSIONS.has(extension) ? MAX_IMAGE_BYTES : MAX_DOCUMENT_BYTES;
  if (stat.size > maximum) throw new Error("File troppo grande per l'elaborazione automatica");

  if (IMAGE_EXTENSIONS.has(extension)) {
    return { kind: "images", images: [await normalizeImage(filePath)] };
  }

  if (extension === ".pdf") return extractPdf(filePath);
  if (OFFICE_EXTENSIONS.has(extension)) {
    return { kind: "text", text: limitText(await extractOpenXml(filePath, extension)) };
  }
  if (extension === ".rtf") {
    return { kind: "text", text: limitText(stripRtf(await fs.readFile(filePath, "utf8"))) };
  }
  if (extension === ".txt" || extension === ".csv") {
    return { kind: "text", text: limitText(decodeText(await fs.readFile(filePath))) };
  }
  throw new Error(`Formato non supportato: ${extension || "senza estensione"}`);
}

async function normalizeImage(filePath: string): Promise<string> {
  const buffer = await sharp(filePath, { failOn: "none" })
    .rotate()
    .resize({ width: 2048, height: 2048, fit: "inside", withoutEnlargement: true })
    .jpeg({ quality: 84 })
    .toBuffer();
  return buffer.toString("base64");
}

async function extractPdf(filePath: string): Promise<ExtractedContent> {
  const data = new Uint8Array(await fs.readFile(filePath));
  const dynamicImport = new Function("specifier", "return import(specifier)") as (specifier: string) => Promise<any>;
  const pdfjs = await dynamicImport("pdfjs-dist/legacy/build/pdf.mjs");
  const document = await pdfjs.getDocument({ data, disableWorker: true }).promise;
  const textParts: string[] = [];

  for (let pageNumber = 1; pageNumber <= document.numPages; pageNumber += 1) {
    const page = await document.getPage(pageNumber);
    const content = await page.getTextContent();
    textParts.push(content.items.map((item: { str?: string }) => item.str ?? "").join(" "));
    if (textParts.join(" ").length >= MAX_TEXT_LENGTH) break;
  }

  const text = limitText(textParts.join("\n"));
  if (text.replace(/\s/g, "").length >= 80) return { kind: "text", text };

  const images: string[] = [];
  for (let pageNumber = 1; pageNumber <= Math.min(document.numPages, 3); pageNumber += 1) {
    const page = await document.getPage(pageNumber);
    const originalViewport = page.getViewport({ scale: 1 });
    const scale = Math.min(2, 1800 / Math.max(originalViewport.width, originalViewport.height));
    const viewport = page.getViewport({ scale });
    const canvas = createCanvas(Math.ceil(viewport.width), Math.ceil(viewport.height));
    const context = canvas.getContext("2d");
    await page.render({ canvasContext: context, viewport, canvas }).promise;
    images.push(canvas.toBuffer("image/jpeg", 82).toString("base64"));
  }
  if (!images.length) throw new Error("Il PDF non contiene testo o pagine leggibili");
  return { kind: "images", images };
}

async function extractOpenXml(filePath: string, extension: string): Promise<string> {
  const archive = await JSZip.loadAsync(await fs.readFile(filePath));
  const patterns: Record<string, RegExp> = {
    ".docx": /^word\/(document|header\d*|footer\d*)\.xml$/,
    ".pptx": /^ppt\/(slides\/slide\d+|notesSlides\/notesSlide\d+)\.xml$/,
    ".xlsx": /^xl\/(sharedStrings|worksheets\/sheet\d+)\.xml$/,
  };
  const names = Object.keys(archive.files)
    .filter((name) => patterns[extension].test(name))
    .sort(naturalSort);
  const parts: string[] = [];
  for (const name of names) {
    const entry = archive.file(name);
    if (!entry) continue;
    parts.push(stripXml(await entry.async("string")));
    if (parts.join(" ").length >= MAX_TEXT_LENGTH) break;
  }
  const text = parts.join("\n").trim();
  if (!text) throw new Error("Il documento non contiene testo estraibile");
  return text;
}

function stripXml(xml: string): string {
  return decodeEntities(
    xml
      .replace(/<w:tab\s*\/>/g, "\t")
      .replace(/<w:br\s*\/>|<a:br\s*\/>/g, "\n")
      .replace(/<\/w:p>|<\/a:p>|<\/row>/g, "\n")
      .replace(/<[^>]+>/g, " "),
  ).replace(/[ \t]+/g, " ").replace(/\s*\n\s*/g, "\n").trim();
}

function decodeEntities(value: string): string {
  return value
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, "\"")
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, code) => String.fromCodePoint(Number(code)))
    .replace(/&#x([0-9a-f]+);/gi, (_, code) => String.fromCodePoint(Number.parseInt(code, 16)));
}

function stripRtf(value: string): string {
  return value
    .replace(/\\par[d]?/g, "\n")
    .replace(/\\'[0-9a-f]{2}/gi, " ")
    .replace(/\\[a-z]+-?\d* ?/gi, "")
    .replace(/[{}]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

function decodeText(buffer: Buffer): string {
  if (buffer[0] === 0xff && buffer[1] === 0xfe) return buffer.subarray(2).toString("utf16le");
  if (buffer[0] === 0xfe && buffer[1] === 0xff) {
    const swapped = Buffer.from(buffer.subarray(2));
    swapped.swap16();
    return swapped.toString("utf16le");
  }
  return buffer.toString("utf8").replace(/^\uFEFF/, "");
}

function limitText(value: string): string {
  const normalized = value.replace(/\0/g, "").replace(/[ \t]+/g, " ").replace(/\n{3,}/g, "\n\n").trim();
  if (normalized.length <= MAX_TEXT_LENGTH) return normalized;
  const head = normalized.slice(0, 24_000);
  const tail = normalized.slice(-6_000);
  return `${head}\n\n[contenuto intermedio omesso]\n\n${tail}`;
}

function naturalSort(left: string, right: string): number {
  return left.localeCompare(right, undefined, { numeric: true });
}
