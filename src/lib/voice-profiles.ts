import type {
  DialogueStyle,
  DirectionCue,
  Emotion,
  MasteringPreset,
  MicroEmotionLabel,
  Pace,
  SceneAtmospherePreset,
} from "@/types/narration";

export type PitchContour =
  | "neutral"
  | "rising"
  | "falling"
  | "flat-low"
  | "arch"
  | "unstable"
  | "sudden-rise"
  | "gentle-fall"
  | "sarcastic"
  | "breakdown";

export type VocalRegister = "bass" | "baritone" | "tenor" | "alto" | "mezzo" | "soprano";
export type VocalWeight = "light" | "medium" | "heavy";
export type VocalTexture = "smooth" | "breathy" | "gravelly" | "silky" | "crisp";
export type ArticulationStyle = "soft" | "balanced" | "crisp" | "sharp";
export type VoiceTimbre =
  | "dark-velvet"
  | "warm-rich"
  | "crisp-clear"
  | "airy-intimate"
  | "bright-lively"
  | "deep-gravel"
  | "classic-neutral";

/**
 * Persistent voice identity descriptor for each installed Kokoro speaker.
 * Guarantees every character retains a recognizable fundamental frequency,
 * vocal weight, texture, resonance, and register regardless of emotion.
 */
export interface VoiceProfile {
  id: string;
  label: string;
  gender: "male" | "female";
  f0Hz: number;
  pitchRangeSt: number;
  pitchVariation: number; // 0..1 expressiveness multiplier
  timbre: VoiceTimbre;
  resonanceHz: number;
  breathiness: number; // 0..1 baseline subtle airiness
  vocalWeight: VocalWeight;
  vocalTexture: VocalTexture;
  register: VocalRegister;
  articulation: ArticulationStyle;
  pronunciationStyle: "american" | "british";
  rhythmMultiplier: number;
}

