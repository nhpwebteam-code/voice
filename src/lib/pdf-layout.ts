import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type { PdfDocumentLayout } from "@/types/narration";

export {
  alignLinesToPdfLayout,
  filterHeadersFootersAndPageNumbers,
  groupWordsIntoVisualLines,
} from "@/lib/pdf-align";

const PDF_CACHE_ROOT = path.join(process.cwd(), ".cache", "pdf-pages");

export function createPdfDocId(buffer: Buffer): string {
  return crypto.createHash("sha256").update(buffer).digest("hex").slice(0, 20);
}

export function getPdfPageImagePath(docId: string, pageNum: number): string {
  return path.join(PDF_CACHE_ROOT, docId, `page-${pageNum}.png`);
}

export function savePdfPageImage(
  docId: string,
  pageNum: number,
  pngBuffer: Buffer,
): string {
  const dir = path.join(PDF_CACHE_ROOT, docId);
  fs.mkdirSync(dir, { recursive: true });
  const filePath = path.join(dir, `page-${pageNum}.png`);
  fs.writeFileSync(filePath, pngBuffer);
  return `/api/pdf-page/${docId}/${pageNum}.png`;
}

export function savePdfLayoutJson(
  docId: string,
  layout: PdfDocumentLayout,
): void {
  const dir = path.join(PDF_CACHE_ROOT, docId);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(
    path.join(dir, "layout.json"),
    JSON.stringify(layout),
    "utf8",
  );
}

export function loadPdfLayoutJson(docId: string): PdfDocumentLayout | null {
  const filePath = path.join(PDF_CACHE_ROOT, docId, "layout.json");
  if (!fs.existsSync(filePath)) return null;
  try {
    const parsed = JSON.parse(
      fs.readFileSync(filePath, "utf8"),
    ) as PdfDocumentLayout;
    if (!parsed || !Array.isArray(parsed.pages) || parsed.pages.length === 0) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}
