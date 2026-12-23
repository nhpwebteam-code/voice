import { createCanvas, loadImage } from "@napi-rs/canvas";
import type { Page } from "tesseract.js";
import { groupWordsIntoVisualLines, unionRect } from "@/lib/pdf-align";
import type { PdfLayoutLine, PdfRect, PdfWordBox } from "@/types/narration";

const TARGET_LONG_SIDE = 1600;
const MIN_WORD_CONFIDENCE = 45;
export const LOW_PAGE_CONFIDENCE_THRESHOLD = 68;

// Keep letters (including Telugu/Hindi/Latin), combining marks, digits, quotes, and standard punctuation.
const STRAY_SYMBOL_RE = /[~^_`@#$*=<>|{}\[\]\\§¢¬°±×÷•·¶†‡™®©]+/g;

/**
 * Preprocesses a photo or scanned page image for cleaner OCR:
 * 1. Scale so the long side is ~1600px (downscales large photos, mildly upscales tiny ones)
 * 2. Convert to grayscale using perceptual luminance
 * 3. Boost contrast via 2nd–98th percentile stretch
 * 4. Apply Otsu global thresholding to crisp black-on-white
 */
export async function preprocessImageForOcrWithSize(
  inputBuffer: Buffer,
): Promise<{ buffer: Buffer; width: number; height: number }> {
  const image = await loadImage(inputBuffer);
  const srcWidth = image.width;
  const srcHeight = image.height;
  if (!srcWidth || !srcHeight) {
    return { buffer: inputBuffer, width: 1, height: 1 };
  }

  const longSide = Math.max(srcWidth, srcHeight);
  let scale = TARGET_LONG_SIDE / longSide;
  // Avoid extreme upscaling of very small images.
  if (scale > 2.5) scale = 2.5;

  const width = Math.max(1, Math.round(srcWidth * scale));
  const height = Math.max(1, Math.round(srcHeight * scale));

  const canvas = createCanvas(width, height);
  const ctx = canvas.getContext("2d");

  // White background in case of transparent PNGs/WebPs.
  ctx.fillStyle = "#FFFFFF";
  ctx.fillRect(0, 0, width, height);
  ctx.imageSmoothingEnabled = true;
  ctx.drawImage(image, 0, 0, width, height);

  const imgData = ctx.getImageData(0, 0, width, height);
  const data = imgData.data;
  const totalPixels = width * height;
  const gray = new Uint8Array(totalPixels);
  const histogram = new Uint32Array(256);

  // Step 1: grayscale conversion
  for (let i = 0, p = 0; i < data.length; i += 4, p++) {
    const lum = Math.round(
      0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2],
    );
    gray[p] = lum;
    histogram[lum] += 1;
  }

  // Step 2: contrast stretch (clip bottom 0.2% and top 0.2% so sparse text on white pages stays crisp)
  const lowTarget = Math.floor(totalPixels * 0.002);
  const highTarget = Math.floor(totalPixels * 0.998);
  let cumulative = 0;
  let minVal = 0;
  let maxVal = 255;

  for (let v = 0; v < 256; v++) {
    cumulative += histogram[v];
    if (cumulative >= lowTarget) {
      minVal = v;
      break;
    }
  }
  cumulative = 0;
  for (let v = 0; v < 256; v++) {
    cumulative += histogram[v];
    if (cumulative >= highTarget) {
      maxVal = v;
      break;
    }
  }

  const stretchedHist = new Uint32Array(256);
  const rawRange = maxVal - minVal;
  if (rawRange >= 20) {
    for (let p = 0; p < totalPixels; p++) {
      const stretched = Math.max(
        0,
        Math.min(255, Math.round(((gray[p] - minVal) / rawRange) * 255)),
      );
      gray[p] = stretched;
      stretchedHist[stretched] += 1;
    }
  } else {
    // Low-variance page (e.g., clean white page with very sparse ink): keep raw grayscale.
    for (let v = 0; v < 256; v++) {
      stretchedHist[v] = histogram[v];
    }
  }

  // Step 3: Otsu threshold computation
  let sumTotal = 0;
  for (let v = 0; v < 256; v++) {
    sumTotal += v * stretchedHist[v];
  }

  let sumBg = 0;
  let weightBg = 0;
  let maxVariance = -1;
  let threshold = 160;

  for (let v = 0; v < 256; v++) {
    weightBg += stretchedHist[v];
    if (weightBg === 0) continue;
    const weightFg = totalPixels - weightBg;
    if (weightFg === 0) break;

    sumBg += v * stretchedHist[v];
    const meanBg = sumBg / weightBg;
    const meanFg = (sumTotal - sumBg) / weightFg;
    const variance = weightBg * weightFg * (meanBg - meanFg) * (meanBg - meanFg);
    if (variance > maxVariance) {
      maxVariance = variance;
      threshold = v;
    }
  }

  // Slightly bias threshold upward so faint ink stays dark on white paper.
  const finalThreshold = Math.min(215, Math.max(95, threshold + 8));

  for (let i = 0, p = 0; i < data.length; i += 4, p++) {
    const bw = gray[p] >= finalThreshold ? 255 : 0;
    data[i] = bw;
    data[i + 1] = bw;
    data[i + 2] = bw;
    data[i + 3] = 255;
  }

  ctx.putImageData(imgData, 0, 0);
  return { buffer: canvas.toBuffer("image/png"), width, height };
}

export async function preprocessImageForOcr(inputBuffer: Buffer): Promise<Buffer> {
  const { buffer } = await preprocessImageForOcrWithSize(inputBuffer);
  return buffer;
}

const BROKEN_WORD_SUFFIX_RE =
  /\b([A-Za-z]{2,})\s+(ing|ed|tion|sion|ment|ness|ful|less|able|ible|ly)\b/g;

const COMMON_BROKEN_STARTS: ReadonlyArray<[RegExp, string]> = [
  [/\bt\s+he\b/gi, "the"],
  [/\bth\s+e\b/gi, "the"],
  [/\ba\s+nd\b/gi, "and"],
  [/\ban\s+d\b/gi, "and"],
  [/\bw\s+as\b/gi, "was"],
  [/\bo\s+f\b/gi, "of"],
  [/\bs\s+aid\b/gi, "said"],
  [/\bw\s+ith\b/gi, "with"],
  [/\bf\s+or\b/gi, "for"],
  [/\bh\s+er\b/gi, "her"],
  [/\bh\s+is\b/gi, "his"],
  [/\bt\s+hat\b/gi, "that"],
  [/\bn\s+ot\b/gi, "not"],
  [/\by\s+ou\b/gi, "you"],
];

function mergeBrokenOcrWords(line: string): string {
  let out = line
    // Repair inline hyphenated breaks like "won- derful" -> "wonderful".
    .replace(/([\p{L}])-\s+([\p{Ll}])/gu, "$1$2")
    .replace(BROKEN_WORD_SUFFIX_RE, "$1$2");

  // Repair OCR kerning stutter like "g goin g" -> "going" (duplicate leading letter + split suffix).
  out = out.replace(
    /\b([A-Za-z])\s+(\1[a-z]{2,})\s+([a-z]{1,2})\b/g,
    "$2$3",
  );

  for (const [pattern, replacement] of COMMON_BROKEN_STARTS) {
    out = out.replace(pattern, (match) => {
      // Preserve capitalization if the broken word started with uppercase.
      return match[0] === match[0].toUpperCase()
        ? replacement[0].toUpperCase() + replacement.slice(1)
        : replacement;
    });
  }
  return out;
}

const STRAY_SYMBOL_SINGLE_RE = /[~^_`@#$*=<>|{}\[\]\\§¢¬°±×÷•·¶†‡™®©]/;
const VALID_SHORT_WRAPPED_WORD_RE =
  /^(?:["'“”‘’][\p{L}]|[\p{L}]["'“”‘’.,!?])$/u;

function cleanOcrToken(rawToken: string): string | null {
  const trimmed = rawToken.trim();
  if (!trimmed) return null;

  // Drop 1-2 character tokens that contain stray or non-word symbols (e.g. "~a", "r:", "|1", ".,"),
  // while preserving legitimate quoted/punctuated single-letter words (e.g. "\"I", "I,", "a.").
  if (trimmed.length <= 2) {
    if (STRAY_SYMBOL_SINGLE_RE.test(trimmed)) {
      return null;
    }
    const hasNonWordChar = /[^\p{L}\p{M}\p{N}]/u.test(trimmed);
    if (hasNonWordChar) {
      if (VALID_SHORT_WRAPPED_WORD_RE.test(trimmed)) {
        return trimmed;
      }
      return null;
    }
    return trimmed;
  }

  const cleaned = trimmed.replace(STRAY_SYMBOL_RE, "").trim();
  if (!cleaned) return null;

  // Drop tokens with zero letters/digits.
  if (!/[\p{L}\p{N}]/u.test(cleaned)) {
    return null;
  }

  return cleaned;
}

function cleanOcrLine(rawLine: string): string {
  const strippedTokens = rawLine
    .split(/\s+/)
    .map(cleanOcrToken)
    .filter((t): t is string => Boolean(t));

  const withoutStray = mergeBrokenOcrWords(strippedTokens.join(" "))
    // Remove space before standard closing punctuation.
    .replace(/\s+([.,!?;:])/g, "$1")
    // Normalize repeated dashes noise.
    .replace(/[-–—]{3,}/g, " ")
    .replace(/\s+/g, " ")
    .trim();

  if (!withoutStray) return "";

  const letterOrDigitMatches = withoutStray.match(/[\p{L}\p{N}]/gu) ?? [];
  const nonSpaceChars = withoutStray.replace(/\s+/g, "").length;
  if (nonSpaceChars === 0 || letterOrDigitMatches.length === 0) return "";

  // Drop lines composed mostly of symbols/punctuation noise.
  if (letterOrDigitMatches.length / nonSpaceChars < 0.45) {
    return "";
  }

  // Drop tiny single-token garbage lines unless it's a real short word like "I" or "a".
  if (
    letterOrDigitMatches.length === 1 &&
    !/^[aAI0-9]$/.test(withoutStray)
  ) {
    return "";
  }

  return withoutStray;
}

/**
 * Reconstructs clean paragraphs from Tesseract output:
 * - Drops low-confidence words (< 45%)
 * - Strips stray symbols and symbol-heavy lines
 * - Keeps normal punctuation and quotes intact
 */
export function extractCleanOcrText(page: Page): string {
  if (page.blocks && page.blocks.length > 0) {
    const paragraphs: string[] = [];

    for (const block of page.blocks) {
      for (const paragraph of block.paragraphs ?? []) {
        const cleanedLines: string[] = [];

        for (const line of paragraph.lines ?? []) {
          const goodWords = (line.words ?? [])
            .filter((word) => {
              const txt = (word.text ?? "").trim();
              if (!txt) return false;
              const conf = typeof word.confidence === "number" ? word.confidence : 100;
              if (conf < MIN_WORD_CONFIDENCE) return false;
              // Check the raw token isn't empty after stray symbol removal.
              const stripped = txt.replace(STRAY_SYMBOL_RE, "").trim();
              return stripped.length > 0;
            })
            .map((word) => word.text.trim())
            .filter(Boolean);

          const joined = cleanOcrLine(goodWords.join(" "));
          if (joined) {
            cleanedLines.push(joined);
          }
        }

        if (cleanedLines.length > 0) {
          paragraphs.push(cleanedLines.join("\n"));
        }
      }
    }

    if (paragraphs.length > 0) {
      return paragraphs.join("\n\n");
    }
  }

  // Fallback to raw page.text if blocks weren't returned.
  return (page.text ?? "")
    .split("\n")
    .map(cleanOcrLine)
    .filter(Boolean)
    .join("\n");
}

function toPct(val: number, max: number): number {
  if (!max || max <= 0) return 0;
  return Math.max(0, Math.min(100, Number(((val / max) * 100).toFixed(3))));
}

const SHORT_REAL_UPPER = new Set([
  "I", "A", "OK", "OH", "HI", "NO", "SO", "GO", "UP", "IN", "ON", "AT",
  "TO", "OF", "AS", "HE", "WE", "ME", "MY", "IS", "IT", "BE", "BY", "DO",
  "OR", "IF", "AN", "AM", "US", "MR", "MS", "DR",
]);

function countAlphaNum(s: string): number {
  return (s.match(/[\p{L}\p{N}]/gu) ?? []).length;
}

function computeMedianWordHeight(words: PdfWordBox[]): number {
  const heights = words
    .filter((w) => countAlphaNum(w.text) >= 3 && w.h > 0.3 && w.h < 15)
    .map((w) => w.h)
    .sort((a, b) => a - b);
  if (heights.length < 6) {
    const all = words.filter((w) => w.h > 0.3 && w.h < 15).map((w) => w.h).sort((a, b) => a - b);
    if (all.length === 0) return 0;
    return all[Math.floor(all.length / 2)];
  }
  return heights[Math.floor(heights.length / 2)];
}

/**
 * Drops obvious non-text cartoon/speck boxes relative to the page's median body text height.
 */
function isPlausibleWordBox(word: PdfWordBox, medianH: number): boolean {
  if (medianH <= 0) return true;
  const alnum = countAlphaNum(word.text);
  if (alnum === 0) return false;

  // Tiny specks (e.g. dots in water/grass mistaken for "2" or "RA").
  if (word.h < medianH * 0.5) return false;

  // Oversized single/short glyphs from adjacent illustrations (keep headings with >= 4 letters).
  if (alnum <= 2 && word.h > medianH * 1.65) return false;

  // Implausibly stretched horizontal width for 1–2 chars (e.g. a dog's back mistaken for "Na" or "PF").
  if (alnum <= 2 && word.w / alnum > medianH * 1.55) return false;

  // Implausibly narrow multi-char token (e.g. vertical strokes mistaken for "oo").
  if (alnum >= 2 && word.w / alnum < medianH * 0.35) return false;

  return true;
}

/**
 * Splits a visual line into horizontal clusters and drops tiny isolated artwork fragments
 * sitting far away from the main text cluster (e.g. "RA 2" inside an illustration beside text).
 */
function pruneIsolatedLineNoise(
  words: PdfWordBox[],
  medianH: number,
): PdfWordBox[] {
  if (words.length <= 2) return words;
  const sorted = [...words].sort((a, b) => a.x - b.x);
  const gapLimit = Math.max(8, medianH > 0 ? medianH * 3.8 : 8);

  const clusters: PdfWordBox[][] = [[sorted[0]]];
  for (let i = 1; i < sorted.length; i++) {
    const prev = clusters[clusters.length - 1][clusters[clusters.length - 1].length - 1];
    const gap = sorted[i].x - (prev.x + prev.w);
    if (gap > gapLimit) {
      clusters.push([sorted[i]]);
    } else {
      clusters[clusters.length - 1].push(sorted[i]);
    }
  }

  if (clusters.length === 1) return sorted;

  const hasMainCluster = clusters.some((c) => {
    const letters = c.reduce((sum, w) => sum + countAlphaNum(w.text), 0);
    return c.length >= 3 || letters >= 10;
  });
  if (!hasMainCluster) return sorted;

  return clusters
    .filter((c) => {
      if (c.length >= 3) return true;
      const letters = c.reduce((sum, w) => sum + countAlphaNum(w.text), 0);
      return letters >= 6;
    })
    .flat();
}

function isGarbageStandaloneLine(words: PdfWordBox[], medianH: number): boolean {
  if (words.length === 0) return true;
  const totalLetters = words.reduce((sum, w) => sum + countAlphaNum(w.text), 0);

  // Single short uppercase/mixed noise token like "MN", "PF", or "Vi.".
  if (words.length === 1) {
    const raw = words[0].text.replace(/[^A-Za-z0-9]/g, "");
    if (
      raw.length <= 2 &&
      !SHORT_REAL_UPPER.has(raw.toUpperCase()) &&
      !["am", "an", "at", "be", "by", "do", "go", "he", "hi", "if", "in", "is", "it", "me", "my", "no", "of", "oh", "ok", "on", "or", "so", "to", "up", "us", "we"].includes(raw.toLowerCase())
    ) {
      return true;
    }
    // Single isolated pronoun "I" on its own line (e.g. a stick/tree trunk in an illustration).
    if (raw === "I" && !/[.!?]/.test(words[0].text)) return true;
    if (raw.length === 1 && !/^[aAI0-9]$/.test(raw)) return true;
  }

  // Two tiny scattered fragments totaling <= 3 letters (e.g. "Vi. I" inside a cartoon).
  if (words.length === 2 && totalLetters <= 3) {
    const gapLimit = Math.max(8, medianH > 0 ? medianH * 3.5 : 8);
    const sorted = [...words].sort((a, b) => a.x - b.x);
    if (sorted[1].x - (sorted[0].x + sorted[0].w) > gapLimit) {
      return true;
    }
  }

  // Scattered short fragments separated by huge horizontal gaps (e.g. "a  Vi.  de" over an image).
  const maxTokenLen = Math.max(...words.map((w) => countAlphaNum(w.text)));
  if (words.length <= 3 && maxTokenLen <= 2 && totalLetters <= 5) {
    const gapLimit = Math.max(8, medianH > 0 ? medianH * 3.5 : 8);
    const sorted = [...words].sort((a, b) => a.x - b.x);
    const hasHugeGap = sorted.some((w, i) => {
      if (i === 0) return false;
      const prev = sorted[i - 1];
      return w.x - (prev.x + prev.w) > gapLimit;
    });
    if (hasHugeGap || (words.length >= 2 && words.every((w) => countAlphaNum(w.text) === 1))) {
      return true;
    }
  }

  return false;
}

/**
 * Extracts word-level percentage bounding boxes (0..100), reading-order lines,
 * paragraph fallback boxes, clean text, and average confidence from Tesseract.
 */
export function extractOcrPageLayout(
  page: Page,
  pageNum: number,
  imgWidth: number,
  imgHeight: number,
): {
  text: string;
  lines: PdfLayoutLine[];
  paragraphs: PdfRect[];
  avgConfidence: number;
  lowConfidence: boolean;
} {
  const rawWordBoxes: PdfWordBox[] = [];
  const paragraphWordEntries: Array<PdfWordBox[]> = [];
  let confSum = 0;
  let confCount = 0;

  if (page.blocks && page.blocks.length > 0) {
    for (const block of page.blocks) {
      for (const paragraph of block.paragraphs ?? []) {
        const paraWords: PdfWordBox[] = [];

        for (const line of paragraph.lines ?? []) {
          for (const word of line.words ?? []) {
            const rawText = (word.text ?? "").trim();
            if (!rawText) continue;
            const conf =
              typeof word.confidence === "number" ? word.confidence : 0;
            if (conf < MIN_WORD_CONFIDENCE) continue;

            const cleaned = cleanOcrToken(rawText);
            if (!cleaned) continue;

            const bbox = word.bbox;
            if (bbox && imgWidth > 0 && imgHeight > 0) {
              const x = toPct(bbox.x0, imgWidth);
              const y = toPct(bbox.y0, imgHeight);
              const w = toPct(Math.max(1, bbox.x1 - bbox.x0), imgWidth);
              const h = toPct(Math.max(1, bbox.y1 - bbox.y0), imgHeight);
              if (w > 0 && h > 0) {
                const box: PdfWordBox = { text: cleaned, x, y, w, h };
                rawWordBoxes.push(box);
                paraWords.push(box);
              }
            }

            confSum += conf;
            confCount += 1;
          }
        }

        if (paraWords.length > 0) {
          paragraphWordEntries.push(paraWords);
        }
      }
    }
  }

  // Geometric denoising: drop obvious artwork specks/shapes relative to median body text size.
  const medianH = computeMedianWordHeight(rawWordBoxes);
  const filteredWords = rawWordBoxes.filter((w) => isPlausibleWordBox(w, medianH));

  // Group into visual reading-order lines, then prune isolated cartoon fragments & garbage lines.
  const groupedLines = groupWordsIntoVisualLines(pageNum, filteredWords);
  const cleanLines: PdfLayoutLine[] = [];
  for (const line of groupedLines) {
    const prunedWords = pruneIsolatedLineNoise(line.words, medianH);
    if (isGarbageStandaloneLine(prunedWords, medianH)) continue;

    const cleanedText = cleanOcrLine(prunedWords.map((w) => w.text).join(" "));
    if (!cleanedText) continue;

    cleanLines.push({
      ...line,
      text: cleanedText,
      words: prunedWords,
      bbox: unionRect(prunedWords),
    });
  }

  const paragraphBoxes: PdfRect[] = [];
  for (const paraWords of paragraphWordEntries) {
    const kept = paraWords.filter((w) => isPlausibleWordBox(w, medianH));
    if (kept.length > 0) {
      paragraphBoxes.push(unionRect(kept));
    }
  }

  const avgConfidence =
    confCount > 0 ? Math.round(confSum / confCount) : 0;
  const lowConfidence =
    confCount === 0 || avgConfidence < LOW_PAGE_CONFIDENCE_THRESHOLD;
  const text =
    cleanLines.length > 0
      ? cleanLines.map((l) => l.text).join(" ")
      : extractCleanOcrText(page);

  return {
    text,
    lines: cleanLines,
    paragraphs: paragraphBoxes,
    avgConfidence,
    lowConfidence,
  };
}