export const VOICE_PROFILES: Record<string, VoiceProfile> = {
  am_onyx: {
    id: "am_onyx",
    label: "Onyx (Deep Dark)",
    gender: "male",
    f0Hz: 92,
    pitchRangeSt: 6,
    pitchVariation: 0.72,
    timbre: "dark-velvet",
    resonanceHz: 155,
    breathiness: 0.08,
    vocalWeight: "heavy",
    vocalTexture: "gravelly",
    register: "bass",
    articulation: "balanced",
    pronunciationStyle: "american",
    rhythmMultiplier: 0.94,
  },
  am_fenrir: {
    id: "am_fenrir",
    label: "Fenrir (Intense)",
    gender: "male",
    f0Hz: 102,
    pitchRangeSt: 7,
    pitchVariation: 0.85,
    timbre: "deep-gravel",
    resonanceHz: 175,
    breathiness: 0.06,
    vocalWeight: "heavy",
    vocalTexture: "gravelly",
    register: "baritone",
    articulation: "sharp",
    pronunciationStyle: "american",
    rhythmMultiplier: 1.0,
  },
  bm_george: {
    id: "bm_george",
    label: "George (Classic British)",
    gender: "male",
    f0Hz: 112,
    pitchRangeSt: 6.5,
    pitchVariation: 0.76,
    timbre: "classic-neutral",
    resonanceHz: 195,
    breathiness: 0.05,
    vocalWeight: "medium",
    vocalTexture: "crisp",
    register: "baritone",
    articulation: "crisp",
    pronunciationStyle: "british",
    rhythmMultiplier: 0.99,
  },
  bm_lewis: {
    id: "bm_lewis",
    label: "Lewis (Rich British)",
    gender: "male",
    f0Hz: 108,
    pitchRangeSt: 6,
    pitchVariation: 0.7,
    timbre: "warm-rich",
    resonanceHz: 185,
    breathiness: 0.07,
    vocalWeight: "medium",
    vocalTexture: "smooth",
    register: "baritone",
    articulation: "balanced",
    pronunciationStyle: "british",
    rhythmMultiplier: 0.97,
  },
  bm_daniel: {
    id: "bm_daniel",
    label: "Daniel (Measured British)",
    gender: "male",
    f0Hz: 118,
    pitchRangeSt: 6.5,
    pitchVariation: 0.78,
    timbre: "crisp-clear",
    resonanceHz: 205,
    breathiness: 0.05,
    vocalWeight: "medium",
    vocalTexture: "crisp",
    register: "baritone",
    articulation: "crisp",
    pronunciationStyle: "british",
    rhythmMultiplier: 1.0,
  },
  am_michael: {
    id: "am_michael",
    label: "Michael (Heroic Action)",
    gender: "male",
    f0Hz: 124,
    pitchRangeSt: 8,
    pitchVariation: 0.92,
    timbre: "crisp-clear",
    resonanceHz: 220,
    breathiness: 0.06,
    vocalWeight: "medium",
    vocalTexture: "crisp",
    register: "tenor",
    articulation: "sharp",
    pronunciationStyle: "american",
    rhythmMultiplier: 1.03,
  },
  am_adam: {
    id: "am_adam",
    label: "Adam (Soft Male)",
    gender: "male",
    f0Hz: 132,
    pitchRangeSt: 7,
    pitchVariation: 0.82,
    timbre: "warm-rich",
    resonanceHz: 235,
    breathiness: 0.14,
    vocalWeight: "light",
    vocalTexture: "smooth",
    register: "tenor",
    articulation: "soft",
    pronunciationStyle: "american",
    rhythmMultiplier: 0.97,
  },
  am_eric: {
    id: "am_eric",
    label: "Eric (Conversational)",
    gender: "male",
    f0Hz: 138,
    pitchRangeSt: 7.5,
    pitchVariation: 0.88,
    timbre: "crisp-clear",
    resonanceHz: 245,
    breathiness: 0.08,
    vocalWeight: "medium",
    vocalTexture: "smooth",
    register: "tenor",
    articulation: "balanced",
    pronunciationStyle: "american",
    rhythmMultiplier: 1.01,
  },
  am_puck: {
    id: "am_puck",
    label: "Puck (Playful Comedy)",
    gender: "male",
    f0Hz: 152,
    pitchRangeSt: 9.5,
    pitchVariation: 1.0,
    timbre: "bright-lively",
    resonanceHz: 270,
    breathiness: 0.09,
    vocalWeight: "light",
    vocalTexture: "crisp",
    register: "tenor",
    articulation: "sharp",
    pronunciationStyle: "american",
    rhythmMultiplier: 1.05,
  },
  bf_emma: {
    id: "bf_emma",
    label: "Emma (Soft Drama)",
    gender: "female",
    f0Hz: 190,
    pitchRangeSt: 7.5,
    pitchVariation: 0.86,
    timbre: "warm-rich",
    resonanceHz: 310,
    breathiness: 0.14,
    vocalWeight: "medium",
    vocalTexture: "silky",
    register: "alto",
    articulation: "balanced",
    pronunciationStyle: "british",
    rhythmMultiplier: 0.96,
  },
  bf_lily: {
    id: "bf_lily",
    label: "Lily (Gentle British)",
    gender: "female",
    f0Hz: 204,
    pitchRangeSt: 7,
    pitchVariation: 0.82,
    timbre: "airy-intimate",
    resonanceHz: 330,
    breathiness: 0.16,
    vocalWeight: "light",
    vocalTexture: "breathy",
    register: "mezzo",
    articulation: "soft",
    pronunciationStyle: "british",
    rhythmMultiplier: 0.95,
  },
  bf_alice: {
    id: "bf_alice",
    label: "Alice (Bright British)",
    gender: "female",
    f0Hz: 218,
    pitchRangeSt: 8,
    pitchVariation: 0.9,
    timbre: "bright-lively",
    resonanceHz: 345,
    breathiness: 0.1,
    vocalWeight: "light",
    vocalTexture: "crisp",
    register: "soprano",
    articulation: "crisp",
    pronunciationStyle: "british",
    rhythmMultiplier: 1.02,
  },
  af_heart: {
    id: "af_heart",
    label: "Heart (Warm Storyteller)",
    gender: "female",
    f0Hz: 210,
    pitchRangeSt: 8.5,
    pitchVariation: 0.94,
    timbre: "warm-rich",
    resonanceHz: 325,
    breathiness: 0.15,
    vocalWeight: "medium",
    vocalTexture: "silky",
    register: "mezzo",
    articulation: "balanced",
    pronunciationStyle: "american",
    rhythmMultiplier: 0.98,
  },
  af_nicole: {
    id: "af_nicole",
    label: "Nicole (Intimate Whisper)",
    gender: "female",
    f0Hz: 224,
    pitchRangeSt: 7,
    pitchVariation: 0.8,
    timbre: "airy-intimate",
    resonanceHz: 360,
    breathiness: 0.28,
    vocalWeight: "light",
    vocalTexture: "breathy",
    register: "soprano",
    articulation: "soft",
    pronunciationStyle: "american",
    rhythmMultiplier: 0.93,
  },
  af_bella: {
    id: "af_bella",
    label: "Bella (Bright Expressive)",
    gender: "female",
    f0Hz: 228,
    pitchRangeSt: 9,
    pitchVariation: 0.98,
    timbre: "bright-lively",
    resonanceHz: 355,
    breathiness: 0.11,
    vocalWeight: "light",
    vocalTexture: "smooth",
    register: "soprano",
    articulation: "crisp",
    pronunciationStyle: "american",
    rhythmMultiplier: 1.03,
  },
  af_sarah: {
    id: "af_sarah",
    label: "Sarah (Clear Narrator)",
    gender: "female",
    f0Hz: 202,
    pitchRangeSt: 7.5,
    pitchVariation: 0.84,
    timbre: "crisp-clear",
    resonanceHz: 320,
    breathiness: 0.1,
    vocalWeight: "medium",
    vocalTexture: "smooth",
    register: "mezzo",
    articulation: "crisp",
    pronunciationStyle: "american",
    rhythmMultiplier: 1.0,
  },
};

