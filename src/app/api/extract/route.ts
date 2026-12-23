import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createCanvas, loadImage } from "@napi-rs/canvas";
import EPub from "epub2";
import mammoth from "mammoth";
import { PDFParse } from "pdf-parse";
import { createWorker } from "tesseract.js";
import {
  extractOcrPageLayout,
  preprocessImageForOcrWithSize,
} from "@/lib/ocr-preprocess";
import {
  createPdfDocId,
  filterHeadersFootersAndPageNumbers,
  groupWordsIntoVisualLines,
  loadPdfLayoutJson,
  savePdfLayoutJson,
  savePdfPageImage,
} from "@/lib/pdf-layout";
import {
  cleanExtractedPages,
  cleanExtractedText,
  htmlToReadableText,
} from "@/lib/text-cleaner";
import type {
  PdfDocumentLayout,
  PdfLayoutLine,
  PdfPageAsset,
  PdfPageTiming,
  PdfWordBox,
} from "@/types/narration";

const MAX_FILE_SIZE_BYTES = 10 * 1024 * 1024; // 10 MB
const MAX_PDF_PAGES = 15;
const SCANNED_PAGE_MIN_CHARS = 40;

const ALLOWED_LANGS = new Set(["eng", "tel", "hin"]);
const IMAGE_EXTENSIONS = new Set([".jpg", ".jpeg", ".png", ".webp"]);
const ALLOWED_EXTENSIONS = new Set([
  ".txt",
  ".pdf",
  ".epub",
  ".docx",
  ...IMAGE_EXTENSIONS,
]);

const FRIENDLY_READ_ERROR =
  "We couldn't read this file. Try another file or paste the text.";
const FRIENDLY_SIZE_ERROR =
  "This file is too large. Please upload a file under 10 MB.";
const FRIENDLY_PAGES_ERROR = `This PDF has more than ${MAX_PDF_PAGES} pages. Please upload a shorter file (up to ${MAX_PDF_PAGES} pages).`;
const FRIENDLY_TYPE_ERROR =
  "Please choose a .txt, .pdf, .epub, .docx, or image file (.jpg, .jpeg, .png, .webp).";

type EmitFn = (payload: Record<string, unknown>) => void;

function getExtension(filename: string): string {
  const ext = path.extname(filename).toLowerCase();
  return ext;
}

