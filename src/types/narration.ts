export const EMOTIONS = [
  "neutral",
  "happy",
  "sad",
  "angry",
  "fear",
  "surprise",
  "whisper",
  "suspense",
  "excited",
  "tender",
] as const;

export type Emotion = (typeof EMOTIONS)[number];
export type Pace = "slow" | "normal" | "fast";
export type TtsProvider = "local" | "edge" | "groq-orpheus";
export type LocalTtsQuality = "fast" | "expressive";
export type LocalTtsEngine = "qwen" | "chatterbox" | "kokoro";
export type CustomVoiceScope = "narrator" | "all";
export type SpeakerGender = "female" | "male" | "unknown";

export const NARRATION_STYLE_IDS = [
  "bedtime",
  "horror",
  "romance",
  "adventure",
  "comedy",
  "motivational",
  "documentary",
] as const;

export type NarrationStyleId = (typeof NARRATION_STYLE_IDS)[number];
export type NarrationStyleSelection = NarrationStyleId | null;

export const FEEDBACK_ISSUES = [
  "wrong_emotion",
  "wrong_voice",
  "mispronounced",
  "too_fast_slow",
  "other",
] as const;

export type FeedbackIssue = (typeof FEEDBACK_ISSUES)[number];

export const FEEDBACK_ISSUE_LABELS: Record<FeedbackIssue, string> = {
  wrong_emotion: "Wrong emotion",
  wrong_voice: "Wrong voice",
  mispronounced: "Mispronounced",
  too_fast_slow: "Too fast / slow",
  other: "Other",
};

export interface FeedbackEntry {
  id: string;
  user_id?: string | null;
  book_id?: string | null;
  line_id: number;
  issue: FeedbackIssue;
  note?: string;
  line_text?: string;
  speaker?: string;
  emotion?: string;
  created_at: string;
}

export interface CharacterEntry {
  name: string;
  gender: SpeakerGender;
  aliases?: string[];
}

export const BREATH_EVENT_TYPES = [
  "sharp_gasp",
  "soft_gasp",
  "fearful_gasp",
  "silent_gasp",
  "restrained_gasp",
  "strained_inhale",
  "shaky_breath",
  "suppressed_sob",
  "nervous_breath",
  "exhausted_breath",
  "soft_exhale",
  "exhale",
  "inhale",
  "sigh",
  "suspense_breath",
] as const;

export type BreathEventType = (typeof BREATH_EVENT_TYPES)[number];
export type BreathPosition = "before" | "after";

export interface BreathEvent {
  type: BreathEventType;
  intensity: number;
  duration_ms: number;
  position: BreathPosition;
  reason: string;
  confidence: number;
}

export type MicroEmotionLabel =
  | "pure"
  | "bittersweet"
  | "brave_mask"
  | "bitter_anger"
  | "nervous_laughter"
  | "suppressed_crying"
  | "hesitation"
  | "sarcastic"
  | "uncertain"
  | "relief"
  | "protective_fear";

export type EmotionTransition =
  | "hold"
  | "soften"
  | "escalate"
  | "drop"
  | "pivot"
  | "release";

export interface MicroEmotionBlend {
  primary: Emotion;
  secondary: Emotion | null;
  label: MicroEmotionLabel;
  intensity: number;
  confidence: number;
  transition: EmotionTransition;
  vocalDirection: string;
  tension: number; // 0..1
  pitchBiasSt: number;
  rateBias: number;
}

export type DialogueStyle =
  | "normal"
  | "whisper"
  | "shout"
  | "sarcastic"
  | "playful"
  | "serious"
  | "breakdown"
  | "interruption";

export interface DialogueActMeta {
  addressedTo: string | null;
  style: DialogueStyle;
  isInterruption: boolean;
  relationshipCue: string | null;
}

export type PauseKind =
  | "micro"
  | "conversational"
  | "emotional"
  | "dramatic"
  | "interruption"
  | "scene_transition"
  | "chapter_transition";

export interface PausePlan {
  kind: PauseKind;
  ms: number;
  reason: string;
}

export type SceneAtmospherePreset =
  | "bedroom_quiet"
  | "horror_dark"
  | "rain_emotional"
  | "action"
  | "romantic"
  | "cinematic_large"
  | "intimate"
  | "neutral";

export interface SceneAtmosphereMeta {
  preset: SceneAtmospherePreset;
  reverbMix: number;
  lowpassHz: number;
  ambienceId: string | null;
  maxAmbienceDb: number;
}

