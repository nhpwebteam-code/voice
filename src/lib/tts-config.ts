import {
  KOKORO_AGE_GENDER_POOLS,
  inferAgeGroupFromSpeaker,
} from "@/lib/kokoro-emotions";
import type {
  Emotion,
  LocalTtsEngine,
  LocalTtsQuality,
  Pace,
  SpeakerGender,
  TtsProvider,
} from "@/types/narration";

// Select active TTS provider: "local" | "groq-orpheus" | "edge"
export const TTS_PROVIDER: TtsProvider = "local";

// ---------------------------------------------------------------------------
// Edge TTS Configuration
// ---------------------------------------------------------------------------

// Voice mapping by speaker name (case-insensitive lookup performed at runtime).
export const VOICE_MAP: Record<string, string> = {
  Narrator: "en-US-GuyNeural",
  Raju: "en-US-ChristopherNeural",
  Ammu: "en-US-AnaNeural",
};

// Gender-grouped Edge TTS character voice pools.
export const EDGE_FEMALE_VOICES = [
  "en-US-AriaNeural",
  "en-US-JennyNeural",
  "en-US-MichelleNeural",
  "en-US-AnaNeural",
] as const;

export const EDGE_MALE_VOICES = [
  "en-US-ChristopherNeural",
  "en-US-AndrewNeural",
  "en-US-EricNeural",
  "en-US-BrianNeural",
  "en-US-GuyNeural",
] as const;

// Telugu voices kept ready for later use.
export const TELUGU_VOICES = {
  female: "te-IN-ShrutiNeural",
  male: "te-IN-MohanNeural",
} as const;

export interface EmotionProsodyDelta {
  ratePct: number;
  pitchHz: number;
  volumePct: number;
}

// Prosody offsets at intensity = 1.0 (scaled linearly by each line's intensity 0..1).
export const EMOTION_PROSODY_MAP: Record<Emotion, EmotionProsodyDelta> = {
  neutral: { ratePct: 0, pitchHz: 0, volumePct: 0 },
  happy: { ratePct: 6, pitchHz: 8, volumePct: 5 },
  sad: { ratePct: -12, pitchHz: -6, volumePct: -10 },
  angry: { ratePct: 8, pitchHz: 6, volumePct: 15 },
  fear: { ratePct: 10, pitchHz: 10, volumePct: -5 },
  surprise: { ratePct: 8, pitchHz: 14, volumePct: 10 },
  whisper: { ratePct: -10, pitchHz: -4, volumePct: -35 },
  suspense: { ratePct: -14, pitchHz: -8, volumePct: -8 },
  excited: { ratePct: 14, pitchHz: 12, volumePct: 15 },
  tender: { ratePct: -10, pitchHz: 3, volumePct: -12 },
};

// Extra speaking-rate adjustment applied on top of emotion rate.
export const PACE_RATE_ADJUST_PCT: Record<Pace, number> = {
  slow: -12,
  normal: 0,
  fast: 12,
};

// ---------------------------------------------------------------------------
// Groq Orpheus Configuration
// ---------------------------------------------------------------------------

export const GROQ_ORPHEUS_CONFIG = {
  endpoint: "https://api.groq.com/openai/v1/audio/speech",
  model: "canopylabs/orpheus-v1-english",
  responseFormat: "wav",
  maxInputChars: 200,
  concurrency: 1,
  requestDelayMs: 500,
  maxRetries: 3,
  baseRetryDelayMs: 1500,
  maxSingleRetryWaitMs: 15_000,
} as const;

export const EDGE_TTS_CONFIG = {
  concurrency: 3,
} as const;

// ---------------------------------------------------------------------------
// Local Apple Silicon MLX-Audio Configuration (/tts-server)
// ---------------------------------------------------------------------------

const LOCAL_TTS_BASE_URL = (
  process.env.LOCAL_TTS_URL || "http://localhost:8000"
).replace(/\/+$/, "");

const LOCAL_EXPRESSIVE_ENGINE: "qwen" | "chatterbox" =
  process.env.LOCAL_EXPRESSIVE_ENGINE === "chatterbox" ? "chatterbox" : "qwen";