async function extractPhotoWithLayout(
  imageBuffer: Buffer,
  filename: string,
  lang: string,
  emit: EmitFn,
): Promise<{
  text: string;
  pageCount: number;
  ocrUsed: boolean;
  pdfLayout: PdfDocumentLayout;
}> {
  const docId = createPdfDocId(imageBuffer);
  const cached = loadPdfLayoutJson(docId);
  if (cached && cached.pages.length > 0) {
    emit({ type: "progress", progress: 95, stage: "Loaded from cache..." });
    const cachedText = cached.pages
      .map((p) => p.text ?? "")
      .join("\n\n")
      .trim();
    const cachedLayout: PdfDocumentLayout = { ...cached, fromCache: true };
    emit({
      type: "page_ready",
      page: 1,
      pageCount: 1,
      text: cachedText,
      pdfLayout: cachedLayout,
    });
    return {
      text: cachedText,
      pageCount: 1,
      ocrUsed: true,
      pdfLayout: cachedLayout,
    };
  }

  const renderStart = Date.now();
  const origImg = await loadImage(imageBuffer);
  const origWidth = origImg.width || 1200;
  const origHeight = origImg.height || 1600;
  const canvas = createCanvas(origWidth, origHeight);
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = "#FFFFFF";
  ctx.fillRect(0, 0, origWidth, origHeight);
  ctx.drawImage(origImg, 0, 0, origWidth, origHeight);
  const pngBuffer = canvas.toBuffer("image/png");
  const imageUrl = savePdfPageImage(docId, 1, pngBuffer);
  const renderMs = Date.now() - renderStart;

  emit({ type: "progress", progress: 15, stage: "Reading image text..." });

  const ocrStart = Date.now();
  const { buffer: preprocessed, width: preW, height: preH } =
    await preprocessImageForOcrWithSize(imageBuffer).catch((err) => {
      console.error("[/api/extract] preprocess fallback:", err);
      return { buffer: pngBuffer, width: origWidth, height: origHeight };
    });

  const worker = await createWorker(lang, 1, {
    logger: (message: { status?: string; progress?: number }) => {
      if (typeof message.progress === "number") {
        const pct =
          message.status === "recognizing text"
            ? 30 + message.progress * 65
            : 15 + message.progress * 15;
        emit({
          type: "progress",
          progress: Math.min(96, Math.round(pct)),
          stage: "Reading image text...",
        });
      }
    },
  });

  let pageLayoutData: ReturnType<typeof extractOcrPageLayout>;
  try {
    const result = await worker.recognize(
      preprocessed,
      { rotateAuto: true },
      { text: true, blocks: true },
    );
    pageLayoutData = extractOcrPageLayout(result.data, 1, preW, preH);
  } finally {
    await worker.terminate();
  }
  const ocrMs = Date.now() - ocrStart;

  const filteredLines = filterHeadersFootersAndPageNumbers(
    pageLayoutData.lines,
    1,
  );
  const pageText = cleanExtractedText(pageLayoutData.text);

  if (process.env.NODE_ENV === "development") {
    console.log(
      `[perf:page] photo=${filename} page=1 renderMs=${renderMs} ocrMs=${ocrMs} avgConfidence=${pageLayoutData.avgConfidence}% lowConfidence=${pageLayoutData.lowConfidence} words=${filteredLines.reduce((s, l) => s + l.words.length, 0)}`,
    );
  }

  const pageAsset: PdfPageAsset = {
    page: 1,
    width: origWidth,
    height: origHeight,
    imageUrl,
    text: pageText,
    avgConfidence: pageLayoutData.avgConfidence,
    lowConfidence: pageLayoutData.lowConfidence,
    paragraphs: pageLayoutData.paragraphs,
    ready: true,
    renderMs,
    ocrMs,
  };

  const pageTimings: PdfPageTiming[] = [
    {
      page: 1,
      renderMs,
      ocrMs,
      avgConfidence: pageLayoutData.avgConfidence,
      lowConfidence: pageLayoutData.lowConfidence,
      fromCache: false,
    },
  ];

  const pdfLayout: PdfDocumentLayout = {
    docId,
    filename,
    pageCount: 1,
    isDigital: false,
    sourceType: "photo",
    pages: [pageAsset],
    lines: filteredLines,
    pageTimings,
    fromCache: false,
  };
  savePdfLayoutJson(docId, pdfLayout);

  emit({
    type: "page_ready",
    page: 1,
    pageCount: 1,
    text: pageText,
    pdfLayout,
  });

  return { text: pageText, pageCount: 1, ocrUsed: true, pdfLayout };
}

async function extractEpubText(
  buffer: Buffer,
  emit: EmitFn,
): Promise<string> {
  const tempFile = path.join(os.tmpdir(), `narria-epub-${crypto.randomUUID()}.epub`);
  fs.writeFileSync(tempFile, buffer);

  try {
    const epub = await new Promise<EPub>((resolve, reject) => {
      const instance = new EPub(tempFile);
      instance.once("end", () => resolve(instance));
      instance.once("error", (err: Error) => reject(err));
      instance.parse();
    });

    const chapters = Array.isArray(epub.flow) ? epub.flow : [];
    if (chapters.length === 0) {
      throw new Error("EPUB has no readable chapters.");
    }

    const chapterTexts: string[] = [];
    for (let i = 0; i < chapters.length; i++) {
      const chapter = chapters[i];
      const chapterId = chapter.id;
      if (!chapterId) continue;

      const html = await new Promise<string>((resolve, reject) => {
        epub.getChapter(chapterId, (err, text) => {
          if (err) reject(err);
          else resolve(text ?? "");
        });
      });

      const plain = htmlToReadableText(html).trim();
      if (plain) chapterTexts.push(plain);

      const pct = Math.round(((i + 1) / chapters.length) * 90);
      emit({ type: "progress", progress: pct, stage: "Reading your file..." });
    }

    return cleanExtractedPages(chapterTexts);
  } finally {
    if (fs.existsSync(tempFile)) {
      fs.unlinkSync(tempFile);
    }
  }
}

