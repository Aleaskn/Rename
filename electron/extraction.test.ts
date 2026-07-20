import { mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import JSZip from "jszip";
import { afterEach, describe, expect, it } from "vitest";
import { extractContent, isSupportedFile } from "./extraction";

const temporaryFolders: string[] = [];

async function tempFolder(): Promise<string> {
  const folder = await mkdtemp(path.join(os.tmpdir(), "rename-ai-test-"));
  temporaryFolders.push(folder);
  return folder;
}

afterEach(async () => {
  await Promise.all(temporaryFolders.splice(0).map((folder) => rm(folder, { recursive: true, force: true })));
});

describe("extractContent", () => {
  it("riconosce soltanto i formati previsti", () => {
    expect(isSupportedFile("documento.DOCX")).toBe(true);
    expect(isSupportedFile("archivio.zip")).toBe(false);
  });

  it("legge testo UTF-8 e RTF", async () => {
    const folder = await tempFolder();
    const txt = path.join(folder, "nota.txt");
    const rtf = path.join(folder, "nota.rtf");
    await writeFile(txt, "Riunione del 18 luglio 2026");
    await writeFile(rtf, "{\\rtf1\\ansi Verbale\\par del consiglio}");
    await expect(extractContent(txt)).resolves.toMatchObject({ kind: "text", text: "Riunione del 18 luglio 2026" });
    await expect(extractContent(rtf)).resolves.toMatchObject({ kind: "text", text: "Verbale del consiglio" });
  });

  it.each([
    ["docx", "word/document.xml", "<w:document><w:p><w:t>Contratto fornitura energia</w:t></w:p></w:document>"],
    ["pptx", "ppt/slides/slide1.xml", "<p:sld><a:p><a:t>Presentazione trimestrale</a:t></a:p></p:sld>"],
    ["xlsx", "xl/sharedStrings.xml", "<sst><si><t>Bilancio preventivo 2026</t></si></sst>"],
  ])("estrae contenuto da %s", async (extension, entryName, xml) => {
    const folder = await tempFolder();
    const archive = new JSZip();
    archive.file(entryName, xml);
    const filePath = path.join(folder, `documento.${extension}`);
    await writeFile(filePath, await archive.generateAsync({ type: "nodebuffer" }));
    const result = await extractContent(filePath);
    expect(result.kind).toBe("text");
    expect(result.text).toMatch(/Contratto|Presentazione|Bilancio/);
  });
});