export const LOCAL_TTS_CONFIG = {
  baseUrl: LOCAL_TTS_BASE_URL,
  speakEndpoint: `${LOCAL_TTS_BASE_URL}/speak`,
  healthEndpoint: `${LOCAL_TTS_BASE_URL}/health`,
  // Switch expressive engine: "qwen" | "chatterbox" (keep in sync with tts-server/config.py)
  expressiveEngine: LOCAL_EXPRESSIVE_ENGINE,
  expressiveModel: "mlx-community/Qwen3-TTS-12Hz-0.6B-Base-bf16",
  chatterboxModel: "mlx-community/chatterbox-fp16",
  fastModel: "mlx-community/Kokoro-82M-bf16",
  defaultQuality: "fast" as LocalTtsQuality,
  maxInputChars: 240,
  concurrency: 1,
  requestTimeoutMs: 90_000,
  // Optional fallback to Groq Orpheus when local server is unreachable (also controlled by env).
  fallbackToGroq:
    process.env.LOCAL_TTS_FALLBACK_GROQ === "true" ||
    process.env.LOCAL_TTS_FALLBACK_GROQ === "1",
} as const;

export function resolveLocalEngine(quality: LocalTtsQuality): LocalTtsEngine {
  if (quality === "fast") return "kokoro";
  return LOCAL_TTS_CONFIG.expressiveEngine;
}

export function resolveLocalModelId(engine: LocalTtsEngine): string {
  if (engine === "kokoro") return LOCAL_TTS_CONFIG.fastModel;
  if (engine === "chatterbox") return LOCAL_TTS_CONFIG.chatterboxModel;
  return LOCAL_TTS_CONFIG.expressiveModel;
}

/**
 * Maps emotion + intensity (0..1) to Chatterbox's `exaggeration` (0.25..1.0).
 * Neutral stays calm and grounded; emotional lines scale cleanly with intensity.
 */
export function computeChatterboxExaggeration(
  emotion: Emotion,
  intensity: number,
): number {
  const safeIntensity = clamp(Number.isFinite(intensity) ? intensity : 0.5, 0, 1);
  if (emotion === "neutral") {
    return Number((0.25 + safeIntensity * 0.1).toFixed(2));
  }
  const boost =
    emotion === "excited" ||
    emotion === "angry" ||
    emotion === "fear" ||
    emotion === "surprise"
      ? 0.12
      : emotion === "whisper" || emotion === "tender"
        ? -0.05
        : 0.04;
  return Number(clamp(0.35 + safeIntensity * 0.65 + boost, 0.25, 1.0).toFixed(2));
}

export function computeChatterboxCfgWeight(exaggeration: number): number {
  return exaggeration > 0.7 ? 0.3 : 0.5;
}

// Emotion -> natural-language `instruct` directions for Qwen3-TTS local expressive mode.
export const LOCAL_EMOTION_INSTRUCT_MAP: Record<Emotion, string> = {
  neutral: "calm, clear storytelling",
  happy: "warm, cheerful and bright",
  sad: "sad, soft and slow, voice slightly trembling",
  angry: "angry and sharp",
  fear: "scared, breathless, hurried",
  surprise: "surprised and wide-eyed",
  whisper: "whispering quietly",
  suspense: "tense, hushed and suspenseful",
  excited: "excited and energetic",
  tender: "gentle and loving",
};

export const LOCAL_PACE_SPEED_FACTOR: Record<Pace, number> = {
  slow: 0.88,
  normal: 1.0,
  fast: 1.12,
};

/**
 * Builds the `instruct` direction string from emotion, intensity (0..1), and pace.
 * Adds "very " when intensity > 0.7 and "slightly " when intensity < 0.4 for non-neutral lines.
 */
export function buildLocalInstruct(
  emotion: Emotion,
  intensity: number,
  pace: Pace,
): string {
  const safeIntensity = clamp(Number.isFinite(intensity) ? intensity : 0.5, 0, 1);
  const base =
    LOCAL_EMOTION_INSTRUCT_MAP[emotion] ?? LOCAL_EMOTION_INSTRUCT_MAP.neutral;

  let text = base;
  if (emotion !== "neutral") {
    if (safeIntensity > 0.7 && !text.startsWith("very ")) {
      text = `very ${text}`;
    } else if (safeIntensity < 0.4 && !text.startsWith("slightly ")) {
      text = `slightly ${text}`;
    }
  }

  if (pace === "slow" && !/\bslow\b/i.test(text)) {
    text = `${text}, slow pace`;
  } else if (pace === "fast" && !/\b(fast|quick|hurried)\b/i.test(text)) {
    text = `${text}, brisk pace`;
  }

  return text;
}