export function getVoiceProfile(voiceId: string): VoiceProfile {
  const key = voiceId.trim().toLowerCase();
  if (VOICE_PROFILES[key]) return VOICE_PROFILES[key];
  const isFemale = key.startsWith("af_") || key.startsWith("bf_");
  return isFemale ? VOICE_PROFILES.af_heart : VOICE_PROFILES.bm_george;
}

export interface EmotionPerformanceSpec {
  pitchTargetSt: number;
  pitchContour: PitchContour;
  pitchSpanSt: number;
  warmthDb: number;
  bassDb: number;
  trebleDb: number;
  presenceDb: number;
  deessIntensity: number; // 0..1
  compressionRatio: number; // 1.0 = off, up to 4.0
  reverbMix: number; // 0..0.35 subtle room early reflections
  breathinessBoost: number; // 0..0.5
  vibratoHz: number;
  vibratoDepth: number; // 0..0.3
  emphasis: "soft" | "balanced" | "strong" | "sharp";
}

export const EMOTION_PERFORMANCE_SPECS: Record<
  Emotion | "confident",
  EmotionPerformanceSpec
> = {
  neutral: {
    pitchTargetSt: 0,
    pitchContour: "neutral",
    pitchSpanSt: 0.5,
    warmthDb: 0.8,
    bassDb: 0,
    trebleDb: 0,
    presenceDb: 0.6,
    deessIntensity: 0.25,
    compressionRatio: 1.8,
    reverbMix: 0.04,
    breathinessBoost: 0,
    vibratoHz: 0,
    vibratoDepth: 0,
    emphasis: "balanced",
  },
  happy: {
    pitchTargetSt: 1.35,
    pitchContour: "rising",
    pitchSpanSt: 1.6,
    warmthDb: 0.5,
    bassDb: -0.5,
    trebleDb: 2.2,
    presenceDb: 1.6,
    deessIntensity: 0.35,
    compressionRatio: 2.2,
    reverbMix: 0.06,
    breathinessBoost: 0.04,
    vibratoHz: 0,
    vibratoDepth: 0,
    emphasis: "strong",
  },
  sad: {
    pitchTargetSt: -1.65,
    pitchContour: "falling",
    pitchSpanSt: 1.9,
    warmthDb: 2.0,
    bassDb: 1.6,
    trebleDb: -1.8,
    presenceDb: -1.2,
    deessIntensity: 0.2,
    compressionRatio: 1.5,
    reverbMix: 0.1,
    breathinessBoost: 0.14,
    vibratoHz: 0,
    vibratoDepth: 0,
    emphasis: "soft",
  },
  angry: {
    pitchTargetSt: -0.85,
    pitchContour: "arch",
    pitchSpanSt: 2.1,
    warmthDb: -0.4,
    bassDb: 1.4,
    trebleDb: 1.5,
    presenceDb: 3.4,
    deessIntensity: 0.45,
    compressionRatio: 3.6,
    reverbMix: 0.05,
    breathinessBoost: 0,
    vibratoHz: 0,
    vibratoDepth: 0,
    emphasis: "sharp",
  },
  fear: {
    pitchTargetSt: 1.25,
    pitchContour: "unstable",
    pitchSpanSt: 2.3,
    warmthDb: -0.8,
    bassDb: -1.2,
    trebleDb: 1.6,
    presenceDb: 1.2,
    deessIntensity: 0.35,
    compressionRatio: 2.0,
    reverbMix: 0.12,
    breathinessBoost: 0.22,
    vibratoHz: 5.8,
    vibratoDepth: 0.18,
    emphasis: "sharp",
  },
  suspense: {
    pitchTargetSt: -1.9,
    pitchContour: "flat-low",
    pitchSpanSt: 1.1,
    warmthDb: 2.2,
    bassDb: 2.8,
    trebleDb: -2.0,
    presenceDb: 0.4,
    deessIntensity: 0.28,
    compressionRatio: 2.4,
    reverbMix: 0.16,
    breathinessBoost: 0.12,
    vibratoHz: 0,
    vibratoDepth: 0,
    emphasis: "balanced",
  },
  surprise: {
    pitchTargetSt: 1.8,
    pitchContour: "sudden-rise",
    pitchSpanSt: 2.7,
    warmthDb: 0,
    bassDb: -0.8,
    trebleDb: 2.6,
    presenceDb: 2.2,
    deessIntensity: 0.35,
    compressionRatio: 2.6,
    reverbMix: 0.05,
    breathinessBoost: 0.08,
    vibratoHz: 0,
    vibratoDepth: 0,
    emphasis: "sharp",
  },
  tender: {
    pitchTargetSt: -0.45,
    pitchContour: "gentle-fall",
    pitchSpanSt: 1.2,
    warmthDb: 2.6,
    bassDb: 1.8,
    trebleDb: -1.2,
    presenceDb: -0.5,
    deessIntensity: 0.32,
    compressionRatio: 1.7,
    reverbMix: 0.07,
    breathinessBoost: 0.2,
    vibratoHz: 0,
    vibratoDepth: 0,
    emphasis: "soft",
  },
  whisper: {
    pitchTargetSt: -0.2,
    pitchContour: "flat-low",
    pitchSpanSt: 0.7,
    warmthDb: 0.6,
    bassDb: -3.5,
    trebleDb: 1.2,
    presenceDb: 0.5,
    deessIntensity: 0.4,
    compressionRatio: 1.35,
    reverbMix: 0.02,
    breathinessBoost: 0.45,
    vibratoHz: 0,
    vibratoDepth: 0,
    emphasis: "soft",
  },
  excited: {
    pitchTargetSt: 1.65,
    pitchContour: "arch",
    pitchSpanSt: 2.5,
    warmthDb: 0.2,
    bassDb: -0.4,
    trebleDb: 2.8,
    presenceDb: 2.4,
    deessIntensity: 0.38,
    compressionRatio: 2.8,
    reverbMix: 0.06,
    breathinessBoost: 0.04,
    vibratoHz: 0,
    vibratoDepth: 0,
    emphasis: "strong",
  },
  confident: {
    pitchTargetSt: -0.65,
    pitchContour: "neutral",
    pitchSpanSt: 0.8,
    warmthDb: 1.8,
    bassDb: 2.0,
    trebleDb: 0.8,
    presenceDb: 2.0,
    deessIntensity: 0.25,
    compressionRatio: 2.8,
    reverbMix: 0.07,
    breathinessBoost: 0,
    vibratoHz: 0,
    vibratoDepth: 0,
    emphasis: "strong",
  },
};

