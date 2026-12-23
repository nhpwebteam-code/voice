import type { Emotion, Pace, SpeakerGender } from "@/types/narration";

/**
 * Tunable Kokoro emotion presets (values represent full effect at intensity = 1.0).
 * Scaled linearly by each line's intensity (0 to 1) before calling Kokoro + ffmpeg.
 * These settings apply ONLY to the Kokoro engine — Qwen3-TTS and Chatterbox are unaffected.
 */
export interface KokoroEmotionPreset {
  /** Base speaking speed multiplier passed to Kokoro's `speed` parameter. */
  speed: number;
  /** Pitch shift in semitones applied by ffmpeg (negative = lower, positive = higher). */
  pitchSemitones: number;
  /** Volume adjustment in dB applied by ffmpeg. */
  volumeDb: number;
  /** Pause multiplier applied to `pause_after_ms`. */
  pauseMultiplier: number;
  /** High-pass filter cutoff in Hz (used for whisper). */
  highpassHz?: number;
  /** Low-pass filter cutoff in Hz (warms/darkens sad, tender, suspense, whisper). */
  lowpassHz?: number;
  /** Warm low-end shelf boost in dB around 180 Hz (gives dark/soft voice rich body). */
  bassBoostDb?: number;
  /** Presence/bite EQ boost in dB around 2400 Hz (gives angry lines punch). */
  presenceBoostDb?: number;
  /** Airy treble lift in dB around 4000 Hz (brightens happy/excited/surprise). */
  trebleBoostDb?: number;
  /** Subtle amplitude tremolo Hz (gives intense fear a slight trembling voice). */
  tremoloHz?: number;
  /** Subtle amplitude tremolo depth (0..0.3). */
  tremoloDepth?: number;
  /** Amplitude of subtle breathy pink noise mixed under whisper lines (0..0.05). */
  breathyNoiseAmp?: number;
  /** Append a trailing "..." to speech text (never changes displayed text). */
  trailingEllipsis?: boolean;
  /** Insert subtle pauses after commas for sad/tender/suspense speech shaping. */
  softCommaPauses?: boolean;
  /** Insert commas between short phrases for breathless fear delivery. */
  addBreathyCommas?: boolean;
  /** Optional softer voice swap used ONLY when emotion === "whisper". */
  useWhisperVoice?: boolean;
}

export const KOKORO_EMOTION_PRESETS: Record<Emotion, KokoroEmotionPreset> = {
  neutral: {
    speed: 1.0,
    pitchSemitones: 0,
    volumeDb: 0,
    pauseMultiplier: 1.0,
  },
  sad: {
    speed: 0.8,
    pitchSemitones: -1.6,
    volumeDb: -2.5,
    pauseMultiplier: 1.48,
    lowpassHz: 4500,
    bassBoostDb: 1.8,
    trailingEllipsis: true,
    softCommaPauses: true,
  },
  fear: {
    speed: 1.14,
    pitchSemitones: 1.3,
    volumeDb: -0.5,
    pauseMultiplier: 0.72,
    tremoloHz: 5.5,
    tremoloDepth: 0.14,
    addBreathyCommas: true,
  },
  angry: {
    speed: 1.12,
    pitchSemitones: -0.9,
    volumeDb: 3.0,
    pauseMultiplier: 0.72,
    presenceBoostDb: 3.2,
  },
  excited: {
    speed: 1.17,
    pitchSemitones: 1.6,
    volumeDb: 2.5,
    pauseMultiplier: 0.82,
    trebleBoostDb: 2.5,
  },
  happy: {
    speed: 1.11,
    pitchSemitones: 1.3,
    volumeDb: 2.0,
    pauseMultiplier: 0.92,
    trebleBoostDb: 2.0,
  },
  whisper: {
    speed: 0.9,
    pitchSemitones: -0.2,
    volumeDb: -7.5, // Audible on phone/laptop speakers while unmistakably hushed
    pauseMultiplier: 1.25,
    highpassHz: 380,
    lowpassHz: 5200,
    breathyNoiseAmp: 0.014,
    useWhisperVoice: true,
  },
  suspense: {
    speed: 0.84,
    pitchSemitones: -1.8, // Deep brooding tone so dark lines clearly contrast neutral/soft
    volumeDb: -1.5,
    pauseMultiplier: 1.6,
    lowpassHz: 4800,
    bassBoostDb: 2.5,
    softCommaPauses: true,
  },
  tender: {
    speed: 0.87,
    pitchSemitones: -0.5,
    volumeDb: -1.5,
    pauseMultiplier: 1.3,
    lowpassHz: 5600,
    bassBoostDb: 2.0,
    softCommaPauses: true,
  },
  surprise: {
    speed: 1.14,
    pitchSemitones: 1.7,
    volumeDb: 2.0,
    pauseMultiplier: 0.88,
    trebleBoostDb: 2.2,
  },
};