export function computeLocalSpeed(
  pace: Pace,
  styleDefaultSpeed: number = 1,
  emotion?: Emotion,
  intensity?: number,
): number {
  const factor = LOCAL_PACE_SPEED_FACTOR[pace] ?? 1;
  let emotionAdj = 1.0;
  if (emotion && emotion !== "neutral") {
    const safeIntensity = clamp(
      Number.isFinite(intensity ?? 0.5) ? (intensity ?? 0.5) : 0.5,
      0,
      1,
    );
    if (emotion === "sad" || emotion === "tender" || emotion === "whisper" || emotion === "suspense") {
      emotionAdj = 1.0 - 0.1 * safeIntensity;
    } else if (emotion === "excited" || emotion === "fear" || emotion === "angry") {
      emotionAdj = 1.0 + 0.1 * safeIntensity;
    } else if (emotion === "happy" || emotion === "surprise") {
      emotionAdj = 1.0 + 0.05 * safeIntensity;
    }
  }
  return Number(clamp(styleDefaultSpeed * factor * emotionAdj, 0.6, 1.6).toFixed(2));
}

// Local Kokoro-82M ("fast" mode) voice maps — unique voice per character.
export const LOCAL_KOKORO_VOICE_MAP: Record<string, string> = {
  Narrator: "bm_george",
  Raju: "am_michael",
  Ammu: "af_heart",
};
export const LOCAL_KOKORO_FEMALE_VOICES = [
  "af_heart",
  "af_bella",
  "af_nicole",
  "af_sarah",
  "bf_emma",
] as const;
export const LOCAL_KOKORO_MALE_VOICES = [
  "am_michael",
  "am_adam",
  "am_fenrir",
  "am_eric",
  "bm_george",
] as const;

// Local Qwen3-TTS ("expressive" mode) speaker maps — unique voice per character.
export const LOCAL_QWEN_VOICE_MAP: Record<string, string> = {
  Narrator: "Ryan",
  Raju: "Aiden",
  Ammu: "Vivian",
};
export const LOCAL_QWEN_FEMALE_VOICES = [
  "Vivian",
  "Serena",
  "Sohee",
  "Ono_Anna",
] as const;
export const LOCAL_QWEN_MALE_VOICES = [
  "Ryan",
  "Aiden",
  "Dylan",
  "Eric",
  "Uncle_Fu",
] as const;

// Maps UI voice picker IDs and mood voice IDs to distinct local voices
// for both Kokoro (fast) and Qwen3-TTS (expressive).
const UI_VOICE_TO_LOCAL: Record<
  string,
  { fast: string; expressive: string }
> = {
  troy: { fast: "bm_george", expressive: "Ryan" },
  onyx: { fast: "am_onyx", expressive: "Uncle_Fu" },
  fenrir: { fast: "am_fenrir", expressive: "Eric" },
  puck: { fast: "am_puck", expressive: "Dylan" },
  nicole: { fast: "af_nicole", expressive: "Ono_Anna" },
  hannah: { fast: "af_heart", expressive: "Vivian" },
  diana: { fast: "bf_emma", expressive: "Serena" },
  austin: { fast: "am_michael", expressive: "Aiden" },
  daniel: { fast: "am_adam", expressive: "Dylan" },
  autumn: { fast: "af_bella", expressive: "Sohee" },
};

export function mapVoiceToLocal(
  voiceId: string,
  quality: LocalTtsQuality,
): string {
  const key = voiceId.trim().toLowerCase();
  const mapped = UI_VOICE_TO_LOCAL[key];
  if (mapped) return mapped[quality];
  return voiceId.trim();
}

// Groq Orpheus explicit voice mapping: Narrator = troy; characters get distinct voices.
export const GROQ_VOICE_MAP: Record<string, string> = {
  Narrator: "troy",
  Raju: "austin",
  Ammu: "autumn",
};

// Gender-grouped Groq Orpheus fallback voice pools (unique assignment per story).
export const GROQ_FEMALE_VOICES = ["autumn", "diana", "hannah"] as const;
export const GROQ_MALE_VOICES = ["austin", "daniel", "troy"] as const;

// Bracket vocal directions prefixed to text for Groq Orpheus (null = no tag).
export const GROQ_EMOTION_TAGS: Record<Emotion, string | null> = {
  neutral: null,
  happy: "[cheerful]",
  sad: "[sad]",
  angry: "[angry]",
  fear: "[fearful]",
  surprise: "[surprised]",
  whisper: "[whisper]",
  suspense: "[hushed]",
  excited: "[excited]",
  tender: "[gentle]",
};

