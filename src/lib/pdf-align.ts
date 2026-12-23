import type {
  LinePageMapping,
  PdfDocumentLayout,
  PdfLayoutLine,
  PdfRect,
  PdfWordBox,
} from "@/types/narration";

function clampPct(value: number): number {
  return Math.max(0, Math.min(100, Number(value.toFixed(3))));
}

export function unionRect(rects: PdfRect[]): PdfRect {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const r of rects) {
    if (r.x < minX) minX = r.x;
    if (r.y < minY) minY = r.y;
    if (r.x + r.w > maxX) maxX = r.x + r.w;
    if (r.y + r.h > maxY) maxY = r.y + r.h;
  }
  if (!Number.isFinite(minX)) return { x: 0, y: 0, w: 0, h: 0 };
  return {
    x: clampPct(minX),
    y: clampPct(minY),
    w: clampPct(maxX - minX),
    h: clampPct(maxY - minY),
  };
}

/**
 * Groups individual PDF/OCR word boxes on one page into visual reading-order lines
 * (top-to-bottom, left-to-right).
 */
export function groupWordsIntoVisualLines(
  pageNum: number,
  rawWords: PdfWordBox[],
): PdfLayoutLine[] {
  const words = rawWords.filter(
    (w) => w.text.trim().length > 0 && w.w > 0 && w.h > 0,
  );
  if (words.length === 0) return [];

  const heights = words.map((w) => w.h).sort((a, b) => a - b);
  const medianH = heights[Math.floor(heights.length / 2)] || 1.5;
  const rowTolerance = Math.max(0.45, medianH * 0.6);

  const sorted = [...words].sort((a, b) => a.y - b.y || a.x - b.x);
  const rows: PdfWordBox[][] = [];

  for (const word of sorted) {
    const centerY = word.y + word.h / 2;
    let bestRow: PdfWordBox[] | null = null;
    let bestDiff = Infinity;

    for (const row of rows) {
      const refY =
        row.reduce((sum, item) => sum + item.y + item.h / 2, 0) / row.length;
      const diff = Math.abs(centerY - refY);
      if (diff <= rowTolerance && diff < bestDiff) {
        bestDiff = diff;
        bestRow = row;
      }
    }

    if (bestRow) {
      bestRow.push(word);
    } else {
      rows.push([word]);
    }
  }

  rows.sort((ra, rb) => {
    const ya = ra.reduce((s, w) => s + w.y, 0) / ra.length;
    const yb = rb.reduce((s, w) => s + w.y, 0) / rb.length;
    return ya - yb;
  });

  return rows.map((row) => {
    row.sort((a, b) => a.x - b.x);
    return {
      page: pageNum,
      text: row.map((w) => w.text).join(" "),
      words: row,
      bbox: unionRect(row),
    };
  });
}

const STANDALONE_PAGE_NUM_RE =
  /^(?:page\s*)?[-–—(\[]*\s*\d{1,4}(?:\s*(?:of|\/)\s*\d{1,4})?\s*[-–—)\]]*$/i;