// Softer voices used only for whisper lines.
export const KOKORO_WHISPER_VOICES = {
  female: "af_nicole",
  male: "am_adam",
} as const;

export type KokoroAgeGroup = "young" | "adult" | "elder";

export const KOKORO_AGE_GENDER_POOLS: Record<
  "female" | "male",
  Record<KokoroAgeGroup, readonly string[]>
> = {
  female: {
    young: ["af_bella", "af_heart", "af_sarah", "bf_alice"],
    adult: ["af_heart", "bf_emma", "af_bella", "af_nicole", "af_sarah", "bf_isabella"],
    elder: ["bf_emma", "bf_lily", "af_sarah", "af_nicole"],
  },
  male: {
    young: ["am_puck", "am_adam", "am_eric", "am_michael"],
    adult: ["am_michael", "am_onyx", "am_fenrir", "am_adam", "am_eric", "bm_daniel", "bm_george"],
    elder: ["bm_george", "am_onyx", "bm_lewis", "am_fenrir"],
  },
};

const YOUNG_ROLE_RE =
  /\b(boy|girl|child|kid|daughter|son|baby|toddler|little|young|student|sister|brother|ammu|raju|prince|princess)\b/i;
const ELDER_ROLE_RE =
  /\b(grandfather|grandpa|grandmother|grandma|granny|nana|elder|old man|old woman|old lady|uncle|aunt|wise|wizard|king|queen|narrator)\b/i;

export function inferAgeGroupFromSpeaker(speaker: string): KokoroAgeGroup {
  const clean = speaker.trim();
  if (!clean) return "adult";
  if (ELDER_ROLE_RE.test(clean)) return "elder";
  if (YOUNG_ROLE_RE.test(clean)) return "young";
  return "adult";
}

export function pickKokoroWhisperVoice(
  currentVoice: string,
  gender: SpeakerGender,
): string {
  const isFemale =
    gender === "female" ||
    currentVoice.startsWith("af_") ||
    currentVoice.startsWith("bf_");
  return isFemale ? KOKORO_WHISPER_VOICES.female : KOKORO_WHISPER_VOICES.male;
}

const PACE_SPEED_DELTA: Record<Pace, number> = {
  slow: -0.07,
  normal: 0,
  fast: 0.09,
};

function clamp(v: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, v));
}

export interface ComputedKokoroSettings {
  speed: number;
  pitchSemitones: number;
  volumeDb: number;
  pauseMultiplier: number;
  highpassHz: number;
  lowpassHz: number;
  bassBoostDb: number;
  presenceBoostDb: number;
  trebleBoostDb: number;
  tremoloHz: number;
  tremoloDepth: number;
  breathyNoiseAmp: number;
  useWhisperVoice: boolean;
}

/**
 * Computes scaled Kokoro parameters by combining:
 * emotion preset * intensity + pace + story-type style multipliers + exclamation boost.
 */