export interface VoiceDspOverrides {
  /** Independent pitch offset in semitones (-6..+6). */
  pitchSemitones?: number;
  /** Independent speaking rate override multiplier (0.7..1.4). */
  rate?: number;
  /** Independent breathiness level (0..1). */
  breathiness?: number;
  /** Independent warmth adjustment in dB (-6..+6). */
  warmthDb?: number;
  /** Independent bass adjustment in dB (-6..+6). */
  bassDb?: number;
  /** Independent treble adjustment in dB (-6..+6). */
  trebleDb?: number;
  /** Independent subtle reverb wet mix (0..0.4). */
  reverbMix?: number;
  /** Independent stereo pan (-0.6..+0.6, 0 = center). */
  stereoPan?: number;
  /** Independent vocal-tract formant warp (-12..+12 %). */
  formantShiftPct?: number;
  /** Independent vocal tension / effort (0..1). */
  vocalTension?: number;
  /** Independent resonance boost/cut around voice resonanceHz (-4..+6 dB). */
  resonanceGainDb?: number;
  /** Configurable final audio mastering preset. */
  masterPreset?: MasteringPreset;
  /** Trim excess leading/trailing silence per line. */
  trimSilence?: boolean;
  /** Optional preset override (e.g. "confident" in Audition Studio). */
  preset?: Emotion | "confident";
  /** Bypass all emotional/DSP processing for raw Before comparison. */
  rawBypass?: boolean;
}