// Audio normalization format used when stitching lines + silence with ffmpeg.
export const AUDIO_FORMAT = {
  sampleRate: 24000,
  channels: 1,
  mp3Bitrate: "64k",
} as const;

const FEMALE_ROLE_OR_NAME_RE =
  /\b(mother|mom|mama|mum|daughter|girl|woman|lady|sister|grandmother|grandma|granny|nana|aunt|wife|bride|queen|princess|witch|waitress|actress|nurse|mistress|she|her|ammu|anna|aria|alice|clara|elena|emma|eva|grace|hannah|lily|lucy|mara|mary|maya|mia|nina|nora|olivia|priya|rose|sara|sarah|sita|sophia|lakshmi|meera|ananya|kavya|divya)\b/i;

const MALE_ROLE_OR_NAME_RE =
  /\b(father|dad|papa|son|boy|man|gentleman|brother|grandfather|grandpa|uncle|husband|groom|king|prince|wizard|waiter|actor|sir|mr|he|him|raju|arjun|austin|ben|bob|charles|daniel|david|eric|frank|george|henry|jack|james|john|leo|lucas|marcus|mark|michael|mohan|noah|oliver|paul|peter|rahul|ravi|robert|sam|thomas|tom|troy|vikram|william|lion|hare|tortoise|fox|wolf)\b/i;

export function inferGenderFromSpeaker(speaker: string): SpeakerGender {
  const clean = speaker.trim();
  if (!clean) return "unknown";
  if (FEMALE_ROLE_OR_NAME_RE.test(clean)) return "female";
  if (MALE_ROLE_OR_NAME_RE.test(clean)) return "male";
  // Common English/Indian feminine name endings when unambiguous isn't already matched.
  if (/\b[A-Z][a-z]{2,}(?:a|ya|ika|ini|ina|ette|elle)\b/.test(clean)) {
    return "female";
  }
  return "unknown";
}

function findExplicitVoice(
  speaker: string,
  voiceMap: Record<string, string>,
): string | null {
  const normalized = speaker.trim();
  if (!normalized) return null;
  if (voiceMap[normalized]) return voiceMap[normalized];
  const lower = normalized.toLowerCase();
  for (const [name, voice] of Object.entries(voiceMap)) {
    if (name.toLowerCase() === lower) return voice;
  }
  return null;
}

/**
 * Creates a per-story voice assigner so two characters never share a voice
 * while pools still have unused voices. Narrator always receives its own voice.
 */