function normalizeMarginKey(text: string): string {
  return text
    .toLowerCase()
    .replace(/\d+/g, "#")
    .replace(/[^a-z#\s]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Filters clear page numbers, headers, and footers from visual page lines
 * so they are skipped during narration.
 */
export function filterHeadersFootersAndPageNumbers(
  lines: PdfLayoutLine[],
  totalPages: number,
): PdfLayoutLine[] {
  if (lines.length === 0) return lines;

  // Detect short lines repeated in top (<9%) or bottom (>91%) margin across 2+ pages.
  const marginCounts = new Map<string, Set<number>>();
  if (totalPages >= 2) {
    for (const line of lines) {
      const centerY = line.bbox.y + line.bbox.h / 2;
      const inMargin = centerY < 9 || centerY > 91;
      if (!inMargin || line.text.length > 72) continue;
      const key = normalizeMarginKey(line.text);
      if (!key) continue;
      const pages = marginCounts.get(key) ?? new Set<number>();
      pages.add(line.page);
      marginCounts.set(key, pages);
    }
  }

  return lines.filter((line) => {
    const trimmed = line.text.trim();
    if (!trimmed) return false;
    const centerY = line.bbox.y + line.bbox.h / 2;
    const inMargin = centerY < 9 || centerY > 91;

    // Skip clear standalone page numbers in margins (or isolated single number).
    if (inMargin && STANDALONE_PAGE_NUM_RE.test(trimmed)) {
      return false;
    }

    // Skip repeated headers/footers across multiple pages.
    if (inMargin && totalPages >= 2 && trimmed.length <= 72) {
      const key = normalizeMarginKey(trimmed);
      if (key && (marginCounts.get(key)?.size ?? 0) >= 2) {
        return false;
      }
    }

    return true;
  });
}

function mergeRowWordsIntoRect(rowWords: PdfWordBox[]): PdfRect {
  const rect = unionRect(rowWords);
  const padX = 0.35;
  const padY = 0.18;
  const x = clampPct(rect.x - padX);
  const y = clampPct(rect.y - padY);
  const w = clampPct(rect.w + padX * 2);
  const h = clampPct(rect.h + padY * 2);
  return { x, y, w: Math.min(100 - x, w), h: Math.min(100 - y, h) };
}

function normalizeToken(token: string): string {
  return token
    .toLowerCase()
    .replace(/[’‘'“”"`]/g, "")
    .replace(/[^a-z0-9\p{L}\p{N}]/gu, "")
    .trim();
}

function foldOcrConfusables(s: string): string {
  return s
    .replace(/rn/g, "m")
    .replace(/vv/g, "w")
    .replace(/0/g, "o")
    .replace(/[1|]/g, "l");
}

function editDistance(a: string, b: string): number {
  if (a === b) return 0;
  const m = a.length;
  const n = b.length;
  if (m === 0) return n;
  if (n === 0) return m;
  if (Math.abs(m - n) > 2) return 3;

  let prev = new Array<number>(n + 1);
  let curr = new Array<number>(n + 1);
  for (let j = 0; j <= n; j++) prev[j] = j;

  for (let i = 1; i <= m; i++) {
    curr[0] = i;
    for (let j = 1; j <= n; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      curr[j] = Math.min(prev[j] + 1, curr[j - 1] + 1, prev[j - 1] + cost);
    }
    const tmp = prev;
    prev = curr;
    curr = tmp;
  }
  return prev[n];
}

function tokenMatchScore(ocrNorm: string, queryNorm: string): number {
  if (!ocrNorm || !queryNorm) return 0;
  if (ocrNorm === queryNorm) return 1;
  const fa = foldOcrConfusables(ocrNorm);
  const fb = foldOcrConfusables(queryNorm);
  if (fa === fb) return 0.92;

  const maxLen = Math.max(ocrNorm.length, queryNorm.length);
  const dist = editDistance(fa, fb);
  if (maxLen <= 3) return dist === 0 ? 1 : 0;
  if (maxLen <= 6 && dist <= 1) return 0.78;
  if (maxLen >= 7 && dist <= 2) return 0.72;
  return 0;
}

interface FlatPdfWord extends PdfWordBox {
  page: number;
  lineIdx: number;
  norm: string;
}

function findNearestParagraphFallback(
  layout: PdfDocumentLayout,
  preferredPage: number,
  cursorLineIdx: number,
): LinePageMapping[] | null {
  const pageAsset =
    layout.pages.find((p) => p.page === preferredPage) ?? layout.pages[0];
  if (!pageAsset) return null;

  // Prefer explicit OCR/layout paragraph boxes when available.
  if (pageAsset.paragraphs && pageAsset.paragraphs.length > 0) {
    const pageLines = layout.lines.filter((l) => l.page === pageAsset.page);
    const refLine = pageLines[Math.min(Math.max(0, cursorLineIdx), pageLines.length - 1)];
    if (refLine) {
      const refY = refLine.bbox.y + refLine.bbox.h / 2;
      let bestPara = pageAsset.paragraphs[0];
      let bestDist = Infinity;
      for (const p of pageAsset.paragraphs) {
        const py = p.y + p.h / 2;
        const d = Math.abs(py - refY);
        if (d < bestDist) {
          bestDist = d;
          bestPara = p;
        }
      }
      return [{ page: pageAsset.page, boxes: [bestPara], union: bestPara }];
    }
    const first = pageAsset.paragraphs[0];
    return [{ page: pageAsset.page, boxes: [first], union: first }];
  }

  // Otherwise group the page's visual lines near the cursor as a paragraph band.
  const pageLines = layout.lines.filter((l) => l.page === pageAsset.page);
  if (pageLines.length > 0) {
    const u = unionRect(pageLines.slice(0, Math.min(4, pageLines.length)).map((l) => l.bbox));
    return [{ page: pageAsset.page, boxes: [u], union: u }];
  }

  // Last resort: soft main-body area of the page.
  const fallbackRect: PdfRect = { x: 8, y: 10, w: 84, h: 80 };
  return [{ page: pageAsset.page, boxes: [fallbackRect], union: fallbackRect }];
}

/**
 * Aligns ordered narration lines to digital PDF or OCR word boxes using fuzzy
 * matching (ignores case, quotes, and small OCR mistakes). If a line cannot be
 * matched precisely, falls back to highlighting the nearest paragraph area.
 */
export function alignLinesToPdfLayout<T extends { text: string }>(
  lines: T[],
  layout: PdfDocumentLayout | null | undefined,
): Array<T & { page?: number; highlight?: LinePageMapping[] }> {
  if (!layout || !layout.pages || layout.pages.length === 0) {
    return lines;
  }

  const flatWords: FlatPdfWord[] = [];
  layout.lines.forEach((pdfLine, lineIdx) => {
    for (const w of pdfLine.words) {
      const norm = normalizeToken(w.text);
      if (!norm) continue;
      flatWords.push({
        ...w,
        page: pdfLine.page,
        lineIdx,
        norm,
      });
    }
  });

  if (flatWords.length === 0) {
    return lines.map((line) => {
      const fallback = findNearestParagraphFallback(layout, 1, 0);
      return fallback ? { ...line, page: fallback[0].page, highlight: fallback } : line;
    });
  }

  let cursor = 0;
  let lastMatchedPage = flatWords[0].page;

  return lines.map((line) => {
    const queryTokens = line.text
      .split(/\s+/)
      .map(normalizeToken)
      .filter(Boolean);

    if (queryTokens.length === 0) return line;

    const first = queryTokens[0];
    const second = queryTokens[1];

    const searchStart = Math.max(0, cursor - 10);
    let matchStart = -1;
    let bestScore = -1;

    const scoreCandidate = (startIdx: number): number => {
      let matched = 0;
      const maxCheck = Math.min(queryTokens.length, 8);
      for (let q = 0; q < maxCheck; q++) {
        const target = flatWords[startIdx + q];
        if (!target) break;
        const direct = tokenMatchScore(target.norm, queryTokens[q]);
        if (direct > 0) {
          matched += direct;
        } else if (q + 1 < maxCheck && flatWords[startIdx + q + 1]) {
          const look = tokenMatchScore(flatWords[startIdx + q + 1].norm, queryTokens[q]);
          if (look > 0) matched += look * 0.6;
        }
      }
      return matched;
    };

    const windowEnd = Math.min(flatWords.length, cursor + 280);
    for (let i = searchStart; i < windowEnd; i++) {
      const w = flatWords[i];
      const hitFirst = tokenMatchScore(w.norm, first) > 0;
      const hitSecond = second ? tokenMatchScore(w.norm, second) > 0 : false;
      if (!hitFirst && !hitSecond) continue;
      const score = scoreCandidate(i);
      if (score > bestScore) {
        bestScore = score;
        matchStart = i;
        if (score >= Math.min(queryTokens.length, 4) * 0.92) {
          break;
        }
      }
    }

    if (bestScore < 1) {
      for (let i = 0; i < flatWords.length; i++) {
        if (tokenMatchScore(flatWords[i].norm, first) === 0) continue;
        const score = scoreCandidate(i);
        if (score > bestScore) {
          bestScore = score;
          matchStart = i;
          if (score >= Math.min(queryTokens.length, 4) * 0.92) break;
        }
      }
    }

    // Fallback: highlight nearest paragraph instead of failing!
    if (matchStart === -1 || bestScore < Math.min(1, queryTokens.length * 0.35)) {
      const curLineIdx = flatWords[Math.min(cursor, flatWords.length - 1)]?.lineIdx ?? 0;
      const fallback = findNearestParagraphFallback(layout, lastMatchedPage, curLineIdx);
      return fallback
        ? { ...line, page: fallback[0].page, highlight: fallback }
        : line;
    }

    const matchedWords: FlatPdfWord[] = [];
    let wi = matchStart;
    let qi = 0;
    let misses = 0;
    while (wi < flatWords.length && qi < queryTokens.length && misses <= 4) {
      const fw = flatWords[wi];
      const qt = queryTokens[qi];
      if (tokenMatchScore(fw.norm, qt) > 0) {
        matchedWords.push(fw);
        wi += 1;
        qi += 1;
        misses = 0;
      } else if (
        flatWords[wi + 1] &&
        tokenMatchScore(flatWords[wi + 1].norm, qt) > 0
      ) {
        matchedWords.push(fw);
        wi += 1;
        misses += 1;
      } else if (queryTokens[qi + 1] && tokenMatchScore(fw.norm, queryTokens[qi + 1]) > 0) {
        qi += 1;
        misses += 1;
      } else {
        matchedWords.push(fw);
        wi += 1;
        qi += 1;
        misses += 1;
      }
    }

    if (matchedWords.length === 0) {
      const curLineIdx = flatWords[Math.min(cursor, flatWords.length - 1)]?.lineIdx ?? 0;
      const fallback = findNearestParagraphFallback(layout, lastMatchedPage, curLineIdx);
      return fallback
        ? { ...line, page: fallback[0].page, highlight: fallback }
        : line;
    }

    cursor = Math.max(cursor, wi);
    lastMatchedPage = matchedWords[0].page;

    const byPage = new Map<number, Map<number, PdfWordBox[]>>();
    for (const mw of matchedWords) {
      let pageRows = byPage.get(mw.page);
      if (!pageRows) {
        pageRows = new Map<number, PdfWordBox[]>();
        byPage.set(mw.page, pageRows);
      }
      let rowList = pageRows.get(mw.lineIdx);
      if (!rowList) {
        rowList = [];
        pageRows.set(mw.lineIdx, rowList);
      }
      rowList.push({ text: mw.text, x: mw.x, y: mw.y, w: mw.w, h: mw.h });
    }

    const highlight: LinePageMapping[] = [];
    const sortedPages = Array.from(byPage.keys()).sort((a, b) => a - b);
    for (const pageNum of sortedPages) {
      const pageRows = byPage.get(pageNum)!;
      const sortedRowKeys = Array.from(pageRows.keys()).sort((a, b) => a - b);
      const boxes = sortedRowKeys.map((rk) =>
        mergeRowWordsIntoRect(pageRows.get(rk)!),
      );
      const words = sortedRowKeys.flatMap((rk) => pageRows.get(rk)!);
      highlight.push({
        page: pageNum,
        boxes,
        union: unionRect(boxes),
        words,
      });
    }

    return {
      ...line,
      page: sortedPages[0],
      highlight,
    };
  });
}

export interface EstimatedWordTiming {
  index: number;
  word: string;
  startMs: number;
  endMs: number;
}

/**
 * Estimates per-word start/end timestamps within a spoken line using character length
 * plus a small extra pause weight for punctuation.
 */
export function estimateWordTimings(
  text: string,
  startMs: number,
  endMs: number,
): EstimatedWordTiming[] {
  const words = text.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return [];
  const duration = Math.max(100, endMs - startMs);

  const weights = words.map((w) => {
    let weight = Math.max(1, w.replace(/[^a-z0-9\p{L}\p{N}]/gu, "").length);
    if (/[.!?]["'”’)\]]*$/.test(w)) weight += 4.5;
    else if (/[,;:]["'”’)\]]*$/.test(w)) weight += 2.5;
    else if (/[-–—]$/.test(w)) weight += 2.0;
    return weight;
  });

  const totalWeight = weights.reduce((sum, w) => sum + w, 0) || 1;
  let cursor = startMs;

  return words.map((word, index) => {
    const sliceMs = (weights[index] / totalWeight) * duration;
    const itemStart = cursor;
    const itemEnd = index === words.length - 1 ? endMs : cursor + sliceMs;
    cursor = itemEnd;
    return { index, word, startMs: itemStart, endMs: itemEnd };
  });
}

/**
 * Returns the index of the currently spoken word inside a line for `currentMs`.
 */
export function findActiveWordIndex(
  timings: EstimatedWordTiming[],
  currentMs: number,
): number {
  if (timings.length === 0) return -1;
  if (currentMs <= timings[0].startMs) return 0;
  for (let i = 0; i < timings.length; i++) {
    if (currentMs >= timings[i].startMs && currentMs < timings[i].endMs) {
      return i;
    }
  }
  return timings.length - 1;
}