async function extractDigitalPdfWordLines(
  buffer: Buffer,
  scannedSet: Set<number>,
): Promise<{
  pageSizes: Map<number, { width: number; height: number }>;
  lines: PdfLayoutLine[];
}> {
  const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
  const loadingTask = pdfjs.getDocument({
    data: new Uint8Array(buffer),
    useSystemFonts: true,
    disableFontFace: true,
    isEvalSupported: false,
  });
  const doc = await loadingTask.promise;
  const pageSizes = new Map<number, { width: number; height: number }>();
  const allLines: PdfLayoutLine[] = [];

  try {
    for (let pageNum = 1; pageNum <= doc.numPages; pageNum++) {
      const page = await doc.getPage(pageNum);
      const viewport = page.getViewport({ scale: 1 });
      pageSizes.set(pageNum, {
        width: viewport.width,
        height: viewport.height,
      });

      // Skip scanned pages (keep existing OCR flow untouched).
      if (scannedSet.has(pageNum)) continue;

      const textContent = await page.getTextContent();
      const rawWords: PdfWordBox[] = [];

      for (const rawItem of textContent.items) {
        if (!("str" in rawItem)) continue;
        const str = rawItem.str;
        if (!str || !str.trim()) continue;

        const m = pdfjs.Util.transform(viewport.transform, rawItem.transform);
        const fontHeight =
          Math.hypot(rawItem.transform[1], rawItem.transform[3]) ||
          Math.abs(rawItem.height) ||
          10;
        const itemWidth = Math.abs(rawItem.width) || str.length * fontHeight * 0.48;
        const xPx = m[4];
        const baselineYPx = m[5];
        const topYPx = baselineYPx - fontHeight * 0.9;
        const heightPx = fontHeight * 1.18;

        // Split multi-word items proportionally by character offset so each word has its own % box.
        const wordRegex = /\S+/g;
        let match: RegExpExecArray | null;
        const totalChars = Math.max(1, str.length);
        while ((match = wordRegex.exec(str)) !== null) {
          const wordText = match[0];
          const startFrac = match.index / totalChars;
          const endFrac = (match.index + wordText.length) / totalChars;
          const wx = xPx + itemWidth * startFrac;
          const ww = itemWidth * (endFrac - startFrac);

          const xPct = (wx / viewport.width) * 100;
          const yPct = (topYPx / viewport.height) * 100;
          const wPct = (ww / viewport.width) * 100;
          const hPct = (heightPx / viewport.height) * 100;

          if (wPct > 0 && hPct > 0 && xPct < 100 && yPct < 100) {
            rawWords.push({
              text: wordText,
              x: Math.max(0, Math.min(100, Number(xPct.toFixed(3)))),
              y: Math.max(0, Math.min(100, Number(yPct.toFixed(3)))),
              w: Math.max(0, Math.min(100, Number(wPct.toFixed(3)))),
              h: Math.max(0, Math.min(100, Number(hPct.toFixed(3)))),
            });
          }
        }
      }

      const pageLines = groupWordsIntoVisualLines(pageNum, rawWords);
      allLines.push(...pageLines);
    }
  } finally {
    await doc.destroy().catch(() => {});
  }

  return { pageSizes, lines: allLines };
}