export interface SentencePerformance {
  voiceId: string;
  emotion: Emotion | "confident";
  intensity: number;
  pitchTargetSt: number;
  pitchVariation: number;
  pitchContour: PitchContour;
  pitchSpanSt: number;
  rate: number;
  volumeDb: number;
  breathiness: number;
  warmthDb: number;
  bassDb: number;
  trebleDb: number;
  presenceDb: number;
  deessIntensity: number;
  compressionRatio: number;
  reverbMix: number;
  stereoPan: number;
  vibratoHz: number;
  vibratoDepth: number;
  emphasis: "soft" | "balanced" | "strong" | "sharp";
  formantPreserve: boolean;
  resonanceHz: number;
  formantShiftPct: number;
  vocalTension: number;
  resonanceGainDb: number;
  secondaryEmotion: Emotion | null;
  microEmotionLabel: MicroEmotionLabel;
  dialogueStyle: DialogueStyle;
  scenePreset: SceneAtmospherePreset;
  trimSilence: boolean;
  rawBypass: boolean;
}

function clamp(v: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, v));
}

function round2(v: number): number {
  return Number(v.toFixed(2));
}

/**
 * Computes consistent stereo panning so the Narrator sits cleanly centered (0.0)
 * while dialogue characters spread gently left/right for cinematic separation.
 */
export function computeCharacterStereoPan(
  speaker: string,
  uniqueCharacters: readonly string[],
): number {
  const clean = speaker.trim().toLowerCase();
  if (!clean || clean === "narrator") return 0;
  const idx = uniqueCharacters.findIndex((c) => c.trim().toLowerCase() === clean);
  if (idx < 0 || uniqueCharacters.length === 1) return 0;
  const slots = [-0.22, 0.22, -0.34, 0.34, -0.14, 0.14];
  return slots[idx % slots.length];
}