export interface CharacterFingerprint {
  speaker: string;
  voiceId: string;
  gender: SpeakerGender;
  baseF0Hz: number;
  pitchRangeSt: number;
  timbre: string;
  resonanceHz: number;
  accent: "american" | "british";
  rhythmMultiplier: number;
  articulation: string;
  vocalWeight: string;
  breathFormantScale: number;
  breathBaseHumHz: number;
  locked: boolean;
}

export type MasteringPreset =
  | "audiobook"
  | "cinema"
  | "intimate"
  | "broadcast"
  | "raw";

export interface MasteringReport {
  preset: MasteringPreset;
  targetLufs: number;
  peakLimitDb: number;
  highpassHz: number;
  deessEnabled: boolean;
  breathBalanceFactor: number;
  silenceTrimmed: boolean;
  crossfadeMs: number;
  chapterConsistent: boolean;
  noiseFloorManaged: boolean;
}

export interface DirectionCue {
  microEmotion: MicroEmotionBlend;
  dialogueAct: DialogueActMeta;
  pausePlan: PausePlan;
  sceneAtmosphere: SceneAtmosphereMeta;
  deliveryInstructions: string;
  vocalTension: number;
  formantShiftPct: number;
  chapterTransition: boolean;
  trimSilence: boolean;
}

export interface NarrationLine {
  id: number;
  speaker: string;
  text: string;
  emotion: Emotion;
  intensity: number;
  pace: Pace;
  pause_after_ms: number;
  scene?: string | null;
  ambienceId?: string | null;
  breath_events?: BreathEvent[];
  acting?: DirectionCue;
}

export interface PdfWordBox {
  text: string;
  /** Percentages (0..100) of page width/height so zoom & resize stay exact. */
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface PdfRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface PdfLayoutLine {
  page: number;
  text: string;
  words: PdfWordBox[];
  bbox: PdfRect;
}

export interface PdfPageAsset {
  page: number;
  width: number;
  height: number;
  imageUrl: string;
  text?: string;
  avgConfidence?: number;
  lowConfidence?: boolean;
  paragraphs?: PdfRect[];
  ready?: boolean;
  renderMs?: number;
  ocrMs?: number;
}

export interface PdfPageTiming {
  page: number;
  renderMs: number;
  ocrMs: number;
  avgConfidence?: number;
  lowConfidence?: boolean;
  fromCache?: boolean;
}

export interface PdfDocumentLayout {
  docId: string;
  filename: string;
  pageCount: number;
  isDigital: boolean;
  sourceType?: "pdf-digital" | "pdf-scanned" | "photo";
  pages: PdfPageAsset[];
  lines: PdfLayoutLine[];
  pageTimings?: PdfPageTiming[];
  fromCache?: boolean;
}

export interface LinePageMapping {
  page: number;
  boxes: PdfRect[];
  union: PdfRect;
  /** Matched individual word boxes (%) for smooth word-by-word highlighting. */
  words?: PdfWordBox[];
}

export interface LinePerformanceMeta {
  voiceId: string;
  emotion: Emotion | "confident";
  intensity: number;
  pitchTargetSt: number;
  pitchVariation: number;
  pitchContour:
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
  formantShiftPct?: number;
  vocalTension?: number;
  resonanceGainDb?: number;
  secondaryEmotion?: Emotion | null;
  microEmotionLabel?: MicroEmotionLabel;
  dialogueStyle?: DialogueStyle;
  scenePreset?: SceneAtmospherePreset;
  trimSilence?: boolean;
  rawBypass: boolean;
}

export interface SpokenLine extends NarrationLine {
  provider: TtsProvider;
  voice: string;
  rate?: string;
  pitch?: string;
  volume?: string;
  direction?: string | null;
  instruct?: string | null;
  quality?: LocalTtsQuality;
  engine?: LocalTtsEngine;
  exaggeration?: number;
  cloned?: boolean;
  cloneFallback?: boolean;
  cloneEmotionNote?: string | null;
  performance?: LinePerformanceMeta;
  page?: number;
  highlight?: LinePageMapping[];
  start_time: number;
  end_time: number;
  breath_audio_ms?: number;
  cached: boolean;
  skipped?: boolean;
}

export interface SpeakResponse {
  provider: TtsProvider;
  audio_url: string;
  total_duration_ms: number;
  cached_count: number;
  generated_count: number;
  breath_events_count?: number;
  stereo?: boolean;
  character_fingerprints?: Record<string, CharacterFingerprint>;
  mastering_report?: MasteringReport;
  lines: SpokenLine[];
  cloneFallbackNotice?: string | null;
  cloneEmotionNote?: string | null;
}