async function extractPdfText(
  buffer: Buffer,
  filename: string,
  lang: string,
  emit: EmitFn,
): Promise<{
  text: string;
  pageCount: number;
  ocrUsed: boolean;
  pdfLayout: PdfDocumentLayout;
}> {
  const parser = new PDFParse({ data: buffer });

  try {
    emit({ type: "progress", progress: 10, stage: "Reading your file..." });
    const textResult = await parser.getText({ pageJoiner: "" });
    const pageCount = textResult.total;

    if (pageCount > MAX_PDF_PAGES) {
      throw new Error("PAGE_LIMIT_EXCEEDED");
    }

    const pageTexts: string[] = [];
    const scannedPageNumbers: number[] = [];

    for (const page of textResult.pages) {
      const trimmed = page.text.trim();
      pageTexts.push(trimmed);
      if (trimmed.length < SCANNED_PAGE_MIN_CHARS) {
        scannedPageNumbers.push(page.num);
      }
    }

    const scannedSet = new Set(scannedPageNumbers);
    const docId = createPdfDocId(buffer);

    // Return cached pages, words, and boxes immediately on reopen (no OCR again).
    const cached = loadPdfLayoutJson(docId);
    if (cached && cached.pages.length === pageCount) {
      emit({ type: "progress", progress: 95, stage: "Loaded from cache..." });
      const cachedPageTexts = cached.pages.map(
        (p, idx) => p.text ?? pageTexts[idx] ?? "",
      );
      const cachedLayout: PdfDocumentLayout = { ...cached, fromCache: true };
      const cleanedCached = cleanExtractedPages(cachedPageTexts);
      emit({
        type: "page_ready",
        page: 1,
        pageCount,
        text: cachedPageTexts[0] ?? "",
        pdfLayout: cachedLayout,
      });
      return {
        text: cleanedCached,
        pageCount,
        ocrUsed: !cached.isDigital,
        pdfLayout: cachedLayout,
      };
    }

    // 1) Extract word positions (%) with pdfjs getTextContent for digital pages (no OCR).
    const { pageSizes, lines: digitalLayoutLines } =
      await extractDigitalPdfWordLines(buffer, scannedSet);

    const pages: PdfPageAsset[] = [];
    const allLayoutLines: PdfLayoutLine[] = [...digitalLayoutLines];
    const pageTimings: PdfPageTiming[] = [];
    const rawPagePngs = new Map<number, Buffer>();
    let ocrUsed = false;

    // 2) Render each page once as an image (keeps renderMs per page for dev logs).
    for (let pageNum = 1; pageNum <= pageCount; pageNum++) {
      const renderStart = Date.now();
      const shot = await parser.getScreenshot({
        partial: [pageNum],
        scale: 1.5,
        imageBuffer: true,
      });
      const renderMs = Date.now() - renderStart;
      const pageShot = shot.pages[0];
      const sz = pageSizes.get(pageNum) ?? { width: 612, height: 792 };
      const isScanned = scannedSet.has(pageNum);

      if (pageShot?.data) {
        const pngBuf = Buffer.from(pageShot.data);
        if (isScanned) rawPagePngs.set(pageNum, pngBuf);
        const imageUrl = savePdfPageImage(docId, pageNum, pngBuf);
        pages.push({
          page: pageNum,
          width: pageShot.width || sz.width,
          height: pageShot.height || sz.height,
          imageUrl,
          text: isScanned ? "" : pageTexts[pageNum - 1],
          ready: !isScanned,
          renderMs,
          ocrMs: 0,
        });
      }

      if (!isScanned) {
        pageTimings.push({
          page: pageNum,
          renderMs,
          ocrMs: 0,
          fromCache: false,
        });
        if (process.env.NODE_ENV === "development") {
          console.log(
            `[perf:page] pdf=${filename} page=${pageNum} digital renderMs=${renderMs} ocrMs=0`,
          );
        }
      }

      const renderPct = Math.round(
        15 + (pageNum / pageCount) * (scannedPageNumbers.length > 0 ? 25 : 70),
      );
      emit({
        type: "progress",
        progress: renderPct,
        stage: "Rendering pages...",
      });
    }

    // 3) Run OCR page by page with ONE reusable tesseract.js worker for scanned pages.
    if (scannedPageNumbers.length > 0) {
      ocrUsed = true;
      emit({
        type: "progress",
        progress: 40,
        stage: "Reading scanned pages...",
      });

      const worker = await createWorker(lang, 1, {
        logger: (message: { status?: string; progress?: number }) => {
          if (
            message.status === "loading language traineddata" &&
            typeof message.progress === "number"
          ) {
            emit({
              type: "progress",
              progress: Math.round(40 + message.progress * 8),
              stage: "Reading scanned pages...",
            });
          }
        },
      });

      try {
        for (let idx = 0; idx < scannedPageNumbers.length; idx++) {
          const pageNum = scannedPageNumbers[idx];
          const rawBuf = rawPagePngs.get(pageNum);
          const pageAsset = pages.find((p) => p.page === pageNum);
          const ocrStart = Date.now();

          if (rawBuf && pageAsset) {
            const { buffer: preprocessed, width: preW, height: preH } =
              await preprocessImageForOcrWithSize(rawBuf).catch(() => ({
                buffer: rawBuf,
                width: pageAsset.width,
                height: pageAsset.height,
              }));
            const recognized = await worker.recognize(
              preprocessed,
              { rotateAuto: true },
              { text: true, blocks: true },
            );
            const ocrData = extractOcrPageLayout(
              recognized.data,
              pageNum,
              preW,
              preH,
            );
            const ocrMs = Date.now() - ocrStart;

            if (ocrData.text.trim().length > pageTexts[pageNum - 1].length) {
              pageTexts[pageNum - 1] = ocrData.text.trim();
            }
            pageAsset.text = pageTexts[pageNum - 1];
            pageAsset.avgConfidence = ocrData.avgConfidence;
            pageAsset.lowConfidence = ocrData.lowConfidence;
            pageAsset.paragraphs = ocrData.paragraphs;
            pageAsset.ready = true;
            pageAsset.ocrMs = ocrMs;

            allLayoutLines.push(...ocrData.lines);
            pageTimings.push({
              page: pageNum,
              renderMs: pageAsset.renderMs ?? 0,
              ocrMs,
              avgConfidence: ocrData.avgConfidence,
              lowConfidence: ocrData.lowConfidence,
              fromCache: false,
            });

            if (process.env.NODE_ENV === "development") {
              console.log(
                `[perf:page] pdf=${filename} page=${pageNum} scanned renderMs=${pageAsset.renderMs ?? 0} ocrMs=${ocrMs} avgConfidence=${ocrData.avgConfidence}% lowConfidence=${ocrData.lowConfidence} words=${ocrData.lines.reduce((s, l) => s + l.words.length, 0)}`,
              );
            }

            // Emit progressive page_ready so page 1 narration can begin immediately.
            const partialFiltered = filterHeadersFootersAndPageNumbers(
              allLayoutLines,
              pageCount,
            );
            const partialLayout: PdfDocumentLayout = {
              docId,
              filename,
              pageCount,
              isDigital: false,
              sourceType: "pdf-scanned",
              pages: [...pages],
              lines: partialFiltered,
              pageTimings: [...pageTimings],
              fromCache: false,
            };
            emit({
              type: "page_ready",
              page: pageNum,
              pageCount,
              text: pageTexts[pageNum - 1],
              pdfLayout: partialLayout,
            });
          }

          const pct = Math.round(
            48 + ((idx + 1) / scannedPageNumbers.length) * 47,
          );
          emit({
            type: "progress",
            progress: pct,
            stage: `Reading page ${pageNum} of ${pageCount}...`,
          });
        }
      } finally {
        await worker.terminate();
      }
    } else {
      emit({ type: "progress", progress: 90, stage: "Reading your file..." });
    }

    const filteredLines = filterHeadersFootersAndPageNumbers(
      allLayoutLines,
      pageCount,
    );
    const pdfLayout: PdfDocumentLayout = {
      docId,
      filename,
      pageCount,
      isDigital: scannedPageNumbers.length === 0,
      sourceType:
        scannedPageNumbers.length === 0 ? "pdf-digital" : "pdf-scanned",
      pages,
      lines: filteredLines,
      pageTimings,
      fromCache: false,
    };
    savePdfLayoutJson(docId, pdfLayout);

    // Filter header/footer/page-number text out of the final clean narration text too.
    const cleanedByPage = pages.map((p) => {
      const linesOnPage = filteredLines.filter((l) => l.page === p.page);
      if (linesOnPage.length > 0 && scannedSet.has(p.page)) {
        return linesOnPage.map((l) => l.text).join(" ");
      }
      return pageTexts[p.page - 1] ?? "";
    });
    const cleaned = cleanExtractedPages(cleanedByPage);
    return { text: cleaned, pageCount, ocrUsed, pdfLayout };
  } finally {
    await parser.destroy().catch(() => {});
  }
}

