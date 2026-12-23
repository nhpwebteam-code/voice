import type { AmbienceSettings } from "@/lib/ambience-config";
import { alignLinesToPdfLayout } from "@/lib/pdf-align";
import type {
  PdfDocumentLayout,
  SpeakResponse,
  SpokenLine,
} from "@/types/narration";

const STORAGE_KEY = "narria:reader-session:v1";

export interface ReaderChunkEntry {
  index: number;
  audio_url: string;
  duration_ms: number;
  offset_ms: number;
  lines: SpokenLine[];
}

export interface ReaderSession extends SpeakResponse {
  bookId?: string;
  title?: string;
  savedAt: number;
  chunks?: ReaderChunkEntry[];
  totalChunks?: number;
  isComplete?: boolean;
  resumePositionMs?: number;
  pdfLayout?: PdfDocumentLayout | null;
  ambience?: AmbienceSettings;
}

export function clearReaderSession(): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.removeItem(STORAGE_KEY);
    window.dispatchEvent(new Event("narria-session-updated"));
  } catch {
    // Ignore storage errors.
  }
}

export function deriveStoryTitle(story: string): string {
  const firstLine = story
    .replace(/\r\n?/g, "\n")
    .split("\n")
    .map((line) => line.trim())
    .find((line) => line.length > 0);
  if (!firstLine) return "Untitled Story";
  if (firstLine.length <= 54) return firstLine;
  return `${firstLine.slice(0, 51).trimEnd()}…`;
}

export function buildReaderSessionFromChunks(
  chunkResponses: SpeakResponse[],
  options: {
    title?: string;
    totalChunks?: number;
    isComplete?: boolean;
    pdfLayout?: PdfDocumentLayout | null;
    ambience?: AmbienceSettings;
  } = {},
): ReaderSession | null {
  if (chunkResponses.length === 0) return null;

  const chunks: ReaderChunkEntry[] = [];
  const allLines: SpokenLine[] = [];
  let offsetMs = 0;
  let cachedCount = 0;
  let generatedCount = 0;

  chunkResponses.forEach((resp, idx) => {
    const shiftedLines: SpokenLine[] = resp.lines.map((line) => ({
      ...line,
      start_time: line.start_time + offsetMs,
      end_time: line.end_time + offsetMs,
    }));

    chunks.push({
      index: idx,
      audio_url: resp.audio_url,
      duration_ms: resp.total_duration_ms,
      offset_ms: offsetMs,
      lines: shiftedLines,
    });

    allLines.push(...shiftedLines);
    offsetMs += resp.total_duration_ms;
    cachedCount += resp.cached_count;
    generatedCount += resp.generated_count;
  });

  const first = chunkResponses[0];
  const alignedLines = options.pdfLayout
    ? alignLinesToPdfLayout(allLines, options.pdfLayout)
    : allLines;
  return {
    provider: first.provider,
    audio_url: first.audio_url,
    total_duration_ms: offsetMs,
    cached_count: cachedCount,
    generated_count: generatedCount,
    lines: alignedLines,
    chunks,
    totalChunks: options.totalChunks ?? chunkResponses.length,
    isComplete: options.isComplete ?? true,
    title: options.title,
    ...(options.pdfLayout ? { pdfLayout: options.pdfLayout } : {}),
    ...(options.ambience ? { ambience: options.ambience } : {}),
    savedAt: Date.now(),
  };
}

export function saveReaderSession(
  speakResult: SpeakResponse | ReaderSession,
  title?: string,
): void {
  if (typeof window === "undefined") return;
  try {
    const payload: ReaderSession = {
      ...speakResult,
      ...(title ? { title } : {}),
      savedAt: Date.now(),
    };
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(payload));
    // Notify any open listener in the same tab too.
    window.dispatchEvent(new Event("narria-session-updated"));
  } catch {
    // Ignore storage quota or privacy-mode errors.
  }
}

export function loadReaderSession(): ReaderSession | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<ReaderSession>;
    if (
      !parsed ||
      typeof parsed.audio_url !== "string" ||
      !Array.isArray(parsed.lines) ||
      parsed.lines.length === 0
    ) {
      return null;
    }
    return parsed as ReaderSession;
  } catch {
    return null;
  }
}