export function createVoiceAssigner(
  provider: TtsProvider,
  speakersInOrder: string[],
  characterGenders: Record<string, SpeakerGender> = {},
  localQuality: LocalTtsQuality = LOCAL_TTS_CONFIG.defaultQuality,
): (speaker: string) => string {
  const voiceMap =
    provider === "groq-orpheus"
      ? GROQ_VOICE_MAP
      : provider === "local"
        ? localQuality === "fast"
          ? LOCAL_KOKORO_VOICE_MAP
          : LOCAL_QWEN_VOICE_MAP
        : VOICE_MAP;
  const femalePool: readonly string[] =
    provider === "groq-orpheus"
      ? GROQ_FEMALE_VOICES
      : provider === "local"
        ? localQuality === "fast"
          ? LOCAL_KOKORO_FEMALE_VOICES
          : LOCAL_QWEN_FEMALE_VOICES
        : EDGE_FEMALE_VOICES;
  const malePool: readonly string[] =
    provider === "groq-orpheus"
      ? GROQ_MALE_VOICES
      : provider === "local"
        ? localQuality === "fast"
          ? LOCAL_KOKORO_MALE_VOICES
          : LOCAL_QWEN_MALE_VOICES
        : EDGE_MALE_VOICES;
  const mixedPool: readonly string[] =
    provider === "groq-orpheus"
      ? ["diana", "daniel", "hannah", "austin", "autumn", "troy"]
      : provider === "local"
        ? localQuality === "fast"
          ? [
              "af_bella",
              "am_adam",
              "af_nicole",
              "am_fenrir",
              "bf_emma",
              "am_michael",
              "af_heart",
              "bm_george",
            ]
          : [
              "Vivian",
              "Aiden",
              "Serena",
              "Dylan",
              "Sohee",
              "Eric",
              "Ono_Anna",
              "Ryan",
            ]
        : [
            "en-US-AriaNeural",
            "en-US-AndrewNeural",
            "en-US-JennyNeural",
            "en-US-EricNeural",
            "en-US-MichelleNeural",
            "en-US-BrianNeural",
          ];

  const narratorVoice = voiceMap.Narrator;
  const assigned = new Map<string, string>();
  assigned.set("narrator", narratorVoice);

  // Track voices assigned to non-narrator characters so characters never collide.
  const usedByCharacters = new Set<string>();

  const uniqueSpeakers: string[] = [];
  for (const raw of speakersInOrder) {
    const key = raw.trim().toLowerCase();
    if (!key || key === "narrator") continue;
    if (!uniqueSpeakers.includes(raw.trim())) {
      uniqueSpeakers.push(raw.trim());
    }
  }

  // First pass: reserve explicit VOICE_MAP matches for speakers present in this story.
  for (const speaker of uniqueSpeakers) {
    const key = speaker.toLowerCase();
    const explicit = findExplicitVoice(speaker, voiceMap);
    if (explicit && !usedByCharacters.has(explicit)) {
      assigned.set(key, explicit);
      usedByCharacters.add(explicit);
    }
  }

  // Second pass: assign remaining speakers by gender to the next unused voice.
  const lookupGender = (speaker: string): SpeakerGender => {
    const key = speaker.toLowerCase();
    const explicitGender = characterGenders[key];
    if (explicitGender && explicitGender !== "unknown") return explicitGender;
    return inferGenderFromSpeaker(speaker);
  };

  for (const speaker of uniqueSpeakers) {
    const key = speaker.toLowerCase();
    if (assigned.has(key)) continue;

    const gender = lookupGender(speaker);
    let preferred: readonly string[];
    if (provider === "local" && localQuality === "fast" && (gender === "female" || gender === "male")) {
      const age = inferAgeGroupFromSpeaker(speaker);
      preferred = KOKORO_AGE_GENDER_POOLS[gender][age];
    } else {
      preferred =
        gender === "female"
          ? femalePool
          : gender === "male"
            ? malePool
            : mixedPool;
    }

    // Prefer voices not used by another character AND not identical to Narrator.
    let chosen = preferred.find(
      (v) => !usedByCharacters.has(v) && v !== narratorVoice,
    );
    if (!chosen) {
      chosen = preferred.find((v) => !usedByCharacters.has(v));
    }
    if (!chosen) {
      chosen = mixedPool.find(
        (v) => !usedByCharacters.has(v) && v !== narratorVoice,
      );
    }
    if (!chosen) {
      chosen = mixedPool.find((v) => !usedByCharacters.has(v));
    }
    if (!chosen) {
      // More unique characters than available voices: cycle deterministically.
      chosen = preferred[usedByCharacters.size % preferred.length];
    }

    assigned.set(key, chosen);
    usedByCharacters.add(chosen);
  }

  return (speaker: string) => {
    const key = speaker.trim().toLowerCase();
    if (!key) return narratorVoice;
    return assigned.get(key) ?? narratorVoice;
  };
}

export function resolveVoice(
  speaker: string,
  provider: TtsProvider = TTS_PROVIDER,
): string {
  return createVoiceAssigner(provider, [speaker])(speaker);
}

export function resolveGroqDirection(emotion: Emotion): string | null {
  return GROQ_EMOTION_TAGS[emotion] ?? null;
}

function formatSigned(value: number, unit: "%" | "Hz"): string {
  const rounded = Math.round(value);
  return `${rounded >= 0 ? "+" : ""}${rounded}${unit}`;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

export function computeProsody(
  emotion: Emotion,
  intensity: number,
  pace: Pace,
): { rate: string; pitch: string; volume: string } {
  const safeIntensity = clamp(Number.isFinite(intensity) ? intensity : 0.5, 0, 1);
  const delta = EMOTION_PROSODY_MAP[emotion] ?? EMOTION_PROSODY_MAP.neutral;
  const paceDelta = PACE_RATE_ADJUST_PCT[pace] ?? 0;

  const ratePct = clamp(delta.ratePct * safeIntensity + paceDelta, -40, 50);
  const pitchHz = clamp(delta.pitchHz * safeIntensity, -25, 25);
  const volumePct = clamp(delta.volumePct * safeIntensity, -50, 30);

  return {
    rate: formatSigned(ratePct, "%"),
    pitch: formatSigned(pitchHz, "Hz"),
    volume: formatSigned(volumePct, "%"),
  };
}