export async function POST(request: Request) {
  const startedAt = Date.now();

  const contentLength = Number(request.headers.get("content-length") ?? "0");
  if (Number.isFinite(contentLength) && contentLength > MAX_FILE_SIZE_BYTES + 128 * 1024) {
    return new Response(
      JSON.stringify({ error: FRIENDLY_SIZE_ERROR }),
      { status: 413, headers: { "Content-Type": "application/json" } },
    );
  }

  let formData: FormData;
  try {
    formData = await request.formData();
  } catch (err) {
    const msg = err instanceof Error ? err.message : "";
    const looksOversized = /exceed|too large|body.*size|truncated|unexpected end/i.test(msg);
    return new Response(
      JSON.stringify({
        error: looksOversized ? FRIENDLY_SIZE_ERROR : FRIENDLY_READ_ERROR,
      }),
      { status: looksOversized ? 413 : 400, headers: { "Content-Type": "application/json" } },
    );
  }

  const fileEntry = formData.get("file");
  const rawLang = String(formData.get("lang") ?? "eng").toLowerCase();
  const lang = ALLOWED_LANGS.has(rawLang) ? rawLang : "eng";

  if (!(fileEntry instanceof File)) {
    return new Response(
      JSON.stringify({ error: FRIENDLY_READ_ERROR }),
      { status: 400, headers: { "Content-Type": "application/json" } },
    );
  }

  if (fileEntry.size > MAX_FILE_SIZE_BYTES) {
    return new Response(
      JSON.stringify({ error: FRIENDLY_SIZE_ERROR }),
      { status: 413, headers: { "Content-Type": "application/json" } },
    );
  }

  const filename = fileEntry.name || "story";
  const ext = getExtension(filename);

  if (!ALLOWED_EXTENSIONS.has(ext)) {
    return new Response(
      JSON.stringify({ error: FRIENDLY_TYPE_ERROR }),
      { status: 400, headers: { "Content-Type": "application/json" } },
    );
  }

  const buffer = Buffer.from(await fileEntry.arrayBuffer());
  const encoder = new TextEncoder();

  const stream = new ReadableStream({
    async start(controller) {
      const emit: EmitFn = (payload) => {
        controller.enqueue(
          encoder.encode(`data: ${JSON.stringify(payload)}\n\n`),
        );
      };

      try {
        let extractedText = "";
        let pageCount: number | undefined;
        let ocrUsed = false;
        let pdfLayout: PdfDocumentLayout | undefined;

        emit({ type: "progress", progress: 5, stage: "Reading your file..." });

        if (ext === ".txt") {
          extractedText = cleanExtractedText(buffer.toString("utf8"));
          emit({ type: "progress", progress: 95, stage: "Reading your file..." });
        } else if (ext === ".docx") {
          emit({ type: "progress", progress: 30, stage: "Reading your file..." });
          const docxResult = await mammoth.extractRawText({ buffer });
          extractedText = cleanExtractedText(docxResult.value ?? "");
          emit({ type: "progress", progress: 95, stage: "Reading your file..." });
        } else if (ext === ".epub") {
          extractedText = await extractEpubText(buffer, emit);
        } else if (ext === ".pdf") {
          const pdfResult = await extractPdfText(buffer, filename, lang, emit);
          extractedText = pdfResult.text;
          pageCount = pdfResult.pageCount;
          ocrUsed = pdfResult.ocrUsed;
          pdfLayout = pdfResult.pdfLayout;
        } else if (IMAGE_EXTENSIONS.has(ext)) {
          const photoResult = await extractPhotoWithLayout(
            buffer,
            filename,
            lang,
            emit,
          );
          extractedText = photoResult.text;
          pageCount = photoResult.pageCount;
          ocrUsed = photoResult.ocrUsed;
          pdfLayout = photoResult.pdfLayout;
        }

        if (!extractedText.trim()) {
          emit({ type: "error", message: FRIENDLY_READ_ERROR });
          return;
        }

        const elapsedMs = Date.now() - startedAt;
        if (process.env.NODE_ENV === "development") {
          console.log(
            `[perf:extract] ${filename} (${ext}, ocr=${ocrUsed}, pages=${pageCount ?? "n/a"}) took ${elapsedMs}ms`,
          );
        }

        emit({
          type: "result",
          text: extractedText,
          filename,
          pageCount,
          ocrUsed,
          elapsedMs,
          ...(pdfLayout ? { pdfLayout } : {}),
        });
      } catch (err) {
        if (err instanceof Error && err.message === "PAGE_LIMIT_EXCEEDED") {
          emit({ type: "error", message: FRIENDLY_PAGES_ERROR });
        } else {
          console.error("[/api/extract] Extraction failed:", err);
          emit({ type: "error", message: FRIENDLY_READ_ERROR });
        }
      } finally {
        controller.close();
      }
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
    },
  });
}
