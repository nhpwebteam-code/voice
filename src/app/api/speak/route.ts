import { execFile, spawn } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { NextResponse } from "next/server";
import {
  buildMasteringFfmpegChain,
  buildMasteringReport,
  parseLoudnormJson,
  resolveMasteringConfig,
} from "@/lib/audio-mastering";
import { ensureCachedBreathWav } from "@/lib/breath-synth";
import {
  getCustomVoice,
  recordVoiceCacheFiles,
  sanitizeVoiceId,
} from "@/lib/custom-voice";
import {
  MOOD_DELIVERY_PROFILE,
  MOOD_TO_KOKORO_VOICE,
  detectStoryMood,
  type StoryMood,
} from "@/lib/emotion-detector";
import { getEnv } from "@/lib/env";
import {
  computeKokoroEmotionSettings,
  pickKokoroWhisperVoice,
  shapeTextForKokoroSpeech,
  type ComputedKokoroSettings,
} from "@/lib/kokoro-emotions";
import { getSupabaseServerClient } from "@/lib/supabase/server";
import {
  clampEmotionToStyle,
  getNarrationStyle,
} from "@/lib/narration-styles";
import { applyPronunciations } from "@/lib/pronunciation";
import {
  FALLBACK_MAX_LINE_CHARS,
  splitOversizedNarrationLines,
} from "@/lib/story-segments";
import {
  AUDIO_FORMAT,
  EDGE_TTS_CONFIG,
  GROQ_ORPHEUS_CONFIG,
  LOCAL_TTS_CONFIG,
  TTS_PROVIDER,
  buildLocalInstruct,
  computeChatterboxCfgWeight,
  computeChatterboxExaggeration,
  computeLocalSpeed,
  computeProsody,
  createVoiceAssigner,
  inferGenderFromSpeaker,
  mapVoiceToLocal,
  resolveGroqDirection,
  resolveLocalEngine,
  resolveLocalModelId,
} from "@/lib/tts-config";
import {
  applyDynamicPitchContour,
  buildStudioFfmpegFilters,
} from "@/lib/voice-dsp";
import {
  buildCharacterFingerprint,
  directStoryPerformance,
} from "@/lib/voice-director";
import {
  EMOTION_PERFORMANCE_SPECS,
  computeCharacterStereoPan,
  computeSentencePerformance,
  type SentencePerformance,
  type VoiceDspOverrides,
} from "@/lib/voice-profiles";
import { getLowReliabilityTags } from "@/lib/voice-reliability";
import {
  BREATH_EVENT_TYPES,
  EMOTIONS,
  type BreathEvent,
  type BreathEventType,
  type CharacterEntry,
  type CharacterFingerprint,
  type CustomVoiceScope,
  type Emotion,
  type LocalTtsEngine,
  type LocalTtsQuality,
  type MasteringPreset,
  type NarrationLine,
  type Pace,
  type SpeakerGender,
  type SpeakResponse,
  type SpokenLine,
} from "@/types/narration";

const execFileAsync = promisify(execFile);

const CACHE_ROOT = path.join(process.cwd(), ".cache", "tts");
const LINES_DIR = path.join(CACHE_ROOT, "lines");
const MERGED_DIR = path.join(CACHE_ROOT, "merged");
const PYTHON_SCRIPT = path.join(process.cwd(), "scripts", "edge_tts_speak.py");
const VENV_PYTHON = path.join(process.cwd(), ".venv-tts", "bin", "python");

const VALID_EMOTIONS = new Set<Emotion>(EMOTIONS);
const VALID_BREATH_TYPES = new Set<BreathEventType>(BREATH_EVENT_TYPES);
const VALID_PACES = new Set<Pace>(["slow", "normal", "fast"]);

const VALID_PERFORMANCE_PRESETS = new Set<string>(
  Object.keys(EMOTION_PERFORMANCE_SPECS),
);
const VALID_MASTER_PRESETS = new Set<MasteringPreset>([
  "audiobook",
  "cinema",
  "intimate",
  "broadcast",
  "raw",
]);

function parseVoiceControls(raw: unknown): VoiceDspOverrides | null {
  if (typeof raw !== "object" || raw === null) return null;
  const r = raw as Record<string, unknown>;
  const num = (key: string, min: number, max: number): number | undefined => {
    const v = r[key];
    if (typeof v !== "number" || !Number.isFinite(v)) return undefined;
    return Math.min(max, Math.max(min, v));
  };
  const presetRaw = typeof r.preset === "string" ? r.preset.trim().toLowerCase() : "";
  const preset = VALID_PERFORMANCE_PRESETS.has(presetRaw)
    ? (presetRaw as Emotion | "confident")
    : undefined;
  const masterRaw =
    typeof r.masterPreset === "string" ? r.masterPreset.trim().toLowerCase() : "";
  const masterPreset = VALID_MASTER_PRESETS.has(masterRaw as MasteringPreset)
    ? (masterRaw as MasteringPreset)
    : undefined;
  const rawBypass = r.rawBypass === true;
  const trimSilence =
    typeof r.trimSilence === "boolean" ? r.trimSilence : undefined;
  const out: VoiceDspOverrides = {
    ...(num("pitchSemitones", -6, 6) !== undefined
      ? { pitchSemitones: num("pitchSemitones", -6, 6) }
      : {}),
    ...(num("rate", 0.65, 1.45) !== undefined
      ? { rate: num("rate", 0.65, 1.45) }
      : {}),
    ...(num("breathiness", 0, 1) !== undefined
      ? { breathiness: num("breathiness", 0, 1) }
      : {}),
    ...(num("warmthDb", -6, 6) !== undefined
      ? { warmthDb: num("warmthDb", -6, 6) }
      : {}),
    ...(num("bassDb", -6, 6) !== undefined ? { bassDb: num("bassDb", -6, 6) } : {}),
    ...(num("trebleDb", -6, 6) !== undefined
      ? { trebleDb: num("trebleDb", -6, 6) }
      : {}),
    ...(num("reverbMix", 0, 0.4) !== undefined
      ? { reverbMix: num("reverbMix", 0, 0.4) }
      : {}),
    ...(num("stereoPan", -0.6, 0.6) !== undefined
      ? { stereoPan: num("stereoPan", -0.6, 0.6) }
      : {}),
    ...(num("formantShiftPct", -12, 12) !== undefined
      ? { formantShiftPct: num("formantShiftPct", -12, 12) }
      : {}),
    ...(num("vocalTension", 0, 1) !== undefined
      ? { vocalTension: num("vocalTension", 0, 1) }
      : {}),
    ...(num("resonanceGainDb", -4, 6) !== undefined
      ? { resonanceGainDb: num("resonanceGainDb", -4, 6) }
      : {}),
    ...(masterPreset ? { masterPreset } : {}),
    ...(trimSilence !== undefined ? { trimSilence } : {}),
    ...(preset ? { preset } : {}),
    ...(rawBypass ? { rawBypass: true } : {}),
  };
  return Object.keys(out).length > 0 ? out : null;
}

function sanitizeBreathEvents(raw: unknown): BreathEvent[] {
  if (!Array.isArray(raw)) return [];
  const valid: BreathEvent[] = [];
  for (const item of raw) {
    if (typeof item !== "object" || item === null) continue;
    const rec = item as Record<string, unknown>;
    if (
      typeof rec.type === "string" &&
      VALID_BREATH_TYPES.has(rec.type as BreathEventType) &&
      typeof rec.intensity === "number" &&
      Number.isFinite(rec.intensity) &&
      typeof rec.duration_ms === "number" &&
      Number.isFinite(rec.duration_ms) &&
      (rec.position === "before" || rec.position === "after")
    ) {
      valid.push({
        type: rec.type as BreathEventType,
        intensity: Math.max(0.25, Math.min(1, rec.intensity)),
        duration_ms: Math.max(140, Math.min(1200, Math.round(rec.duration_ms))),
        position: rec.position,
        reason: typeof rec.reason === "string" ? rec.reason : "",
        confidence:
          typeof rec.confidence === "number" && Number.isFinite(rec.confidence)
            ? Math.max(0, Math.min(1, rec.confidence))
            : 0.7,
      });
    }
  }
  return valid;
}

function ensureCacheDirs(): void {
  fs.mkdirSync(LINES_DIR, { recursive: true });
  fs.mkdirSync(MERGED_DIR, { recursive: true });
}

