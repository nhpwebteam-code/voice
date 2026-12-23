import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

export const VOICES_DIR = path.join(process.cwd(), "tts-server", "voices");
const CACHE_ROOT = path.join(process.cwd(), ".cache", "tts");
const LINES_DIR = path.join(CACHE_ROOT, "lines");
const MERGED_DIR = path.join(CACHE_ROOT, "merged");
const VOICE_CACHE_INDEX = path.join(CACHE_ROOT, "voice-cache-index.json");

const SAFE_VOICE_ID_RE = /^[a-z0-9_-]{4,64}$/;

export interface CustomVoiceMetadata {
  voiceId: string;
  ownerId: string | null;
  durationSec: number;
  createdAt: string;
  consentAccepted: true;
  wavPath: string;
  txtPath: string;
  metaPath: string;
  transcript: string;
}

type VoiceCacheIndex = Record<
  string,
  { lines: string[]; merged: string[] }
>;

export function sanitizeVoiceId(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const clean = raw.trim().toLowerCase();
  return SAFE_VOICE_ID_RE.test(clean) ? clean : null;
}

export function generateVoiceId(ownerId?: string | null): string {
  const prefix = ownerId
    ? crypto.createHash("sha256").update(ownerId).digest("hex").slice(0, 8)
    : "guest";
  return `${prefix}_${crypto.randomBytes(8).toString("hex")}`;
}

export function ensureVoicesDir(): void {
  fs.mkdirSync(VOICES_DIR, { recursive: true });
}

export function isValidWavBuffer(buf: Buffer): boolean {
  if (buf.length < 44) return false;
  return (
    buf.subarray(0, 4).toString("ascii") === "RIFF" &&
    buf.subarray(8, 12).toString("ascii") === "WAVE"
  );
}

export function saveCustomVoiceSample(params: {
  voiceId: string;
  ownerId: string | null;
  wavBuffer: Buffer;
  transcript: string;
  durationSec: number;
}): CustomVoiceMetadata {
  ensureVoicesDir();
  const safeId = sanitizeVoiceId(params.voiceId);
  if (!safeId) {
    throw new Error("Invalid custom voice id.");
  }

  const wavPath = path.join(VOICES_DIR, `${safeId}.wav`);
  const txtPath = path.join(VOICES_DIR, `${safeId}.txt`);
  const metaPath = path.join(VOICES_DIR, `${safeId}.json`);
  const createdAt = new Date().toISOString();

  // NOTE: Stored locally in tts-server/voices/ for now.
  // When Supabase Storage is configured for logged-in users, mirror this WAV to a private bucket here.
  fs.writeFileSync(wavPath, params.wavBuffer);
  fs.writeFileSync(txtPath, params.transcript.trim(), "utf8");
  fs.writeFileSync(
    metaPath,
    JSON.stringify(
      {
        voiceId: safeId,
        ownerId: params.ownerId,
        durationSec: Number(params.durationSec.toFixed(1)),
        createdAt,
        consentAccepted: true,
      },
      null,
      2,
    ),
    "utf8",
  );

  return {
    voiceId: safeId,
    ownerId: params.ownerId,
    durationSec: Number(params.durationSec.toFixed(1)),
    createdAt,
    consentAccepted: true,
    wavPath,
    txtPath,
    metaPath,
    transcript: params.transcript.trim(),
  };
}

export function getCustomVoice(
  rawVoiceId: string,
  requesterOwnerId?: string | null,
): CustomVoiceMetadata | null {
  const safeId = sanitizeVoiceId(rawVoiceId);
  if (!safeId) return null;

  const wavPath = path.join(VOICES_DIR, `${safeId}.wav`);
  const txtPath = path.join(VOICES_DIR, `${safeId}.txt`);
  const metaPath = path.join(VOICES_DIR, `${safeId}.json`);

  if (!fs.existsSync(wavPath) || !fs.existsSync(metaPath)) return null;

  try {
    const meta = JSON.parse(fs.readFileSync(metaPath, "utf8")) as {
      voiceId: string;
      ownerId: string | null;
      durationSec: number;
      createdAt: string;
      consentAccepted: true;
    };

    // Keep voice samples private to their owner.
    if (meta.ownerId && meta.ownerId !== (requesterOwnerId ?? null)) {
      return null;
    }

    const transcript = fs.existsSync(txtPath)
      ? fs.readFileSync(txtPath, "utf8").trim()
      : "";

    return {
      ...meta,
      wavPath,
      txtPath,
      metaPath,
      transcript,
    };
  } catch {
    return null;
  }
}