/**
 * Computes complete sentence-level voice acting parameters combining:
 * 1) Persistent character VoiceProfile identity
 * 2) Emotion performance specification scaled by intensity
 * 3) Punctuation/dialogue intonation (? rising, ?! shocked peak, ! lift, ... trailing)
 * 4) Emotional continuity smoothing from previous line
 * 5) Independent user VoiceDspOverrides (Audition Studio / custom tuning)
 */
export function computeSentencePerformance(params: {
  voiceId: string;
  speaker: string;
  text: string;
  emotion: Emotion;
  intensity: number;
  pace: Pace;
  baseSpeed: number;
  prevPitchTargetSt?: number;
  stereoPan?: number;
  acting?: DirectionCue | null;
  overrides?: VoiceDspOverrides | null;
}): SentencePerformance {
  const profile = getVoiceProfile(params.voiceId);
  const ov = params.overrides ?? null;
  const acting = params.acting ?? null;

  if (ov?.rawBypass) {
    return {
      voiceId: profile.id,
      emotion: params.emotion,
      intensity: 0,
      pitchTargetSt: 0,
      pitchVariation: 0,
      pitchContour: "neutral",
      pitchSpanSt: 0,
      rate: round2(clamp(ov.rate ?? 1.0, 0.65, 1.45)),
      volumeDb: 0,
      breathiness: 0,
      warmthDb: 0,
      bassDb: 0,
      trebleDb: 0,
      presenceDb: 0,
      deessIntensity: 0,
      compressionRatio: 1.0,
      reverbMix: 0,
      stereoPan: 0,
      vibratoHz: 0,
      vibratoDepth: 0,
      emphasis: "balanced",
      formantPreserve: false,
      resonanceHz: profile.resonanceHz,
      formantShiftPct: 0,
      vocalTension: 0,
      resonanceGainDb: 0,
      secondaryEmotion: null,
      microEmotionLabel: "pure",
      dialogueStyle: "normal",
      scenePreset: "neutral",
      trimSilence: false,
      rawBypass: true,
    };
  }

  const effectiveEmotion: Emotion | "confident" = ov?.preset ?? params.emotion;
  const baseSpec =
    EMOTION_PERFORMANCE_SPECS[effectiveEmotion] ??
    EMOTION_PERFORMANCE_SPECS.neutral;
  const secondaryEmotion: Emotion | null =
    !ov?.preset && acting?.microEmotion.secondary && acting.microEmotion.secondary !== effectiveEmotion
      ? acting.microEmotion.secondary
      : null;
  const secSpec = secondaryEmotion ? EMOTION_PERFORMANCE_SPECS[secondaryEmotion] : null;
  // Blend 22% of secondary micro-emotion so nuanced states (e.g. happy hiding sadness) truly come through!
  const spec: EmotionPerformanceSpec = secSpec
    ? {
        ...baseSpec,
        pitchTargetSt: baseSpec.pitchTargetSt * 0.78 + secSpec.pitchTargetSt * 0.22,
        warmthDb: baseSpec.warmthDb * 0.78 + secSpec.warmthDb * 0.22,
        bassDb: baseSpec.bassDb * 0.78 + secSpec.bassDb * 0.22,
        trebleDb: baseSpec.trebleDb * 0.78 + secSpec.trebleDb * 0.22,
        presenceDb: baseSpec.presenceDb * 0.78 + secSpec.presenceDb * 0.22,
        breathinessBoost: Math.max(baseSpec.breathinessBoost, secSpec.breathinessBoost * 0.65),
        vibratoHz: baseSpec.vibratoHz || secSpec.vibratoHz,
        vibratoDepth: Math.max(baseSpec.vibratoDepth, secSpec.vibratoDepth * 0.55),
      }
    : baseSpec;
  const k = clamp(Number.isFinite(params.intensity) ? params.intensity : 0.5, 0, 1);

  const trimmed = params.text.trim();
  const isQuestion = /\?["'”’)\]]*$/.test(trimmed);
  const isShockQuestion = /\?!|!\?/.test(trimmed);
  const isExclamation = /!["'”’)\]]*$/.test(trimmed) && !isShockQuestion;
  const isEllipsis = /(\.{3}|…)["'”’)\]]*$/.test(trimmed);
  const isDialogue = /[“”"]/.test(trimmed);
  const dialogueStyle: DialogueStyle = acting?.dialogueAct.style ?? "normal";

  // Determine sentence intonation contour (dialogue act & punctuation override neutral).
  let pitchContour: PitchContour = spec.pitchContour;
  let pitchSpanSt = spec.pitchSpanSt * k * profile.pitchVariation;
  if (dialogueStyle === "sarcastic") {
    pitchContour = "sarcastic";
    pitchSpanSt = Math.max(pitchSpanSt, 2.2 * profile.pitchVariation);
  } else if (dialogueStyle === "breakdown") {
    pitchContour = "breakdown";
    pitchSpanSt = Math.max(pitchSpanSt, 2.0 * profile.pitchVariation);
  } else if (isShockQuestion) {
    pitchContour = "sudden-rise";
    pitchSpanSt = Math.max(pitchSpanSt, 2.4 * profile.pitchVariation);
  } else if (isQuestion) {
    pitchContour = "rising";
    pitchSpanSt = Math.max(pitchSpanSt, 2.1 * profile.pitchVariation);
  } else if (isEllipsis && effectiveEmotion !== "excited" && effectiveEmotion !== "happy") {
    pitchContour = effectiveEmotion === "suspense" ? "flat-low" : "gentle-fall";
    pitchSpanSt = Math.max(pitchSpanSt, 1.15);
  } else if (isExclamation && effectiveEmotion === "neutral") {
    pitchContour = "arch";
    pitchSpanSt = Math.max(pitchSpanSt, 1.4);
  }

  // Clamp pitch shift inside character's safe natural identity range so they never lose identity.
  const maxIdentityShift = Math.max(2.2, profile.pitchRangeSt * 0.48);
  let basePitchSt = spec.pitchTargetSt * k + (acting?.microEmotion.pitchBiasSt ?? 0) * 0.6;
  if (isDialogue && effectiveEmotion === "neutral") {
    // Natural gentle conversational lift for dialogue vs narration.
    basePitchSt += 0.25;
  }

  // Smooth continuity with previous line (blend 18% only when gap is large and not a shock leap).
  if (
    params.prevPitchTargetSt !== undefined &&
    !isShockQuestion &&
    effectiveEmotion !== "surprise" &&
    Math.abs(basePitchSt - params.prevPitchTargetSt) > 2.2
  ) {
    basePitchSt = basePitchSt * 0.84 + params.prevPitchTargetSt * 0.16;
  }

  basePitchSt = clamp(basePitchSt, -maxIdentityShift, maxIdentityShift);
  // Independent user pitch adjustment stacks cleanly on top (clamped to ±6 st).
  const pitchTargetSt = round2(clamp(basePitchSt + (ov?.pitchSemitones ?? 0), -6, 6));

  // Volume scaled calmly (keeps whisper audible on phone/laptop speakers).
  const rawVolMap: Record<Emotion | "confident", number> = {
    neutral: 0,
    happy: 1.8,
    sad: -2.2,
    angry: 2.8,
    fear: -0.4,
    suspense: -1.4,
    surprise: 1.9,
    tender: -1.4,
    whisper: -8.5,
    excited: 2.2,
    confident: 1.6,
  };
  const volumeDb = round2((rawVolMap[effectiveEmotion] ?? 0) * k);

  const breathiness = round2(
    clamp(
      ov?.breathiness !== undefined
        ? ov.breathiness
        : profile.breathiness * 0.35 + spec.breathinessBoost * k,
      0,
      1,
    ),
  );

  const warmthDb = round2(clamp(spec.warmthDb * k + (ov?.warmthDb ?? 0), -6, 6));
  const bassDb = round2(clamp(spec.bassDb * k + (ov?.bassDb ?? 0), -6, 6));
  const trebleDb = round2(clamp(spec.trebleDb * k + (ov?.trebleDb ?? 0), -6, 6));
  const presenceDb = round2(clamp(spec.presenceDb * k, -4, 5));
  const sceneReverb = acting?.sceneAtmosphere.reverbMix;
  const defaultReverb = sceneReverb !== undefined
    ? spec.reverbMix * 0.45 + sceneReverb * 0.55
    : spec.reverbMix * (0.4 + 0.6 * k);
  const reverbMix = round2(
    clamp(ov?.reverbMix !== undefined ? ov.reverbMix : defaultReverb, 0, 0.4),
  );
  const stereoPan = round2(
    clamp(ov?.stereoPan !== undefined ? ov.stereoPan : params.stereoPan ?? 0, -0.6, 0.6),
  );
  const formantShiftPct = round2(
    clamp(ov?.formantShiftPct !== undefined ? ov.formantShiftPct : acting?.formantShiftPct ?? 0, -12, 12),
  );
  const vocalTension = round2(
    clamp(
      ov?.vocalTension !== undefined
        ? ov.vocalTension
        : acting?.vocalTension ??
            (dialogueStyle === "shout"
              ? 0.9
              : effectiveEmotion === "angry"
                ? 0.78
                : effectiveEmotion === "fear"
                  ? 0.68
                  : effectiveEmotion === "suspense"
                    ? 0.52
                    : 0.18),
      0,
      1,
    ),
  );
  const resonanceGainDb = round2(
    clamp(ov?.resonanceGainDb ?? (effectiveEmotion === "confident" ? 1.5 : 0), -4, 6),
  );
  const microRateBias = ov?.rate ? 1 : acting?.microEmotion.rateBias ?? 1;
  const volumeAdjShout = dialogueStyle === "shout" ? 1.4 : 0;

  return {
    voiceId: profile.id,
    emotion: effectiveEmotion,
    intensity: round2(k),
    pitchTargetSt,
    pitchVariation: round2(profile.pitchVariation),
    pitchContour,
    pitchSpanSt: round2(clamp(pitchSpanSt, 0, 3.2)),
    rate: round2(clamp((ov?.rate ?? params.baseSpeed) * (ov?.rate ? 1 : profile.rhythmMultiplier) * microRateBias, 0.66, 1.45)),
    volumeDb: round2(clamp(volumeDb + volumeAdjShout, -8, 4.5)),
    breathiness,
    warmthDb,
    bassDb,
    trebleDb,
    presenceDb,
    deessIntensity: round2(spec.deessIntensity),
    compressionRatio: round2(1 + (spec.compressionRatio - 1) * Math.max(0.45, k)),
    reverbMix,
    stereoPan,
    vibratoHz:
      dialogueStyle === "breakdown"
        ? 5.6
        : k >= 0.45
          ? spec.vibratoHz
          : 0,
    vibratoDepth:
      dialogueStyle === "breakdown"
        ? round2(0.14 * Math.max(0.6, k))
        : k >= 0.45
          ? round2(spec.vibratoDepth * k)
          : 0,
    emphasis: spec.emphasis,
    formantPreserve: true,
    resonanceHz: profile.resonanceHz,
    formantShiftPct,
    vocalTension,
    resonanceGainDb,
    secondaryEmotion,
    microEmotionLabel: acting?.microEmotion.label ?? "pure",
    dialogueStyle,
    scenePreset: acting?.sceneAtmosphere.preset ?? "neutral",
    trimSilence: ov?.trimSilence ?? acting?.trimSilence ?? true,
    rawBypass: false,
  };
}