function getPythonBinary(): string {
  return fs.existsSync(VENV_PYTHON) ? VENV_PYTHON : "python3";
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function isValidLine(item: unknown): item is NarrationLine {
  if (typeof item !== "object" || item === null) return false;
  const record = item as Record<string, unknown>;
  return (
    typeof record.id === "number" &&
    Number.isInteger(record.id) &&
    typeof record.speaker === "string" &&
    record.speaker.trim().length > 0 &&
    typeof record.text === "string" &&
    record.text.trim().length > 0 &&
    typeof record.emotion === "string" &&
    VALID_EMOTIONS.has(record.emotion as Emotion) &&
    typeof record.intensity === "number" &&
    Number.isFinite(record.intensity) &&
    typeof record.pace === "string" &&
    VALID_PACES.has(record.pace as Pace) &&
    typeof record.pause_after_ms === "number" &&
    Number.isFinite(record.pause_after_ms) &&
    record.pause_after_ms >= 0
  );
}

function stripOuterQuotesForSpeech(text: string): string {
  const trimmed = text.trim();
  if (
    trimmed.length >= 2 &&
    ((trimmed.startsWith('"') && trimmed.endsWith('"')) ||
      (trimmed.startsWith("“") && trimmed.endsWith("”")))
  ) {
    return trimmed.slice(1, -1).trim();
  }
  return trimmed;
}

/**
 * Removes emojis, pictographs, variation selectors, ZWJ sequences, and
 * non-speech symbols before TTS. Keeps letters, numbers, spaces, and natural
 * spoken punctuation. Returns "" when nothing speakable remains.
 */
function sanitizeTextForTts(text: string): string {
  const unquoted = stripOuterQuotesForSpeech(text);
  const stripped = unquoted
    // Strip emoji/pictograph sequences & invisible formatting joiners.
    .replace(/[\p{Extended_Pictographic}\p{Emoji_Presentation}\p{Emoji_Modifier}\p{Regional_Indicator}]/gu, "")
    .replace(/[\uFE0E\uFE0F\u200D\u20E3]/g, "")
    // Strip remaining Unicode symbols (arrows, stars, math/currency decorations, misc symbols).
    .replace(/[\p{So}\p{Sk}\p{Sm}]/gu, " ")
    // Strip stray markdown/code decoration characters that shouldn't be spoken aloud.
    .replace(/[*_~`^|\\<>#]+/g, " ")
    // Collapse repeated decorative punctuation runs like "---" or "•••".
    .replace(/[-–—]{3,}/g, " ")
    .replace(/\s+/g, " ")
    .trim();

  // If no spoken letters or digits remain, skip synthesis and keep only the pause.
  if (!/[\p{L}\p{N}]/u.test(stripped)) {
    return "";
  }

  return stripped;
}

function parseCharacterGenders(body: unknown): Record<string, SpeakerGender> {
  const map: Record<string, SpeakerGender> = {};
  if (typeof body !== "object" || body === null || !("characters" in body)) {
    return map;
  }
  const raw = (body as { characters: unknown }).characters;
  if (!Array.isArray(raw)) return map;

  for (const entry of raw as Partial<CharacterEntry>[]) {
    if (
      entry &&
      typeof entry.name === "string" &&
      entry.name.trim() &&
      (entry.gender === "female" || entry.gender === "male" || entry.gender === "unknown")
    ) {
      map[entry.name.trim().toLowerCase()] = entry.gender;
    }
  }
  return map;
}

function hashKey(payload: unknown): string {
  return crypto
    .createHash("sha256")
    .update(JSON.stringify(payload))
    .digest("hex")
    .slice(0, 24);
}

function splitAtMaxBudget(text: string, budget: number): string[] {
  const clean = text.replace(/\s+/g, " ").trim();
  if (clean.length <= budget) return [clean];

  // 1) Split into sentences first, then split oversized sentences at commas/clauses.
  const sentenceUnits = clean.match(/[^.!?]+(?:[.!?]+["'”’)\]]*|$)/g) ?? [clean];
  const fineUnits: string[] = [];

  for (const unit of sentenceUnits) {
    const trimmedUnit = unit.trim();
    if (!trimmedUnit) continue;
    if (trimmedUnit.length <= budget) {
      fineUnits.push(trimmedUnit);
      continue;
    }

    const clauseUnits = trimmedUnit.split(/(?<=[,;:\u2014])\s+/);
    for (const clause of clauseUnits) {
      const trimmedClause = clause.trim();
      if (!trimmedClause) continue;
      if (trimmedClause.length <= budget) {
        fineUnits.push(trimmedClause);
        continue;
      }

      // Fall back to word boundaries if a single clause exceeds budget.
      const words = trimmedClause.split(/\s+/);
      let wordChunk = "";
      for (const word of words) {
        if (word.length > budget) {
          if (wordChunk) {
            fineUnits.push(wordChunk);
            wordChunk = "";
          }
          for (let i = 0; i < word.length; i += budget) {
            fineUnits.push(word.slice(i, i + budget));
          }
          continue;
        }
        if (!wordChunk) {
          wordChunk = word;
        } else if (wordChunk.length + 1 + word.length <= budget) {
          wordChunk = `${wordChunk} ${word}`;
        } else {
          fineUnits.push(wordChunk);
          wordChunk = word;
        }
      }
      if (wordChunk) fineUnits.push(wordChunk);
    }
  }

  // 2) Pack adjacent units up to budget.
  const packed: string[] = [];
  let current = "";
  for (const unit of fineUnits) {
    if (!current) {
      current = unit;
    } else if (current.length + 1 + unit.length <= budget) {
      current = `${current} ${unit}`;
    } else {
      packed.push(current);
      current = unit;
    }
  }
  if (current) packed.push(current);

  return packed;
}

function splitForGroqMaxChars(
  text: string,
  direction: string | null,
  maxChars: number = GROQ_ORPHEUS_CONFIG.maxInputChars,
): string[] {
  const prefix = direction ? `${direction} ` : "";
  const budget = Math.max(20, maxChars - prefix.length);
  return splitAtMaxBudget(text, budget).map((part) => `${prefix}${part}`);
}

function runEdgeTts(payload: {
  text: string;
  voice: string;
  rate: string;
  pitch: string;
  volume: string;
  output: string;
}): Promise<void> {
  return new Promise((resolve, reject) => {
    const pythonBin = getPythonBinary();
    console.log(
      `[tts:request] provider=edge model=edge-tts voice=${payload.voice} textLength=${payload.text.length}`,
    );
    const child = spawn(pythonBin, [PYTHON_SCRIPT], {
      stdio: ["pipe", "pipe", "pipe"],
    });

    let stderr = "";
    child.stderr.on("data", (chunk: Buffer) => {
      stderr += chunk.toString();
    });

    child.on("error", (err) => {
      console.error(
        `[tts:error] provider=edge model=edge-tts voice=${payload.voice} textLength=${payload.text.length} error=${err.message}`,
      );
      reject(new Error(`Failed to launch edge-tts (${pythonBin}): ${err.message}`));
    });

    child.on("close", (code) => {
      if (code === 0) {
        resolve();
      } else {
        const msg =
          stderr.trim() || `edge-tts exited with status ${code ?? "unknown"}.`;
        console.error(
          `[tts:error] provider=edge model=edge-tts voice=${payload.voice} textLength=${payload.text.length} code=${code ?? "unknown"} body=${msg}`,
        );
        reject(new Error(msg));
      }
    });

    child.stdin.write(JSON.stringify(payload));
    child.stdin.end();
  });
}

class TtsRateLimitError extends Error {
  readonly status = 429;
  readonly debugError: string;

  constructor(message: string, debugError?: string) {
    super(message);
    this.debugError = debugError ?? message;
  }
}

class TtsSynthesisError extends Error {
  readonly status: number;
  readonly debugError: string;

  constructor(message: string, status: number, debugError: string) {
    super(message);
    this.status = status;
    this.debugError = debugError;
  }
}

interface RateGate {
  blockedUntilMs: number;
  lastRequestAtMs: number;
}

async function waitForRateGate(gate: RateGate, minGapMs: number): Promise<void> {
  while (true) {
    const now = Date.now();
    const waitForBlock = gate.blockedUntilMs - now;
    if (waitForBlock > 0) {
      await sleep(waitForBlock);
      continue;
    }
    const waitForGap = gate.lastRequestAtMs + minGapMs - now;
    if (waitForGap > 0) {
      await sleep(waitForGap);
      continue;
    }
    gate.lastRequestAtMs = Date.now();
    return;
  }
}

async function runWithConcurrency<T>(
  items: T[],
  limit: number,
  worker: (item: T, index: number) => Promise<void>,
): Promise<void> {
  if (items.length === 0) return;
  let nextIndex = 0;
  let firstError: unknown = null;

  const runners = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (firstError === null) {
      const idx = nextIndex++;
      if (idx >= items.length) break;
      try {
        await worker(items[idx], idx);
      } catch (err) {
        if (firstError === null) firstError = err;
        break;
      }
    }
  });

  await Promise.all(runners);
  if (firstError !== null) {
    throw firstError;
  }
}

async function fetchGroqSpeechWithRetry(
  apiKey: string,
  voice: string,
  input: string,
  gate: RateGate,
): Promise<Buffer> {
  let attempt = 0;

  while (true) {
    await waitForRateGate(gate, GROQ_ORPHEUS_CONFIG.requestDelayMs);

    console.log(
      `[tts:request] provider=groq-orpheus model=${GROQ_ORPHEUS_CONFIG.model} voice=${voice} textLength=${input.length} attempt=${attempt + 1}`,
    );

    let response: Response;
    try {
      response = await fetch(GROQ_ORPHEUS_CONFIG.endpoint, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${apiKey}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          model: GROQ_ORPHEUS_CONFIG.model,
          voice,
          input,
          response_format: GROQ_ORPHEUS_CONFIG.responseFormat,
        }),
        signal: AbortSignal.timeout(25_000),
      });
    } catch (netErr) {
      const detail =
        netErr instanceof Error
          ? `${netErr.message}${netErr.cause ? ` (${String(netErr.cause)})` : ""}`
          : String(netErr);
      console.error(
        `[tts:error] provider=groq-orpheus model=${GROQ_ORPHEUS_CONFIG.model} voice=${voice} textLength=${input.length} network_error=${detail}`,
      );
      if (attempt < 1) {
        attempt += 1;
        await sleep(1000);
        continue;
      }
      throw new TtsSynthesisError(
        "Could not reach voice service.",
        502,
        `Network error: ${detail}`,
      );
    }

    if (response.ok) {
      const arrayBuffer = await response.arrayBuffer();
      const buf = Buffer.from(arrayBuffer);
      if (buf.length < 100) {
        const contentType = response.headers.get("content-type") ?? "";
        const debugError = `HTTP 200 but invalid/empty audio (${buf.length} bytes, content-type: ${contentType})`;
        console.error(
          `[tts:error] provider=groq-orpheus model=${GROQ_ORPHEUS_CONFIG.model} voice=${voice} textLength=${input.length} ${debugError}`,
        );
        throw new TtsSynthesisError(
          "Voice service returned empty audio.",
          502,
          debugError,
        );
      }
      return buf;
    }

    const errText = await response.text().catch(() => "");
    console.error(
      `[tts:error] provider=groq-orpheus model=${GROQ_ORPHEUS_CONFIG.model} voice=${voice} textLength=${input.length} status=${response.status} body=${errText || response.statusText}`,
    );

    if (response.status === 429) {
      const retryAfterHeader = response.headers.get("retry-after");
      const retryAfterSec = retryAfterHeader ? Number(retryAfterHeader) : NaN;
      const isDailyQuota =
        /\bTPD\b|tokens per day|requests per day|\bRPD\b/i.test(errText);
      const rawBackoffMs =
        Number.isFinite(retryAfterSec) && retryAfterSec > 0
          ? Math.ceil(retryAfterSec * 1000)
          : GROQ_ORPHEUS_CONFIG.baseRetryDelayMs * Math.pow(2, attempt) +
            Math.floor(Math.random() * 350);

      // Fail fast on daily quotas or long Retry-After waits instead of hanging the request.
      if (
        isDailyQuota ||
        rawBackoffMs > GROQ_ORPHEUS_CONFIG.maxSingleRetryWaitMs ||
        attempt >= GROQ_ORPHEUS_CONFIG.maxRetries
      ) {
        let friendlyMessage =
          "Groq TTS rate limit (429). Please try again shortly.";
        if (isDailyQuota) {
          friendlyMessage =
            "Groq daily voice quota reached (429). Wait for reset or upgrade tier.";
        }
        throw new TtsRateLimitError(
          friendlyMessage,
          `HTTP 429: ${errText || response.statusText}`,
        );
      }

      // Pause sibling workers too so the pool respects Groq's rate limit.
      gate.blockedUntilMs = Math.max(gate.blockedUntilMs, Date.now() + rawBackoffMs);
      attempt += 1;
      await sleep(rawBackoffMs);
      continue;
    }

    let message = `Groq TTS failed with status ${response.status}.`;
    try {
      const parsed = JSON.parse(errText) as { error?: { message?: string } };
      if (parsed?.error?.message) {
        message = parsed.error.message;
      }
    } catch {
      if (errText.trim()) message = errText.trim();
    }
    throw new TtsSynthesisError(
      message,
      response.status >= 400 && response.status < 600 ? response.status : 502,
      `HTTP ${response.status}: ${errText || response.statusText}`,
    );
  }
}

async function synthesizeGroqLineToMp3(
  apiKey: string,
  voice: string,
  parts: string[],
  outputMp3Path: string,
  gate: RateGate,
  speed: number = 1,
): Promise<void> {
  const partTempDir = fs.mkdtempSync(path.join(os.tmpdir(), "narria-groq-"));
  const tmpMp3Path = `${outputMp3Path}.${crypto.randomUUID()}.tmp.mp3`;

  const needsTempo = Math.abs(speed - 1) >= 0.03;
  const safeTempo = Math.min(2.0, Math.max(0.5, speed));
  const tempoArgs = needsTempo ? ["-filter:a", `atempo=${safeTempo.toFixed(2)}`] : [];

  try {
    const pcmWavPaths: string[] = [];

    for (let idx = 0; idx < parts.length; idx++) {
      const wavBuffer = await fetchGroqSpeechWithRetry(
        apiKey,
        voice,
        parts[idx],
        gate,
      );
      const rawWavPath = path.join(partTempDir, `raw_${idx}.wav`);
      const normWavPath = path.join(partTempDir, `norm_${idx}.wav`);
      fs.writeFileSync(rawWavPath, wavBuffer);

      await execFileAsync("ffmpeg", [
        "-y",
        "-i",
        rawWavPath,
        ...tempoArgs,
        "-ar",
        String(AUDIO_FORMAT.sampleRate),
        "-ac",
        String(AUDIO_FORMAT.channels),
        "-c:a",
        "pcm_s16le",
        normWavPath,
      ]);
      pcmWavPaths.push(normWavPath);
    }

    if (pcmWavPaths.length === 1) {
      await execFileAsync("ffmpeg", [
        "-y",
        "-i",
        pcmWavPaths[0],
        "-ar",
        String(AUDIO_FORMAT.sampleRate),
        "-ac",
        String(AUDIO_FORMAT.channels),
        "-c:a",
        "libmp3lame",
        "-b:a",
        AUDIO_FORMAT.mp3Bitrate,
        tmpMp3Path,
      ]);
    } else {
      const concatListPath = path.join(partTempDir, "parts.txt");
      fs.writeFileSync(
        concatListPath,
        pcmWavPaths.map((p) => `file '${escapeConcatPath(p)}'`).join("\n"),
        "utf8",
      );
      await execFileAsync("ffmpeg", [
        "-y",
        "-f",
        "concat",
        "-safe",
        "0",
        "-i",
        concatListPath,
        "-ar",
        String(AUDIO_FORMAT.sampleRate),
        "-ac",
        String(AUDIO_FORMAT.channels),
        "-c:a",
        "libmp3lame",
        "-b:a",
        AUDIO_FORMAT.mp3Bitrate,
        tmpMp3Path,
      ]);
    }

    fs.renameSync(tmpMp3Path, outputMp3Path);
  } catch (err) {
    if (fs.existsSync(tmpMp3Path)) {
      fs.unlinkSync(tmpMp3Path);
    }
    throw err;
  } finally {
    fs.rmSync(partTempDir, { recursive: true, force: true });
  }
}

async function synthesizeLocalLineToMp3(opts: {
  text: string;
  voice: string;
  instruct: string;
  speed: number;
  quality: LocalTtsQuality;
  engine: LocalTtsEngine;
  exaggeration?: number;
  cfgWeight?: number;
  refAudio?: string;
  refText?: string;
  kokoroEffects?: ComputedKokoroSettings | null;
  performance?: SentencePerformance | null;
  useStereo?: boolean;
  outputMp3Path: string;
}): Promise<{ emotionNote: string | null }> {
  const model = resolveLocalModelId(opts.engine);

  console.log(
    `[tts:request] provider=local engine=${opts.engine} model=${model} quality=${opts.quality} voice=${opts.voice} cloned=${Boolean(opts.refAudio)} speed=${opts.speed} exaggeration=${opts.exaggeration ?? "n/a"} textLength=${opts.text.length} instruct=${JSON.stringify(opts.instruct)}`,
  );

  let response: Response;
  try {
    response = await fetch(LOCAL_TTS_CONFIG.speakEndpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        text: opts.text,
        voice: opts.voice,
        instruct: opts.instruct,
        speed: opts.speed,
        mode: opts.quality,
        engine: opts.engine,
        ...(opts.refAudio
          ? {
              ref_audio: opts.refAudio,
              ...(opts.refText ? { ref_text: opts.refText } : {}),
            }
          : {}),
        ...(opts.engine === "chatterbox"
          ? {
              exaggeration: opts.exaggeration,
              cfg_weight: opts.cfgWeight,
            }
          : {}),
      }),
      signal: AbortSignal.timeout(LOCAL_TTS_CONFIG.requestTimeoutMs),
    });
  } catch (err) {
    const detail =
      err instanceof Error
        ? `${err.message}${err.cause ? ` (${String(err.cause)})` : ""}`
        : String(err);
    console.error(
      `[tts:error] provider=local model=${model} voice=${opts.voice} textLength=${opts.text.length} unreachable=${detail}`,
    );
    throw new TtsSynthesisError(
      "Local voice server is not running. Start it with: npm run dev:all",
      503,
      `Could not reach ${LOCAL_TTS_CONFIG.speakEndpoint}: ${detail}`,
    );
  }

  if (!response.ok) {
    const errBody = await response.text().catch(() => "");
    console.error(
      `[tts:error] provider=local model=${model} voice=${opts.voice} textLength=${opts.text.length} status=${response.status} body=${errBody || response.statusText}`,
    );
    let friendly = `Local voice generation failed (${response.status}).`;
    if (response.status === 503) {
      friendly =
        "The local voice model isn't loaded yet. Run ./setup-tts.sh and restart the server.";
    }
    throw new TtsSynthesisError(
      friendly,
      response.status,
      `HTTP ${response.status}: ${errBody || response.statusText}`,
    );
  }

  const wavBuf = Buffer.from(await response.arrayBuffer());
  if (wavBuf.length < 100) {
    const contentType = response.headers.get("content-type") ?? "";
    const debugError = `HTTP 200 but invalid/empty wav (${wavBuf.length} bytes, content-type: ${contentType})`;
    console.error(
      `[tts:error] provider=local model=${model} voice=${opts.voice} textLength=${opts.text.length} ${debugError}`,
    );
    throw new TtsSynthesisError(
      "Local voice server returned empty audio.",
      502,
      debugError,
    );
  }

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "narria-local-"));
  const rawWavPath = path.join(tmpDir, "line.wav");
  const contouredWavPath = path.join(tmpDir, "line_contour.wav");
  const tmpMp3Path = `${opts.outputMp3Path}.${crypto.randomUUID()}.tmp.mp3`;
  const targetChannels = opts.useStereo ? 2 : AUDIO_FORMAT.channels;
  const targetBitrate = opts.useStereo ? "96k" : AUDIO_FORMAT.mp3Bitrate;

  try {
    fs.writeFileSync(rawWavPath, wavBuf);

    // Apply studio Voice Control & Pitch Expression DSP ONLY for Kokoro
    // (Qwen3-TTS & Chatterbox stay untouched).
    const isKokoro = opts.engine === "kokoro";
    const perf = isKokoro ? (opts.performance ?? null) : null;
    const fx = isKokoro ? opts.kokoroEffects : null;

    let inputWavPath = rawWavPath;
    let filters: string[] = [];
    let panFilter: string | null = null;
    let breathNoiseAmp = 0;

    if (perf) {
      const pitchApplied = await applyDynamicPitchContour(
        rawWavPath,
        contouredWavPath,
        perf,
      );
      if (pitchApplied) {
        inputWavPath = contouredWavPath;
      }
      const built = buildStudioFfmpegFilters(perf, {
        sampleRate: AUDIO_FORMAT.sampleRate,
        pitchAlreadyApplied: pitchApplied,
        useStereo: Boolean(opts.useStereo),
      });
      filters = built.filters;
      panFilter = built.panFilter;
      breathNoiseAmp = built.breathNoiseAmp;
    } else if (fx) {
      if (Math.abs(fx.pitchSemitones) >= 0.05) {
        const pitchFactor = Math.pow(2, fx.pitchSemitones / 12);
        const invTempo = Math.min(2.0, Math.max(0.5, 1 / pitchFactor));
        const shiftedRate = Math.round(AUDIO_FORMAT.sampleRate * pitchFactor);
        filters.push(
          `asetrate=${shiftedRate}`,
          `aresample=${AUDIO_FORMAT.sampleRate}`,
          `atempo=${invTempo.toFixed(4)}`,
        );
      }
      if (fx.highpassHz > 0) {
        filters.push(`highpass=f=${fx.highpassHz}`);
      }
      if (fx.lowpassHz > 0 && fx.lowpassHz < 9500) {
        filters.push(`lowpass=f=${fx.lowpassHz}`);
      }
      if (Math.abs(fx.bassBoostDb) >= 0.2) {
        filters.push(`bass=g=${fx.bassBoostDb.toFixed(2)}:f=180`);
      }
      if (Math.abs(fx.presenceBoostDb) >= 0.2) {
        filters.push(
          `equalizer=f=2400:width_type=o:width=1.5:g=${fx.presenceBoostDb.toFixed(2)}`,
        );
      }
      if (Math.abs(fx.trebleBoostDb) >= 0.2) {
        filters.push(`treble=g=${fx.trebleBoostDb.toFixed(2)}:f=4000`);
      }
      if (fx.tremoloHz > 0 && fx.tremoloDepth > 0.02) {
        filters.push(`tremolo=f=${fx.tremoloHz}:d=${fx.tremoloDepth.toFixed(3)}`);
      }
      if (Math.abs(fx.volumeDb) >= 0.1) {
        filters.push(`volume=${fx.volumeDb.toFixed(2)}dB`);
      }
      // Prevent clipping on boosted angry/excited lines while staying transparent otherwise.
      if (fx.volumeDb > 0.4 || fx.presenceBoostDb > 1 || fx.trebleBoostDb > 1 || fx.bassBoostDb > 1) {
        filters.push("alimiter=limit=0.94");
      }
      // Soft click-free micro fade-in.
      filters.push("afade=t=in:st=0:d=0.012");
      breathNoiseAmp = fx.breathyNoiseAmp;
    }

    if (breathNoiseAmp > 0) {
      // Layer subtle band-passed pink noise beneath whisper/airy lines, matched to speech length,
      // and apply stereo panning AFTER mixing so the breath sits with the character.
      const voiceChain =
        filters.length > 0 ? `[0:a]${filters.join(",")}[v]` : `[0:a]anull[v]`;
      const noiseChain = `[1:a]bandpass=f=2200:w=1800,volume=0.8[n]`;
      const postMix = panFilter ? `,${panFilter}` : "";
      const filterComplex = `${voiceChain};${noiseChain};[v][n]amix=inputs=2:duration=first:normalize=0${postMix}[out]`;

      await execFileAsync("ffmpeg", [
        "-y",
        "-i",
        inputWavPath,
        "-f",
        "lavfi",
        "-i",
        `anoisesrc=c=pink:r=${AUDIO_FORMAT.sampleRate}:a=${breathNoiseAmp.toFixed(4)}`,
        "-filter_complex",
        filterComplex,
        "-map",
        "[out]",
        "-ar",
        String(AUDIO_FORMAT.sampleRate),
        "-ac",
        String(targetChannels),
        "-c:a",
        "libmp3lame",
        "-b:a",
        targetBitrate,
        tmpMp3Path,
      ]);
    } else {
      const allFilters = panFilter ? [...filters, panFilter] : filters;
      const afArgs = allFilters.length > 0 ? ["-af", allFilters.join(",")] : [];
      await execFileAsync("ffmpeg", [
        "-y",
        "-i",
        inputWavPath,
        ...afArgs,
        "-ar",
        String(AUDIO_FORMAT.sampleRate),
        "-ac",
        String(targetChannels),
        "-c:a",
        "libmp3lame",
        "-b:a",
        targetBitrate,
        tmpMp3Path,
      ]);
    }

    fs.renameSync(tmpMp3Path, opts.outputMp3Path);
    return {
      emotionNote: response.headers.get("x-voice-clone-emotion-note") ?? null,
    };
  } catch (err) {
    if (fs.existsSync(tmpMp3Path)) fs.unlinkSync(tmpMp3Path);
    throw err;
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

async function measureDurationMs(audioPath: string): Promise<number> {
  const { stdout } = await execFileAsync("ffprobe", [
    "-v",
    "error",
    "-show_entries",
    "format=duration",
    "-of",
    "default=noprint_wrappers=1:nokey=1",
    audioPath,
  ]);
  const seconds = Number(stdout.trim());
  if (!Number.isFinite(seconds) || seconds < 0) {
    throw new Error(`Could not determine audio duration for ${path.basename(audioPath)}.`);
  }
  return Math.round(seconds * 1000);
}

function escapeConcatPath(filePath: string): string {
  return filePath.replace(/'/g, "'\\''");
}

export async function POST(request: Request) {
  const startedAt = Date.now();
  const isDev = process.env.NODE_ENV === "development";

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json(
      { error: "Invalid JSON request body." },
      { status: 400 },
    );
  }

  // Accept either a raw JSON array or { lines: [...] }.
  const rawLines = Array.isArray(body)
    ? body
    : typeof body === "object" && body !== null && "lines" in body
      ? (body as { lines: unknown }).lines
      : null;

  if (!Array.isArray(rawLines) || rawLines.length === 0 || !rawLines.every(isValidLine)) {
    return NextResponse.json(
      { error: "Expected a non-empty array of analyzed narration lines." },
      { status: 400 },
    );
  }

  // Split any line longer than 180 chars before it reaches TTS.
  const normalizedLines = splitOversizedNarrationLines(
    rawLines,
    FALLBACK_MAX_LINE_CHARS,
  );

  const provider = TTS_PROVIDER;
  const { groqApiKey } = getEnv();
  if (provider === "groq-orpheus" && !groqApiKey) {
    return NextResponse.json(
      { error: "Missing GROQ_API_KEY in .env.local." },
      { status: 500 },
    );
  }

  ensureCacheDirs();

  const bodyObj =
    typeof body === "object" && body !== null && !Array.isArray(body)
      ? (body as Record<string, unknown>)
      : {};
  const style = getNarrationStyle(
    typeof bodyObj.styleId === "string" ? bodyObj.styleId : null,
  );
  const VALID_MOODS = new Set<StoryMood>(["dark", "soft", "sad", "action", "comedy", "neutral"]);
  const rawMood = typeof bodyObj.storyMood === "string" ? bodyObj.storyMood : "";
  const resolvedMood: StoryMood = VALID_MOODS.has(rawMood as StoryMood)
    ? (rawMood as StoryMood)
    : detectStoryMood(
        normalizedLines.map((l) => l.text).join(" "),
        normalizedLines,
      );
  const moodDelivery = MOOD_DELIVERY_PROFILE[resolvedMood];
  const narratorVoiceOverride =
    typeof bodyObj.narratorVoice === "string" && bodyObj.narratorVoice.trim()
      ? bodyObj.narratorVoice.trim()
      : style?.narratorVoice ?? null;
  const characterLocks: Record<string, string> = {};
  if (
    typeof bodyObj.characterLocks === "object" &&
    bodyObj.characterLocks !== null
  ) {
    for (const [k, v] of Object.entries(
      bodyObj.characterLocks as Record<string, unknown>,
    )) {
      if (typeof v === "string" && v.trim()) {
        characterLocks[k.trim().toLowerCase()] = v.trim();
      }
    }
  }
  const voiceOverrides: Record<string, string> = { ...characterLocks };
  if (
    typeof bodyObj.voiceOverrides === "object" &&
    bodyObj.voiceOverrides !== null
  ) {
    for (const [k, v] of Object.entries(
      bodyObj.voiceOverrides as Record<string, unknown>,
    )) {
      if (typeof v === "string" && v.trim()) {
        voiceOverrides[k.trim().toLowerCase()] = v.trim();
      }
    }
  }
  const pronunciations: Record<string, string> = {};
  if (
    typeof bodyObj.pronunciations === "object" &&
    bodyObj.pronunciations !== null
  ) {
    for (const [k, v] of Object.entries(
      bodyObj.pronunciations as Record<string, unknown>,
    )) {
      if (typeof v === "string" && k.trim() && v.trim()) {
        pronunciations[k.trim()] = v.trim();
      }
    }
  }
  const bypassCache = bodyObj.bypassCache === true;
  const takeSeed =
    typeof bodyObj.takeSeed === "string" || typeof bodyObj.takeSeed === "number"
      ? String(bodyObj.takeSeed)
      : "";
  const speed = style?.defaultSpeed ?? moodDelivery.defaultSpeed;
  const effectiveStylePauseMult = style?.pauseMultiplier ?? moodDelivery.pauseMultiplier;
  const localQuality: LocalTtsQuality =
    bodyObj.quality === "fast" || bodyObj.quality === "expressive"
      ? bodyObj.quality
      : LOCAL_TTS_CONFIG.defaultQuality;

  // Optional user-recorded voice cloning ("Your voice").
  const requestedCustomVoiceId = sanitizeVoiceId(bodyObj.customVoiceId);
  const customVoiceScope: CustomVoiceScope =
    bodyObj.customVoiceScope === "all" ? "all" : "narrator";
  let requesterUserId: string | null = null;
  if (requestedCustomVoiceId) {
    try {
      const supabase = await getSupabaseServerClient();
      if (supabase) {
        const {
          data: { user },
        } = await supabase.auth.getUser();
        requesterUserId = user?.id ?? null;
      }
    } catch {
      requesterUserId = null;
    }
  }
  const customVoiceMeta =
    requestedCustomVoiceId && provider === "local"
      ? getCustomVoice(requestedCustomVoiceId, requesterUserId)
      : null;
  const presetFallbackNotice =
    requestedCustomVoiceId && provider === "local" && !customVoiceMeta
      ? "Your saved voice couldn't be found, so we used the default narrator voice."
      : null;

  const characterGenders = parseCharacterGenders(body);
  const assignVoice = createVoiceAssigner(
    provider,
    normalizedLines.map((line) => line.speaker),
    characterGenders,
    localQuality,
  );

  // Automatic reliability filter: hide emotion tags below 60% good unless testing in Lab.
  const lowReliabilityTags = bypassCache ? new Set<Emotion>() : getLowReliabilityTags();

  const omitTrailingSilence = bodyObj.omitTrailingSilence === true;
  const voiceControls = parseVoiceControls(bodyObj.voiceControls);
  const masteringCfg = resolveMasteringConfig(
    voiceControls?.rawBypass ? "raw" : voiceControls?.masterPreset,
  );
  const masterFilters = buildMasteringFfmpegChain(masteringCfg);

  // Enrich lines with Voice Director metadata (micro-emotions, dialogue acts, cinematic pauses,
  // scene atmosphere) whenever caller did not already run /api/analyze's director pass.
  const characterListForDirector: CharacterEntry[] = Object.entries(characterGenders).map(
    ([name, gender]) => ({ name, gender }),
  );
  const directedLines: NarrationLine[] =
    voiceControls?.rawBypass
      ? normalizedLines
      : normalizedLines.some((l) => !l.acting)
        ? directStoryPerformance(normalizedLines, {
            characters: characterListForDirector,
            storyMood: resolvedMood,
            stylePauseMultiplier: effectiveStylePauseMult,
          })
        : normalizedLines;

  const uniqueCast: string[] = [];
  const seenCast = new Set<string>();
  for (const l of directedLines) {
    const key = l.speaker.trim().toLowerCase();
    if (!key || key === "narrator" || seenCast.has(key)) continue;
    seenCast.add(key);
    uniqueCast.push(l.speaker.trim());
  }
  const useStereo =
    !voiceControls?.rawBypass &&
    (uniqueCast.length >= 2 || Math.abs(voiceControls?.stereoPan ?? 0) >= 0.05);
  let prevPitchTargetSt: number | undefined;
  const characterFingerprints: Record<string, CharacterFingerprint> = {};

  const prepared = directedLines.map((line) => {
    const cleaned = sanitizeTextForTts(line.text);
    const spokenText = cleaned ? applyPronunciations(cleaned, pronunciations) : "";
    const isSkipped = spokenText.length === 0;

    const speakerKey = line.speaker.trim().toLowerCase();
    let voice: string;
    if (characterLocks[speakerKey]) {
      voice =
        provider === "local"
          ? mapVoiceToLocal(characterLocks[speakerKey], localQuality)
          : characterLocks[speakerKey];
    } else if (speakerKey === "narrator" && narratorVoiceOverride) {
      if (provider === "groq-orpheus") {
        voice = narratorVoiceOverride;
      } else if (provider === "local") {
        voice = mapVoiceToLocal(narratorVoiceOverride, localQuality);
      } else {
        voice = voiceOverrides[speakerKey] ?? assignVoice(line.speaker);
      }
    } else if (speakerKey === "narrator" && provider === "local" && localQuality === "fast") {
      // Automatically pick a distinct fitting Kokoro narrator voice based on story mood,
      // while avoiding collisions with any dialogue character's assigned voice.
      const candidate = MOOD_TO_KOKORO_VOICE[resolvedMood];
      const usedByCast = new Set(
        normalizedLines
          .filter((l) => l.speaker.trim().toLowerCase() !== "narrator")
          .map((l) => voiceOverrides[l.speaker.trim().toLowerCase()] ?? assignVoice(l.speaker)),
      );
      voice = usedByCast.has(candidate) ? "bm_george" : candidate;
    } else if (voiceOverrides[speakerKey]) {
      voice =
        provider === "local"
          ? mapVoiceToLocal(voiceOverrides[speakerKey], localQuality)
          : voiceOverrides[speakerKey];
    } else {
      voice = assignVoice(line.speaker);
    }

    let effectiveEmotion: Emotion = clampEmotionToStyle(
      line.emotion,
      line.intensity,
      line.speaker,
      style,
    );
    // In Voice Lab bypassCache mode, allow testing every tag directly.
    if (bypassCache) {
      effectiveEmotion = line.emotion;
    } else if (lowReliabilityTags.has(effectiveEmotion)) {
      effectiveEmotion = "neutral";
    }

    const pauseAfterMs = Math.max(0, Math.round(line.pause_after_ms));

    if (isSkipped) {
      const lineHash = hashKey({ provider, skipped: true, pauseAfterMs });
      return {
        line,
        spokenText: "",
        isSkipped: true,
        voice,
        direction: null as string | null,
        instruct: null as string | null,
        localSpeed: speed,
        localEngine: null as LocalTtsEngine | null,
        exaggeration: undefined as number | undefined,
        cfgWeight: undefined as number | undefined,
        useCustomClone: false,
        customVoiceId: null as string | null,
        refAudio: undefined as string | undefined,
        refText: undefined as string | undefined,
        kokoroEffects: null as ComputedKokoroSettings | null,
        performance: null as SentencePerformance | null,
        presetFallbackVoice: voice,
        parts: null as string[] | null,
        prosody: null as ReturnType<typeof computeProsody> | null,
        pauseAfterMs,
        lineHash,
        linePath: "",
        fallbackGroqDirection: null as string | null,
        fallbackGroqVoice: null as string | null,
      };
    }

    if (provider === "local") {
      const useCustomClone = Boolean(
        customVoiceMeta &&
          (customVoiceScope === "all" || speakerKey === "narrator"),
      );
      const localEngine: LocalTtsEngine = useCustomClone
        ? "qwen"
        : resolveLocalEngine(localQuality);
      const isKokoro = localEngine === "kokoro";
      const isRawBypass = isKokoro && Boolean(voiceControls?.rawBypass);
      const kokoroEffects =
        isKokoro && !isRawBypass
          ? computeKokoroEmotionSettings({
              emotion: effectiveEmotion,
              intensity: line.intensity,
              pace: line.pace,
              styleDefaultSpeed: speed,
              stylePauseMultiplier: effectiveStylePauseMult,
              rawText: line.text,
            })
          : null;
      const speakerGender =
        characterGenders[speakerKey] && characterGenders[speakerKey] !== "unknown"
          ? characterGenders[speakerKey]
          : inferGenderFromSpeaker(line.speaker);
      // Character Identity Lock: persist canonical voice fingerprint across all chapters.
      if (!characterFingerprints[speakerKey]) {
        characterFingerprints[speakerKey] = buildCharacterFingerprint(
          line.speaker,
          voice,
          speakerGender,
          true,
        );
      }
      const kokoroVoice =
        isKokoro && !isRawBypass && kokoroEffects?.useWhisperVoice
          ? pickKokoroWhisperVoice(voice, speakerGender)
          : voice;
      const characterPan = computeCharacterStereoPan(line.speaker, uniqueCast);
      const performance = isKokoro
        ? computeSentencePerformance({
            voiceId: kokoroVoice,
            speaker: line.speaker,
            text: line.text,
            emotion: effectiveEmotion,
            intensity: line.intensity,
            pace: line.pace,
            baseSpeed: kokoroEffects?.speed ?? speed,
            prevPitchTargetSt,
            stereoPan: characterPan,
            acting: line.acting ?? null,
            overrides: voiceControls,
          })
        : null;
      if (performance && !performance.rawBypass) {
        prevPitchTargetSt = performance.pitchTargetSt;
      }
      const instruct = buildLocalInstruct(effectiveEmotion, line.intensity, line.pace);
      const localSpeed = performance
        ? performance.rate
        : kokoroEffects
          ? kokoroEffects.speed
          : computeLocalSpeed(line.pace, speed, effectiveEmotion, line.intensity);
      const modelId = resolveLocalModelId(localEngine);
      const exaggeration =
        localEngine === "chatterbox"
          ? computeChatterboxExaggeration(effectiveEmotion, line.intensity)
          : undefined;
      const cfgWeight =
        exaggeration !== undefined
          ? computeChatterboxCfgWeight(exaggeration)
          : undefined;
      const speechTextForEngine =
        isKokoro && !isRawBypass
          ? shapeTextForKokoroSpeech(
              spokenText,
              performance
                ? performance.emotion === "confident"
                  ? "neutral"
                  : performance.emotion
                : effectiveEmotion,
              line.intensity,
            )
          : spokenText;
      let clampedText = speechTextForEngine;
      if (clampedText.length > LOCAL_TTS_CONFIG.maxInputChars) {
        const sliced = clampedText.slice(0, LOCAL_TTS_CONFIG.maxInputChars);
        const lastSpace = sliced.lastIndexOf(" ");
        clampedText = (lastSpace > 120 ? sliced.slice(0, lastSpace) : sliced).trim();
      }
      const effectiveVoiceLabel = useCustomClone
        ? `custom:${customVoiceMeta!.voiceId}`
        : kokoroVoice;
      const effectivePauseAfterMs = kokoroEffects
        ? Math.max(0, Math.round(pauseAfterMs * kokoroEffects.pauseMultiplier))
        : pauseAfterMs;
      const lineHash = hashKey({
        provider,
        engine: localEngine,
        model: modelId,
        quality: useCustomClone ? "expressive" : localQuality,
        text: clampedText,
        voice: effectiveVoiceLabel,
        instruct,
        speed: localSpeed.toFixed(3),
        ...(kokoroEffects ? { kokoroEffects } : {}),
        ...(performance ? { performance, useStereo } : {}),
        ...(useCustomClone ? { customVoiceId: customVoiceMeta!.voiceId } : {}),
        ...(exaggeration !== undefined ? { exaggeration } : {}),
        ...(takeSeed ? { takeSeed } : {}),
      });
      return {
        line,
        spokenText: clampedText,
        isSkipped: false,
        voice: effectiveVoiceLabel,
        direction: null as string | null,
        instruct,
        localSpeed,
        localEngine,
        exaggeration,
        cfgWeight,
        useCustomClone,
        customVoiceId: useCustomClone ? customVoiceMeta!.voiceId : null,
        refAudio: useCustomClone ? customVoiceMeta!.wavPath : undefined,
        refText: useCustomClone ? customVoiceMeta!.transcript : undefined,
        kokoroEffects,
        performance,
        presetFallbackVoice: voice,
        parts: null as string[] | null,
        prosody: null as ReturnType<typeof computeProsody> | null,
        pauseAfterMs: effectivePauseAfterMs,
        lineHash,
        linePath: path.join(LINES_DIR, `${lineHash}.mp3`),
        fallbackGroqDirection: resolveGroqDirection(effectiveEmotion),
        fallbackGroqVoice:
          speakerKey === "narrator" && narratorVoiceOverride
            ? narratorVoiceOverride
            : "troy",
      };
    }

    if (provider === "groq-orpheus") {
      const direction = resolveGroqDirection(effectiveEmotion);
      const parts = splitForGroqMaxChars(
        spokenText,
        direction,
        GROQ_ORPHEUS_CONFIG.maxInputChars,
      );
      const lineHash = hashKey({
        provider,
        model: GROQ_ORPHEUS_CONFIG.model,
        text: spokenText,
        voice,
        direction,
        speed: speed.toFixed(2),
        ...(takeSeed ? { takeSeed } : {}),
      });
      return {
        line,
        spokenText,
        isSkipped: false,
        voice,
        direction,
        instruct: null as string | null,
        localSpeed: speed,
        localEngine: null as LocalTtsEngine | null,
        exaggeration: undefined as number | undefined,
        cfgWeight: undefined as number | undefined,
        useCustomClone: false,
        customVoiceId: null as string | null,
        refAudio: undefined as string | undefined,
        refText: undefined as string | undefined,
        kokoroEffects: null as ComputedKokoroSettings | null,
        performance: null as SentencePerformance | null,
        presetFallbackVoice: voice,
        parts,
        prosody: null as ReturnType<typeof computeProsody> | null,
        pauseAfterMs,
        lineHash,
        linePath: path.join(LINES_DIR, `${lineHash}.mp3`),
        fallbackGroqDirection: null as string | null,
        fallbackGroqVoice: null as string | null,
      };
    }

    const prosody = computeProsody(effectiveEmotion, line.intensity, line.pace);
    const lineHash = hashKey({
      provider,
      text: spokenText,
      voice,
      emotion: effectiveEmotion,
      intensity: line.intensity,
      pace: line.pace,
      rate: prosody.rate,
      pitch: prosody.pitch,
      volume: prosody.volume,
      ...(takeSeed ? { takeSeed } : {}),
    });

    return {
      line,
      spokenText,
      isSkipped: false,
      voice,
      direction: null as string | null,
      instruct: null as string | null,
      localSpeed: speed,
      localEngine: null as LocalTtsEngine | null,
      exaggeration: undefined as number | undefined,
      cfgWeight: undefined as number | undefined,
      useCustomClone: false,
      customVoiceId: null as string | null,
      refAudio: undefined as string | undefined,
      refText: undefined as string | undefined,
      kokoroEffects: null as ComputedKokoroSettings | null,
      performance: null as SentencePerformance | null,
      presetFallbackVoice: voice,
      parts: null as string[] | null,
      prosody,
      pauseAfterMs,
      lineHash,
      linePath: path.join(LINES_DIR, `${lineHash}.mp3`),
      fallbackGroqDirection: null as string | null,
      fallbackGroqVoice: null as string | null,
    };
  });

  let cachedCount = 0;
  let generatedCount = 0;
  const groqGate: RateGate = { blockedUntilMs: 0, lastRequestAtMs: 0 };
  const concurrency =
    provider === "local"
      ? LOCAL_TTS_CONFIG.concurrency
      : provider === "groq-orpheus"
        ? GROQ_ORPHEUS_CONFIG.concurrency
        : EDGE_TTS_CONFIG.concurrency;

  let cloneFallbackNotice: string | null = presetFallbackNotice;
  let cloneEmotionNote: string | null = null;
  const cloneFallbackIndices = new Set<number>();
  const clonedLineHashes: string[] = [];

  try {
    // Step 1: check cache and synthesize missing lines with bounded concurrency (3).
    const cacheStatus = new Array<boolean>(prepared.length).fill(true);
    const missingIndices: number[] = [];

    prepared.forEach((item, idx) => {
      if (item.isSkipped) {
        cacheStatus[idx] = true;
        return;
      }
      const exists =
        !bypassCache &&
        fs.existsSync(item.linePath) &&
        fs.statSync(item.linePath).size > 0;
      if (exists) {
        cachedCount += 1;
        cacheStatus[idx] = true;
      } else {
        cacheStatus[idx] = false;
        missingIndices.push(idx);
      }
    });

    await runWithConcurrency(missingIndices, concurrency, async (idx) => {
      const item = prepared[idx];
      if (provider === "local") {
        try {
          const res = await synthesizeLocalLineToMp3({
            text: item.spokenText,
            voice: item.useCustomClone ? item.presetFallbackVoice : item.voice,
            instruct: item.instruct ?? "calm, clear storytelling",
            speed: item.localSpeed,
            quality: item.useCustomClone ? "expressive" : localQuality,
            engine: item.localEngine ?? resolveLocalEngine(localQuality),
            exaggeration: item.exaggeration,
            cfgWeight: item.cfgWeight,
            refAudio: item.refAudio,
            refText: item.refText,
            kokoroEffects: item.kokoroEffects,
            performance: item.performance,
            useStereo,
            outputMp3Path: item.linePath,
          });
          if (res.emotionNote) {
            cloneEmotionNote = res.emotionNote;
          }
          if (item.customVoiceId) {
            clonedLineHashes.push(item.lineHash);
          }
        } catch (localErr) {
          // If cloning specifically failed on a running local server, fall back to the preset Narrator voice.
          if (
            item.useCustomClone &&
            localErr instanceof TtsSynthesisError &&
            localErr.status !== 503 &&
            localErr.status !== 0
          ) {
            console.warn(
              `[tts:clone-fallback] Falling back to preset voice (${item.presetFallbackVoice}) for line ${item.line.id}: ${localErr.debugError}`,
            );
            await synthesizeLocalLineToMp3({
              text: item.spokenText,
              voice: item.presetFallbackVoice,
              instruct: item.instruct ?? "calm, clear storytelling",
              speed: item.localSpeed,
              quality: localQuality,
              engine: resolveLocalEngine(localQuality),
              exaggeration: item.exaggeration,
              cfgWeight: item.cfgWeight,
              outputMp3Path: item.linePath,
            });
            cloneFallbackIndices.add(idx);
            cloneFallbackNotice =
              "We couldn't use your saved voice here, so we used the default narrator voice.";
            generatedCount += 1;
            return;
          }
          const canFallback =
            LOCAL_TTS_CONFIG.fallbackToGroq &&
            Boolean(groqApiKey) &&
            localErr instanceof TtsSynthesisError &&
            (localErr.status === 0 || localErr.status === 503);
          if (!canFallback) {
            throw localErr;
          }
          console.warn(
            `[tts:fallback] Local server unavailable; falling back to Groq Orpheus for line ${item.line.id}`,
          );
          const fallbackParts = splitForGroqMaxChars(
            item.spokenText,
            item.fallbackGroqDirection,
            GROQ_ORPHEUS_CONFIG.maxInputChars,
          );
          await synthesizeGroqLineToMp3(
            groqApiKey,
            item.fallbackGroqVoice ?? "troy",
            fallbackParts,
            item.linePath,
            groqGate,
            item.localSpeed,
          );
        }
      } else if (provider === "groq-orpheus" && item.parts) {
        await synthesizeGroqLineToMp3(
          groqApiKey,
          item.voice,
          item.parts,
          item.linePath,
          groqGate,
          speed,
        );
      } else if (item.prosody) {
        const tmpLinePath = `${item.linePath}.${crypto.randomUUID()}.tmp.mp3`;
        try {
          await runEdgeTts({
            text: item.spokenText,
            voice: item.voice,
            rate: item.prosody.rate,
            pitch: item.prosody.pitch,
            volume: item.prosody.volume,
            output: tmpLinePath,
          });
          fs.renameSync(tmpLinePath, item.linePath);
        } catch (err) {
          if (fs.existsSync(tmpLinePath)) {
            fs.unlinkSync(tmpLinePath);
          }
          throw err;
        }
      }
      generatedCount += 1;
    });

    // Step 2: decode each line + procedural breath events to uniform PCM WAV,
    // insert exact silence WAVs (without excessive gaps), and merge once to MP3.
    const includeBreaths =
      bodyObj.disableBreaths !== true && !voiceControls?.rawBypass;
    const resolvedBreaths = prepared.map((item) => {
      if (!includeBreaths || item.isSkipped) return [] as Array<{
        event: BreathEvent;
        wavPath: string;
        durationMs: number;
        cached: boolean;
      }>;
      const events = sanitizeBreathEvents(item.line.breath_events);
      if (events.length === 0) return [];
      const speakerKey = item.line.speaker.trim().toLowerCase();
      const gender =
        characterGenders[speakerKey] && characterGenders[speakerKey] !== "unknown"
          ? characterGenders[speakerKey]
          : inferGenderFromSpeaker(item.line.speaker);
      return events.map((event, evIdx) => {
        const asset = ensureCachedBreathWav(event, gender, item.voice, {
          variant: (item.line.id + evIdx) % 3,
          levelScale: masteringCfg.breathBalanceFactor,
        });
        return { event, ...asset };
      });
    });
    const totalBreathEventsCount = resolvedBreaths.reduce(
      (sum, arr) => sum + arr.length,
      0,
    );

    const mergeChannels = useStereo ? 2 : AUDIO_FORMAT.channels;
    const mergeChannelLayout = useStereo ? "stereo" : "mono";
    const mergeBitrate = useStereo ? "96k" : AUDIO_FORMAT.mp3Bitrate;

    const mergedHash = hashKey({
      stereo: useStereo,
      master: masteringCfg.preset,
      items: prepared.map((item, idx) => ({
        h: item.lineHash,
        b: resolvedBreaths[idx].map((b) => ({
          t: b.event.type,
          p: b.event.position,
          d: b.durationMs,
          i: Math.round(b.event.intensity * 20),
          f: path.basename(b.wavPath),
        })),
        p:
          omitTrailingSilence && idx === prepared.length - 1
            ? 0
            : item.pauseAfterMs,
      })),
    });
    const mergedPath = path.join(MERGED_DIR, `${mergedHash}.mp3`);
    const needMerge = !(fs.existsSync(mergedPath) && fs.statSync(mergedPath).size > 0);

    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "narria-tts-"));
    const spokenLines: SpokenLine[] = [];
    let cursorMs = 0;

    const concatEntries: string[] = [];
    const writeSilenceEntry = async (tag: string, ms: number) => {
      if (!needMerge || ms <= 0) return;
      const silencePath = path.join(tempDir, `silence_${tag}.wav`);
      await execFileAsync("ffmpeg", [
        "-y",
        "-f",
        "lavfi",
        "-i",
        `anullsrc=r=${AUDIO_FORMAT.sampleRate}:cl=${mergeChannelLayout}`,
        "-t",
        (ms / 1000).toFixed(3),
        "-c:a",
        "pcm_s16le",
        silencePath,
      ]);
      concatEntries.push(`file '${escapeConcatPath(silencePath)}'`);
    };

    const writeBreathEntry = async (
      tag: string,
      wavPath: string,
      stereoPan: number,
    ) => {
      if (!needMerge) return;
      if (!useStereo) {
        concatEntries.push(`file '${escapeConcatPath(wavPath)}'`);
        return;
      }
      // Pan breath to the exact same stereo spot as the character speaking it.
      const outPath = path.join(tempDir, `breath_${tag}.wav`);
      const angle = ((stereoPan + 1) * Math.PI) / 4;
      const left = Math.cos(angle).toFixed(3);
      const right = Math.sin(angle).toFixed(3);
      await execFileAsync("ffmpeg", [
        "-y",
        "-i",
        wavPath,
        "-af",
        `pan=stereo|c0=${left}*c0|c1=${right}*c0`,
        "-ar",
        String(AUDIO_FORMAT.sampleRate),
        "-ac",
        "2",
        "-c:a",
        "pcm_s16le",
        outPath,
      ]);
      concatEntries.push(`file '${escapeConcatPath(outPath)}'`);
    };

    try {

      for (let i = 0; i < prepared.length; i++) {
        const item = prepared[i];
        const lineBreaths = resolvedBreaths[i];
        const beforeBreaths = lineBreaths.filter((b) => b.event.position === "before");
        const afterBreaths = lineBreaths.filter((b) => b.event.position === "after");
        let lineBreathAudioMs = 0;
        let durationMs = 0;

        // 2a) Insert leading ("before") breaths with clean micro-gap so speech never overlaps.
        for (let bi = 0; bi < beforeBreaths.length; bi++) {
          const b = beforeBreaths[bi];
          await writeBreathEntry(
            `pre_${i}_${bi}`,
            b.wavPath,
            item.performance?.stereoPan ?? 0,
          );
          cursorMs += b.durationMs;
          lineBreathAudioMs += b.durationMs;
          const microGapMs = b.event.type === "sharp_gasp" || b.event.type === "fearful_gasp" ? 45 : 75;
          await writeSilenceEntry(`pre_${i}_${bi}`, microGapMs);
          cursorMs += microGapMs;
          lineBreathAudioMs += microGapMs;
        }

        // 2b) Main spoken line audio.
        if (!item.isSkipped) {
          const wavPath = path.join(tempDir, `line_${i}.wav`);
          if (needMerge) {
            await execFileAsync("ffmpeg", [
              "-y",
              "-i",
              item.linePath,
              "-ar",
              String(AUDIO_FORMAT.sampleRate),
              "-ac",
              String(mergeChannels),
              "-c:a",
              "pcm_s16le",
              wavPath,
            ]);
            durationMs = await measureDurationMs(wavPath);
            concatEntries.push(`file '${escapeConcatPath(wavPath)}'`);
          } else {
            durationMs = await measureDurationMs(item.linePath);
          }
        }

        const startTime = cursorMs;
        const endTime = startTime + durationMs;
        cursorMs = endTime;

        // 2c) Insert trailing ("after") breaths with natural handoff before remaining pause.
        let trailingConsumedMs = 0;
        for (let ai = 0; ai < afterBreaths.length; ai++) {
          const b = afterBreaths[ai];
          const handoffMs = 95;
          await writeSilenceEntry(`post_gap_${i}_${ai}`, handoffMs);
          cursorMs += handoffMs;
          trailingConsumedMs += handoffMs;
          lineBreathAudioMs += handoffMs;
          await writeBreathEntry(
            `post_${i}_${ai}`,
            b.wavPath,
            item.performance?.stereoPan ?? 0,
          );
          cursorMs += b.durationMs;
          trailingConsumedMs += b.durationMs;
          lineBreathAudioMs += b.durationMs;
        }

        // Preserve existing pause feel while avoiding excessive stacked silence after breaths.
        const rawPauseMs =
          omitTrailingSilence && i === prepared.length - 1
            ? 0
            : item.pauseAfterMs;
        const effectivePauseMs =
          afterBreaths.length > 0 && rawPauseMs > 0
            ? Math.max(120, rawPauseMs - Math.round(trailingConsumedMs * 0.65))
            : rawPauseMs;
        cursorMs += effectivePauseMs;
        await writeSilenceEntry(`pause_${i}`, effectivePauseMs);

        spokenLines.push({
          ...item.line,
          provider,
          voice: cloneFallbackIndices.has(i)
            ? item.presetFallbackVoice
            : item.voice,
          ...(item.prosody
            ? {
                rate: item.prosody.rate,
                pitch: item.prosody.pitch,
                volume: item.prosody.volume,
              }
            : provider === "local"
              ? {
                  instruct: item.instruct,
                  quality: item.useCustomClone && !cloneFallbackIndices.has(i)
                    ? "expressive"
                    : localQuality,
                  engine: item.localEngine ?? resolveLocalEngine(localQuality),
                  ...(item.exaggeration !== undefined
                    ? { exaggeration: item.exaggeration }
                    : {}),
                  ...(item.useCustomClone && !cloneFallbackIndices.has(i)
                    ? { cloned: true }
                    : {}),
                  ...(cloneFallbackIndices.has(i)
                    ? { cloneFallback: true }
                    : {}),
                  ...(cloneEmotionNote && item.useCustomClone
                    ? { cloneEmotionNote }
                    : {}),
                }
              : {
                  direction: item.direction,
                }),
          ...(item.performance ? { performance: item.performance } : {}),
          start_time: startTime,
          end_time: endTime,
          ...(lineBreathAudioMs > 0 ? { breath_audio_ms: lineBreathAudioMs } : {}),
          ...(lineBreaths.length > 0
            ? { breath_events: lineBreaths.map((b) => b.event) }
            : {}),
          cached: cacheStatus[i],
          ...(item.isSkipped ? { skipped: true } : {}),
        });
      }

      if (needMerge && concatEntries.length > 0) {
        const concatListPath = path.join(tempDir, "concat.txt");
        fs.writeFileSync(concatListPath, concatEntries.join("\n"), "utf8");

        const tmpMergedPath = `${mergedPath}.${crypto.randomUUID()}.tmp.mp3`;
        try {
          // Pass 1: measure integrated chapter loudness for pure uniform linear gain
          // so whispers stay genuinely hushed while chapters hit exact target LUFS.
          let appliedMasterFilters = masterFilters;
          if (masteringCfg.preset !== "raw") {
            const preFilters = buildMasteringFfmpegChain(masteringCfg)
              .filter((f) => !f.startsWith("volume=") && !f.startsWith("alimiter="));
            const measureChain = [
              ...preFilters,
              `loudnorm=I=${masteringCfg.targetLufs.toFixed(1)}:TP=${masteringCfg.truePeakDb.toFixed(1)}:LRA=${masteringCfg.lra.toFixed(1)}:print_format=json`,
            ];
            try {
              const { stderr } = await execFileAsync("ffmpeg", [
                "-y",
                "-f",
                "concat",
                "-safe",
                "0",
                "-i",
                concatListPath,
                "-af",
                measureChain.join(","),
                "-f",
                "null",
                "-",
              ]);
              const measured = parseLoudnormJson(stderr);
              if (measured) {
                appliedMasterFilters = buildMasteringFfmpegChain(
                  masteringCfg,
                  measured,
                );
              }
            } catch {
              appliedMasterFilters = masterFilters;
            }
          }

          const masterArgs =
            appliedMasterFilters.length > 0
              ? ["-af", appliedMasterFilters.join(",")]
              : [];
          await execFileAsync("ffmpeg", [
            "-y",
            "-f",
            "concat",
            "-safe",
            "0",
            "-i",
            concatListPath,
            ...masterArgs,
            "-ar",
            String(AUDIO_FORMAT.sampleRate),
            "-ac",
            String(mergeChannels),
            "-c:a",
            "libmp3lame",
            "-b:a",
            mergeBitrate,
            tmpMergedPath,
          ]);
          fs.renameSync(tmpMergedPath, mergedPath);
        } catch (err) {
          if (fs.existsSync(tmpMergedPath)) {
            fs.unlinkSync(tmpMergedPath);
          }
          throw err;
        }
      }
    } finally {
      fs.rmSync(tempDir, { recursive: true, force: true });
    }

    if (isDev) {
      console.log(
        `[perf:speak] provider=${provider} total=${Date.now() - startedAt}ms (lines=${prepared.length}, generated=${generatedCount}, cached=${cachedCount}, concurrency=${concurrency})`,
      );
    }

    // Track all cache files produced using a saved custom voice so Delete removes them cleanly.
    if (customVoiceMeta && clonedLineHashes.length > 0) {
      recordVoiceCacheFiles(customVoiceMeta.voiceId, clonedLineHashes, mergedHash);
    } else if (customVoiceMeta && prepared.some((p) => p.useCustomClone)) {
      recordVoiceCacheFiles(
        customVoiceMeta.voiceId,
        prepared.filter((p) => p.useCustomClone).map((p) => p.lineHash),
        mergedHash,
      );
    }

    const responsePayload: SpeakResponse = {
      provider,
      audio_url: `/api/audio/${mergedHash}.mp3`,
      total_duration_ms: cursorMs,
      cached_count: cachedCount,
      generated_count: generatedCount,
      breath_events_count: totalBreathEventsCount,
      ...(useStereo ? { stereo: true } : {}),
      ...(Object.keys(characterFingerprints).length > 0
        ? { character_fingerprints: characterFingerprints }
        : {}),
      mastering_report: buildMasteringReport(masteringCfg),
      lines: spokenLines,
      ...(cloneFallbackNotice ? { cloneFallbackNotice } : {}),
      ...(cloneEmotionNote ? { cloneEmotionNote } : {}),
    };

    return NextResponse.json(responsePayload);
  } catch (error) {
    console.error("[/api/speak] Synthesis error:", error);
    const rawStatus =
      error instanceof TtsRateLimitError
        ? 429
        : error instanceof TtsSynthesisError
          ? error.status
          : 502;
    const status = rawStatus >= 200 && rawStatus <= 599 ? rawStatus : 502;
    const message =
      error instanceof Error && error.message.trim().length > 0
        ? error.message
        : "Audio generation failed.";
    const debugError =
      error instanceof TtsRateLimitError || error instanceof TtsSynthesisError
        ? error.debugError
        : error instanceof Error
          ? `${error.name}: ${error.message}`
          : String(error);
    return NextResponse.json({ error: message, debugError }, { status });
  }
}