function readCacheIndex(): VoiceCacheIndex {
  try {
    if (!fs.existsSync(VOICE_CACHE_INDEX)) return {};
    const parsed = JSON.parse(fs.readFileSync(VOICE_CACHE_INDEX, "utf8"));
    return parsed && typeof parsed === "object" ? (parsed as VoiceCacheIndex) : {};
  } catch {
    return {};
  }
}

function writeCacheIndex(index: VoiceCacheIndex): void {
  fs.mkdirSync(CACHE_ROOT, { recursive: true });
  fs.writeFileSync(VOICE_CACHE_INDEX, JSON.stringify(index, null, 2), "utf8");
}

export function recordVoiceCacheFiles(
  rawVoiceId: string,
  lineHashes: string[],
  mergedHash?: string,
): void {
  const safeId = sanitizeVoiceId(rawVoiceId);
  if (!safeId) return;

  const index = readCacheIndex();
  const entry = index[safeId] ?? { lines: [], merged: [] };
  const lineSet = new Set(entry.lines);
  const mergedSet = new Set(entry.merged);

  for (const h of lineHashes) {
    if (h) lineSet.add(h);
  }
  if (mergedHash) mergedSet.add(mergedHash);

  index[safeId] = {
    lines: Array.from(lineSet),
    merged: Array.from(mergedSet),
  };
  writeCacheIndex(index);
}

export function deleteCustomVoiceAndCache(
  rawVoiceId: string,
  requesterOwnerId?: string | null,
): { deleted: boolean; removedCacheFiles: number } {
  const safeId = sanitizeVoiceId(rawVoiceId);
  if (!safeId) return { deleted: false, removedCacheFiles: 0 };

  const metaPath = path.join(VOICES_DIR, `${safeId}.json`);
  const wavPath = path.join(VOICES_DIR, `${safeId}.wav`);
  const txtPath = path.join(VOICES_DIR, `${safeId}.txt`);

  if (fs.existsSync(metaPath)) {
    try {
      const meta = JSON.parse(fs.readFileSync(metaPath, "utf8")) as {
        ownerId?: string | null;
      };
      if (meta.ownerId && meta.ownerId !== (requesterOwnerId ?? null)) {
        throw new Error("FORBIDDEN");
      }
    } catch (err) {
      if (err instanceof Error && err.message === "FORBIDDEN") throw err;
    }
  }

  let deleted = false;
  if (fs.existsSync(/*turbopackIgnore: true*/ wavPath)) {
    fs.unlinkSync(/*turbopackIgnore: true*/ wavPath);
    deleted = true;
  }
  if (fs.existsSync(/*turbopackIgnore: true*/ txtPath)) {
    fs.unlinkSync(/*turbopackIgnore: true*/ txtPath);
    deleted = true;
  }
  if (fs.existsSync(/*turbopackIgnore: true*/ metaPath)) {
    fs.unlinkSync(/*turbopackIgnore: true*/ metaPath);
    deleted = true;
  }

  let removedCacheFiles = 0;
  const index = readCacheIndex();
  const entry = index[safeId];
  if (entry) {
    for (const h of entry.lines ?? []) {
      const p = path.join(LINES_DIR, `${h}.mp3`);
      if (fs.existsSync(p)) {
        fs.unlinkSync(p);
        removedCacheFiles += 1;
      }
    }
    for (const h of entry.merged ?? []) {
      const p = path.join(MERGED_DIR, `${h}.mp3`);
      if (fs.existsSync(p)) {
        fs.unlinkSync(p);
        removedCacheFiles += 1;
      }
    }
    delete index[safeId];
    writeCacheIndex(index);
  }

  return { deleted, removedCacheFiles };
}
