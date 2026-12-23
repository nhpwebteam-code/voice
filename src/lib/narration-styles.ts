import type {
  Emotion,
  NarrationStyleId,
  NarrationStyleSelection,
  SpeakerGender,
} from "@/types/narration";

export interface NarrationStylePreset {
  id: NarrationStyleId;
  label: string;
  icon: string;
  description: string;
  promptTone: string;
  narratorVoice: string;
  defaultSpeed: number;
  pauseMultiplier: number;
  allowedEmotions: readonly Emotion[];
  intensityThreshold: number;
  stripNarrationTags: boolean;
  fastScareLines?: boolean;
}

export interface VoiceOption {
  id: string;
  label: string;
  gender: SpeakerGender;
  sampleLine: string;
}

export const VOICE_OPTIONS: readonly VoiceOption[] = [
  {
    id: "troy",
    label: "Troy",
    gender: "male",
    sampleLine: "The lantern flickered once, and the quiet hall held its breath.",
  },
  {
    id: "hannah",
    label: "Hannah",
    gender: "female",
    sampleLine: "Soft moonlight rested on the quilt as the garden drifted to sleep.",
  },
  {
    id: "diana",
    label: "Diana",
    gender: "female",
    sampleLine: "She paused by the window, remembering every word he had left behind.",
  },
  {
    id: "austin",
    label: "Austin",
    gender: "male",
    sampleLine: "They leaped across the ridge just as the canyon echoed below!",
  },
  {
    id: "daniel",
    label: "Daniel",
    gender: "male",
    sampleLine: "He opened the cupboard, blinked twice, and dropped the teacup.",
  },
  {
    id: "autumn",
    label: "Autumn",
    gender: "female",
    sampleLine: "Every small step forward begins with the courage to start today.",
  },
] as const;

export const NARRATION_STYLES: Record<NarrationStyleId, NarrationStylePreset> = {
  bedtime: {
    id: "bedtime",
    label: "Bedtime",
    icon: "🌙",
    description: "Warm, gentle, and unhurried with comforting pauses.",
    promptTone:
      "Warm, slow, gentle bedtime story for children. Favor happy, tender, and soft whispered emotions. Never use scary, angry, fear, or tense suspense tags.",
    narratorVoice: "hannah",
    defaultSpeed: 0.9,
    pauseMultiplier: 1.35,
    allowedEmotions: ["neutral", "happy", "tender", "whisper", "surprise", "excited"],
    intensityThreshold: 0.35,
    stripNarrationTags: false,
  },
  horror: {
    id: "horror",
    label: "Horror / Thriller",
    icon: "🕯️",
    description: "Hushed tension, longer reveal pauses, sharper scares.",
    promptTone:
      "Slow, hushed horror/thriller tone. Build dread with suspense and whisper tags, use long pauses (1200-1500ms) before reveals, and use fast pace on sudden scare lines.",
    narratorVoice: "onyx",
    defaultSpeed: 0.9,
    pauseMultiplier: 1.45,
    allowedEmotions: [
      "neutral",
      "suspense",
      "fear",
      "whisper",
      "surprise",
      "angry",
      "sad",
    ],
    intensityThreshold: 0.25,
    stripNarrationTags: false,
    fastScareLines: true,
  },
  romance: {
    id: "romance",
    label: "Romance / Drama",
    icon: "💌",
    description: "Soft, expressive, and intimate at a measured pace.",
    promptTone:
      "Soft, tender romance/drama tone. Medium pace with emotional nuance, favoring tender, happy, sad, and whispered moments.",
    narratorVoice: "diana",
    defaultSpeed: 0.98,
    pauseMultiplier: 1.15,
    allowedEmotions: ["neutral", "tender", "happy", "sad", "whisper", "surprise"],
    intensityThreshold: 0.3,
    stripNarrationTags: false,
  },
  adventure: {
    id: "adventure",
    label: "Adventure / Action",
    icon: "🧭",
    description: "Brisk, energetic pacing built for momentum.",
    promptTone:
      "Fast, energetic adventure/action storytelling. Use excited, surprise, suspense, angry, and fear where action peaks, with brisk pacing.",
    narratorVoice: "austin",
    defaultSpeed: 1.08,
    pauseMultiplier: 0.85,
    allowedEmotions: [
      "neutral",
      "excited",
      "angry",
      "surprise",
      "fear",
      "suspense",
      "happy",
    ],
    intensityThreshold: 0.3,
    stripNarrationTags: false,
  },
  comedy: {
    id: "comedy",
    label: "Comedy",
    icon: "😄",
    description: "Light, playful timing with a quick upbeat cadence.",
    promptTone:
      "Light, playful comedy tone. Quicker pace with crisp beats, favoring happy, excited, and surprised reactions.",
    narratorVoice: "puck",
    defaultSpeed: 1.06,
    pauseMultiplier: 0.9,
    allowedEmotions: ["neutral", "happy", "excited", "surprise", "whisper"],
    intensityThreshold: 0.3,
    stripNarrationTags: false,
  },
  motivational: {
    id: "motivational",
    label: "Motivational",
    icon: "✨",
    description: "Confident, warm, and steady with uplifting tone.",
    promptTone:
      "Confident, warm, inspiring tone at a steady pace. Favor neutral, happy, tender, and excited moments that build uplift.",
    narratorVoice: "autumn",
    defaultSpeed: 1.0,
    pauseMultiplier: 1.1,
    allowedEmotions: ["neutral", "happy", "excited", "tender", "surprise"],
    intensityThreshold: 0.35,
    stripNarrationTags: false,
  },
  documentary: {
    id: "documentary",
    label: "Documentary",
    icon: "🎙️",
    description: "Calm, clear, and measured with clean narration.",
    promptTone:
      "Calm, clear, objective documentary tone. Use neutral on narration lines with steady pacing.",
    narratorVoice: "troy",
    defaultSpeed: 1.0,
    pauseMultiplier: 1.0,
    allowedEmotions: ["neutral"],
    intensityThreshold: 0.95,
    stripNarrationTags: true,
  },
};

export const NARRATION_STYLE_LIST: readonly NarrationStylePreset[] = [
  NARRATION_STYLES.bedtime,
  NARRATION_STYLES.horror,
  NARRATION_STYLES.romance,
  NARRATION_STYLES.adventure,
  NARRATION_STYLES.comedy,
  NARRATION_STYLES.motivational,
  NARRATION_STYLES.documentary,
];

export function getNarrationStyle(
  styleId?: NarrationStyleSelection | string | null,
): NarrationStylePreset | null {
  if (styleId && styleId in NARRATION_STYLES) {
    return NARRATION_STYLES[styleId as NarrationStyleId];
  }
  // When no story type is selected, return null so ALL detected emotions stay alive
  // and each story chooses a fitting narrator timbre from its detected mood!
  return null;
}

export function clampEmotionToStyle(
  emotion: Emotion,
  intensity: number,
  speaker: string,
  style: NarrationStylePreset | null,
): Emotion {
  if (!style) return emotion;

  const isNarrator = speaker.trim().toLowerCase() === "narrator";
  if (style.stripNarrationTags && isNarrator) {
    return "neutral";
  }

  if (emotion !== "neutral" && intensity < style.intensityThreshold) {
    return "neutral";
  }

  if (!style.allowedEmotions.includes(emotion)) {
    // Graceful substitution for disallowed tags (e.g. kids bedtime).
    if (style.id === "bedtime") {
      if (emotion === "fear" || emotion === "suspense") return "whisper";
      if (emotion === "sad") return "tender";
      if (emotion === "angry") return "surprise";
    }
    return "neutral";
  }

  return emotion;
}