export function computeKokoroEmotionSettings(params: {
  emotion: Emotion;
  intensity: number;
  pace: Pace;
  styleDefaultSpeed?: number;
  stylePauseMultiplier?: number;
  rawText?: string;
}): ComputedKokoroSettings {
  const preset =
    KOKORO_EMOTION_PRESETS[params.emotion] ?? KOKORO_EMOTION_PRESETS.neutral;
  const k = clamp(Number.isFinite(params.intensity) ? params.intensity : 0.5, 0, 1);

  const styleSpeed = params.styleDefaultSpeed ?? 1.0;
  const stylePause = params.stylePauseMultiplier ?? 1.0;
  const paceDelta = PACE_SPEED_DELTA[params.pace] ?? 0;
  const hasExclamation = Boolean(params.rawText && /!/.test(params.rawText));
  const exclBoost = hasExclamation ? 0.04 : 0;

  // Interpolate every preset knob from neutral -> preset based on intensity `k`.
  const emotionSpeed = 1 + (preset.speed - 1) * k;
  const speed = clamp(
    Number((emotionSpeed * styleSpeed + paceDelta + exclBoost).toFixed(3)),
    0.66,
    1.45,
  );
  const pitchSemitones = Number((preset.pitchSemitones * k).toFixed(2));
  const volumeDb = Number((preset.volumeDb * k).toFixed(2));
  const pauseMultiplier = Number(
    clamp((1 + (preset.pauseMultiplier - 1) * k) * stylePause, 0.55, 2.5).toFixed(2),
  );
  const highpassHz =
    preset.highpassHz && k > 0.1
      ? Math.round(preset.highpassHz * Math.min(1, 0.55 + k * 0.45))
      : 0;
  const lowpassHz =
    preset.lowpassHz && k > 0.15
      ? Math.round(preset.lowpassHz + (10000 - preset.lowpassHz) * (1 - k) * 0.45)
      : 0;
  const bassBoostDb =
    preset.bassBoostDb && k > 0.1 ? Number((preset.bassBoostDb * k).toFixed(2)) : 0;
  const presenceBoostDb =
    preset.presenceBoostDb && k > 0.1
      ? Number((preset.presenceBoostDb * k).toFixed(2))
      : 0;
  const trebleBoostDb =
    preset.trebleBoostDb && k > 0.1
      ? Number((preset.trebleBoostDb * k).toFixed(2))
      : 0;
  const tremoloHz = preset.tremoloHz && k >= 0.45 ? preset.tremoloHz : 0;
  const tremoloDepth =
    preset.tremoloDepth && k >= 0.45
      ? Number((preset.tremoloDepth * k).toFixed(3))
      : 0;
  const breathyNoiseAmp =
    preset.breathyNoiseAmp && k > 0.1
      ? Number((preset.breathyNoiseAmp * k).toFixed(4))
      : 0;

  return {
    speed,
    pitchSemitones,
    volumeDb,
    pauseMultiplier,
    highpassHz,
    lowpassHz,
    bassBoostDb,
    presenceBoostDb,
    trebleBoostDb,
    tremoloHz,
    tremoloDepth,
    breathyNoiseAmp,
    useWhisperVoice: Boolean(preset.useWhisperVoice && k >= 0.35),
  };
}

/**
 * Shapes text ONLY for Kokoro speech synthesis — NEVER modifies displayed text.
 * - Keeps "?" so Kokoro preserves rising intonation.
 * - Adds trailing "..." for sad lines (scaled when intensity >= 0.3).
 * - Adds soft pauses after commas for sad/tender/suspense lines.
 * - Adds light breathy commas between short phrases for high-intensity fear lines.
 */
export function shapeTextForKokoroSpeech(
  text: string,
  emotion: Emotion,
  intensity: number,
): string {
  const preset =
    KOKORO_EMOTION_PRESETS[emotion] ?? KOKORO_EMOTION_PRESETS.neutral;
  const k = clamp(Number.isFinite(intensity) ? intensity : 0.5, 0, 1);
  let shaped = text.trim();
  if (!shaped) return shaped;

  if (preset.softCommaPauses && k >= 0.35) {
    // Gentle breath pause cue after commas while keeping punctuation natural.
    shaped = shaped.replace(/,\s+(?!\.)/g, ", ... ");
  }

  if (preset.addBreathyCommas && k >= 0.45) {
    const words = shaped.split(/\s+/);
    if (words.length >= 6 && !/[,;—]/.test(shaped)) {
      const rebuilt: string[] = [];
      let sinceBreak = 0;
      for (let i = 0; i < words.length; i++) {
        rebuilt.push(words[i]);
        sinceBreak += 1;
        if (sinceBreak >= 3 && i < words.length - 2 && !/[,.!?;:]$/.test(words[i])) {
          rebuilt[rebuilt.length - 1] = `${words[i]},`;
          sinceBreak = 0;
        }
      }
      shaped = rebuilt.join(" ");
    }
  }

  if (preset.trailingEllipsis && k >= 0.3) {
    if (!/(\.{3}|…|[?!]["'”’)\]]*)$/.test(shaped)) {
      shaped = shaped.replace(/\.+$/, "").trimEnd() + "...";
    }
  }

  return shaped;
}
