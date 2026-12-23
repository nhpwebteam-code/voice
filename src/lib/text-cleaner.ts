const PAGE_NUMBER_RE =
  /^(?:page\s*\d+(?:\s*(?:of|\/)\s*\d+)?|\d+\s*(?:of|\/)\s*\d+|[-–—•·]?\s*\d{1,4}\s*[-–—•·]?|\[?\d{1,4}\]?)$/i;

const HTML_ENTITIES: Record<string, string> = {
  "&nbsp;": " ",
  "&amp;": "&",
  "&lt;": "<",
  "&gt;": ">",
  "&quot;": '"',
  "&#39;": "'",
  "&apos;": "'",
  "&ldquo;": "“",
  "&rdquo;": "”",
  "&lsquo;": "‘",
  "&rsquo;": "’",
  "&mdash;": "—",
  "&ndash;": "–",
  "&hellip;": "…",
};

function decodeHtmlEntities(text: string): string {
  return text
    .replace(/&(?:nbsp|amp|lt|gt|quot|#39|apos|ldquo|rdquo|lsquo|rsquo|mdash|ndash|hellip);/gi, (match) => {
      return HTML_ENTITIES[match.toLowerCase()] ?? match;
    })
    .replace(/&#(\d+);/g, (_, dec) => {
      const code = Number(dec);
      return Number.isFinite(code) ? String.fromCodePoint(code) : "";
    })
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => {
      const code = parseInt(hex, 16);
      return Number.isFinite(code) ? String.fromCodePoint(code) : "";
    });
}

export function htmlToReadableText(html: string): string {
  const withoutScripts = html
    .replace(/<style[\s\S]*?<\/style>/gi, "")
    .replace(/<script[\s\S]*?<\/script>/gi, "")
    .replace(/<head[\s\S]*?<\/head>/gi, "");

  const withBreaks = withoutScripts
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(?:p|div|h[1-6]|li|blockquote|section|article|tr)>/gi, "\n\n")
    .replace(/<(?:p|div|h[1-6]|li|blockquote|section|article|tr)\b[^>]*>/gi, "")
    .replace(/<[^>]+>/g, "");

  return decodeHtmlEntities(withBreaks);
}

function normalizeHeaderKey(line: string): string {
  return line
    .trim()
    .toLowerCase()
    .replace(/\b\d+\b/g, "#")
    .replace(/\s+/g, " ");
}

function fixHyphenatedBreaks(text: string): string {
  // Join word-\nword when split across lines (e.g. "won-\nderful" -> "wonderful").
  return text.replace(/([\p{L}])-\n([\p{Ll}])/gu, "$1$2");
}

function normalizeParagraphWhitespace(text: string): string {
  return text
    .replace(/\r\n?/g, "\n")
    .split(/\n{2,}/)
    .map((block) =>
      block
        .split("\n")
        .map((line) => line.trim())
        .filter((line) => line.length > 0 && !PAGE_NUMBER_RE.test(line))
        .join(" ")
        .replace(/\s+/g, " ")
        .trim(),
    )
    .filter((block) => block.length > 0)
    .join("\n\n")
    .trim();
}

/**
 * Cleans multi-page extracted text:
 * - Removes repeated headers and footers across pages
 * - Removes standalone page numbers
 * - Repairs hyphenated line breaks
 * - Collapses extra blank lines while keeping paragraph breaks
 */
export function cleanExtractedPages(pages: string[]): string {
  const normalizedPages = pages.map((raw) =>
    fixHyphenatedBreaks(raw.replace(/\r\n?/g, "\n")),
  );

  // Detect repeated headers/footers across pages (only when there are >= 2 pages).
  const repeatedEdgeLines = new Set<string>();
  if (normalizedPages.length >= 2) {
    const edgeCounts = new Map<string, number>();

    for (const page of normalizedPages) {
      const nonEmpty = page
        .split("\n")
        .map((line) => line.trim())
        .filter((line) => line.length > 0);
      if (nonEmpty.length === 0) continue;

      const edges = new Set<string>();
      for (const candidate of [
        nonEmpty[0],
        nonEmpty[1],
        nonEmpty[nonEmpty.length - 1],
        nonEmpty[nonEmpty.length - 2],
      ]) {
        if (!candidate || candidate.length > 90) continue;
        const key = normalizeHeaderKey(candidate);
        if (key.length > 0) edges.add(key);
      }

      for (const key of edges) {
        edgeCounts.set(key, (edgeCounts.get(key) ?? 0) + 1);
      }
    }

    const minOccurrences = normalizedPages.length >= 4
      ? Math.max(2, Math.floor(normalizedPages.length * 0.4))
      : 2;

    for (const [key, count] of edgeCounts.entries()) {
      if (count >= minOccurrences) {
        repeatedEdgeLines.add(key);
      }
    }
  }

  const cleanedPages: string[] = [];

  for (const page of normalizedPages) {
    const filteredLines = page
      .split("\n")
      .map((line) => line.replace(/[ \t]+/g, " ").trim())
      .filter((line) => {
        if (!line) return true; // Keep empty lines so paragraph boundaries survive.
        if (PAGE_NUMBER_RE.test(line)) return false;
        if (repeatedEdgeLines.has(normalizeHeaderKey(line))) return false;
        return true;
      });

    const cleaned = normalizeParagraphWhitespace(filteredLines.join("\n"));
    if (cleaned) cleanedPages.push(cleaned);
  }

  return cleanedPages
    .join("\n\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

export function cleanExtractedText(raw: string): string {
  return cleanExtractedPages([raw]);
}
