import { mapSceneToAmbienceId } from "@/lib/ambience-config";
import type { StoryMood } from "@/lib/emotion-detector";
import { getVoiceProfile } from "@/lib/voice-profiles";
import type {
  CharacterEntry,
  CharacterFingerprint,
  DialogueActMeta,
  DialogueStyle,
  DirectionCue,
  Emotion,
  EmotionTransition,
  MicroEmotionBlend,
  MicroEmotionLabel,
  NarrationLine,
  PauseKind,
  PausePlan,
  SceneAtmosphereMeta,
  SpeakerGender,
} from "@/types/narration";

function clamp(v: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, v));
}

function round2(v: number): number {
  return Number(v.toFixed(2));
}

// ---------------------------------------------------------------------------
// 1. Character Identity Lock (persistent fingerprint across chapters)
// ---------------------------------------------------------------------------

export function buildCharacterFingerprint(
  speaker: string,
  voiceId: string,
  gender: SpeakerGender,
  locked = true,
): CharacterFingerprint {
  const profile = getVoiceProfile(voiceId);
  const v = voiceId.trim().toLowerCase();
  const isFemale =
    gender === "female" || v.startsWith("af_") || v.startsWith("bf_");

  let breathFormantScale = isFemale ? 1.24 : 0.94;
  let breathBaseHumHz = isFemale ? 185 : 98;
  if (v.includes("onyx") || v.includes("fenrir")) {
    breathFormantScale = 0.84;
    breathBaseHumHz = 82;
  } else if (v.includes("george") || v.includes("lewis")) {
    breathFormantScale = 0.92;
    breathBaseHumHz = 96;
  } else if (v.includes("puck") || v.includes("adam")) {
    breathFormantScale = 1.03;
    breathBaseHumHz = 118;
  } else if (v.includes("nicole")) {
    breathFormantScale = 1.3;
    breathBaseHumHz = 198;
  } else if (v.includes("emma") || v.includes("lily")) {
    breathFormantScale = 1.18;
    breathBaseHumHz = 172;
  }

  return {
    speaker: speaker.trim(),
    voiceId: profile.id,
    gender: profile.gender,
    baseF0Hz: profile.f0Hz,
    pitchRangeSt: profile.pitchRangeSt,
    timbre: profile.timbre,
    resonanceHz: profile.resonanceHz,
    accent: profile.pronunciationStyle,
    rhythmMultiplier: profile.rhythmMultiplier,
    articulation: profile.articulation,
    vocalWeight: profile.vocalWeight,
    breathFormantScale,
    breathBaseHumHz,
    locked,
  };
}

// ---------------------------------------------------------------------------
// 2. Micro-Emotion Detection (primary + secondary blend + transition)
// ---------------------------------------------------------------------------

interface MicroPattern {
  label: MicroEmotionLabel;
  primary: Emotion;
  secondary: Emotion;
  regex: RegExp;
  confidence: number;
  tension: number;
  pitchBiasSt: number;
  rateBias: number;
  vocalDirection: string;
  requirePrevIn?: readonly Emotion[];
}

const MICRO_PATTERNS: readonly MicroPattern[] = [
  {
    label: "bittersweet",
    primary: "happy",
    secondary: "sad",
    regex:
      /\b(?:smil(?:ed|ing)|laugh(?:ed|ing)|happy|glad)\b.{0,45}\b(?:tears?|sad|goodbye|farewell|miss|alone|hurt|leaving|gone|empty|last time)\b|\b(?:tears?|sad|goodbye|hurt)\b.{0,45}\b(?:smil(?:ed|ing)|warm|happy|glad|sweet)\b|\bbittersweet\b/i,
    confidence: 0.86,
    tension: 0.32,
    pitchBiasSt: -0.35,
    rateBias: 0.94,
    vocalDirection: "warm smiling tone tinged with quiet ache and softer falling tail",
  },
  {
    label: "brave_mask",
    primary: "neutral",
    secondary: "fear",
    regex:
      /\b(?:i'?m (?:fine|okay|not scared|not afraid)|don'?t worry|nothing to worry|i can handle it|stay calm|be brave)\b/i,
    confidence: 0.82,
    tension: 0.58,
    pitchBiasSt: 0.3,
    rateBias: 1.03,
    vocalDirection: "steady surface confidence hiding restrained tightness and slight pitch tremor",
    requirePrevIn: ["fear", "suspense", "sad", "surprise"],
  },
  {
    label: "bitter_anger",
    primary: "angry",
    secondary: "sad",
    regex:
      /\b(?:how could you|you promised|i trusted you|after everything|always let me down|never cared|expected better|disappoint(?:ed|ment)|betray(?:ed|al))\b/i,
    confidence: 0.88,
    tension: 0.72,
    pitchBiasSt: -0.5,
    rateBias: 0.98,
    vocalDirection: "controlled sharp projection carrying disappointed heaviness underneath",
  },
  {
    label: "nervous_laughter",
    primary: "happy",
    secondary: "fear",
    regex:
      /\b(?:ha ?ha+|nervous(?:ly)? laugh|forced (?:a )?laugh|awkward(?:ly)? laugh|chuckle(?:d)? nervously|laughed uneasily|it'?s probably nothing)\b/i,
    confidence: 0.85,
    tension: 0.55,
    pitchBiasSt: 0.85,
    rateBias: 1.08,
    vocalDirection: "tight quick airy brightness with uneasy upward edge",
  },
  {
    label: "suppressed_crying",
    primary: "sad",
    secondary: "whisper",
    regex:
      /\b(?:swallowed hard|blinked back tears|held back tears|holding back tears|voice cracked|voice broke|choked back|tried not to cry|lump in (?:his|her|my|their) throat|barely whispered|through tears)\b/i,
    confidence: 0.9,
    tension: 0.68,
    pitchBiasSt: -0.85,
    rateBias: 0.86,
    vocalDirection: "fragile hushed delivery with trembling low energy and restrained sob breaks",
  },
  {
    label: "sarcastic",
    primary: "angry",
    secondary: "happy",
    regex:
      /\b(?:oh,? (?:wonderful|great|brilliant|fantastic|perfect)|yeah,? right|sure you did|just great|thanks a lot|what a surprise|genius idea|clever move|real smart)\b/i,
    confidence: 0.84,
    tension: 0.42,
    pitchBiasSt: 0.45,
    rateBias: 0.95,
    vocalDirection: "dry elongated emphasis with wry mock-rising wave and crisp articulation",
  },
  {
    label: "protective_fear",
    primary: "tender",
    secondary: "fear",
    regex:
      /\b(?:please (?:don'?t leave|stay safe|come back)|i (?:can'?t|won'?t) lose you|hold my hand|stay close|i love you.{0,30}(?:scared|afraid|danger|never|lose)|don'?t let go)\b/i,
    confidence: 0.87,
    tension: 0.56,
    pitchBiasSt: 0.15,
    rateBias: 0.92,
    vocalDirection: "intimate warm closeness laced with urgent fragile tension",
  },
  {
    label: "relief",
    primary: "tender",
    secondary: "happy",
    regex:
      /\b(?:finally\.{0,3}|it'?s over|we'?re safe|you'?re safe|thank god|thank goodness|at last|can breathe again|you made it)\b/i,
    confidence: 0.86,
    tension: 0.14,
    pitchBiasSt: -0.25,
    rateBias: 0.92,
    vocalDirection: "released shoulders, warm breathy exhale, gently settling cadence",
    requirePrevIn: ["fear", "suspense", "angry", "surprise", "sad"],
  },
  {
    label: "uncertain",
    primary: "neutral",
    secondary: "suspense",
    regex:
      /\b(?:maybe|perhaps|i don'?t know|not sure|could it be|i think\.\.\.|might be|i wonder if|are you sure)\b/i,
    confidence: 0.78,
    tension: 0.34,
    pitchBiasSt: 0.35,
    rateBias: 0.94,
    vocalDirection: "softly tentative phrasing with gentle trailing upward question inflection",
  },
  {
    label: "hesitation",
    primary: "neutral",
    secondary: "sad",
    regex:
      /(?:\b([a-z]{1,6})\.\.\.\s*\1\b|\bwait\.\.\.|\bwell\.\.\.|\bi\.\.\.\s*i\b|\bum\b|\buh\b|—\s*[a-z])/i,
    confidence: 0.76,
    tension: 0.4,
    pitchBiasSt: 0.0,
    rateBias: 0.9,
    vocalDirection: "hesitant broken rhythm with brief held breath before continuing",
  },
];

function computeTransition(
  prevEmotion: Emotion | undefined,
  prevIntensity: number,
  currEmotion: Emotion,
  currIntensity: number,
): EmotionTransition {
  if (!prevEmotion) return "hold";
  if (prevEmotion === currEmotion) {
    const delta = currIntensity - prevIntensity;
    if (delta >= 0.18) return "escalate";
    if (delta <= -0.18) return "soften";
    return "hold";
  }
  const highArousal = new Set<Emotion>(["angry", "fear", "excited", "surprise"]);
  const lowArousal = new Set<Emotion>(["sad", "tender", "whisper", "suspense", "neutral"]);
  if (highArousal.has(prevEmotion) && lowArousal.has(currEmotion)) {
    return currEmotion === "tender" || currEmotion === "happy" ? "release" : "drop";
  }
  if (lowArousal.has(prevEmotion) && highArousal.has(currEmotion)) {
    return "escalate";
  }
  return "pivot";
}

function defaultVocalDirection(emotion: Emotion, intensity: number): string {
  const lvl = intensity >= 0.75 ? "strong" : intensity >= 0.45 ? "measured" : "subtle";
  const map: Record<Emotion, string> = {
    neutral: "clear natural storytelling cadence",
    happy: `${lvl} bright energy with lifted conversational pitch`,
    sad: `${lvl} lower warmth, softer projection, trailing fall`,
    angry: `${lvl} forward projection, crisp consonants, firm tension`,
    fear: `${lvl} unsteady pitch, brisk restrained breath`,
    suspense: `${lvl} hushed low register, taut controlled timing`,
    surprise: `${lvl} sudden pitch lift and crisp attack`,
    tender: `${lvl} intimate warmth, soft breathy phrasing`,
    whisper: `${lvl} quiet airy close-mic tone`,
    excited: `${lvl} brisk rhythmic bounce with wide pitch arc`,
  };
  return map[emotion];
}

export function detectMicroEmotion(
  line: Pick<NarrationLine, "text" | "emotion" | "intensity">,
  prevLine?: Pick<NarrationLine, "text" | "emotion" | "intensity"> | null,
): MicroEmotionBlend {
  const text = line.text.trim();
  const baseIntensity = clamp(line.intensity, 0.2, 1.0);
  const transition = computeTransition(
    prevLine?.emotion,
    prevLine?.intensity ?? 0.4,
    line.emotion,
    baseIntensity,
  );

  for (const p of MICRO_PATTERNS) {
    if (p.requirePrevIn && (!prevLine || !p.requirePrevIn.includes(prevLine.emotion))) {
      // Allow "finally... it's over" and "i'm not scared" even without previous line when wording is explicit.
      if (p.label !== "relief" && !(p.label === "brave_mask" && /not scared|not afraid/i.test(text))) {
        continue;
      }
    }
    if (p.regex.test(text)) {
      return {
        primary: p.primary === "neutral" && line.emotion !== "neutral" ? line.emotion : p.primary,
        secondary: p.secondary,
        label: p.label,
        intensity: round2(Math.max(baseIntensity, 0.62)),
        confidence: p.confidence,
        transition,
        vocalDirection: p.vocalDirection,
        tension: p.tension,
        pitchBiasSt: p.pitchBiasSt,
        rateBias: p.rateBias,
      };
    }
  }

  // Fallback contextual secondary blend (e.g., sad line immediately following suspense).
  const secondary: Emotion | null =
    prevLine && prevLine.emotion !== line.emotion && baseIntensity >= 0.5 && line.emotion !== "neutral"
      ? prevLine.emotion
      : null;

  const tensionMap: Record<Emotion, number> = {
    neutral: 0.12,
    happy: 0.18,
    tender: 0.1,
    whisper: 0.25,
    sad: 0.34,
    suspense: 0.52,
    surprise: 0.56,
    excited: 0.48,
    fear: 0.72,
    angry: 0.78,
  };

  return {
    primary: line.emotion,
    secondary,
    label: "pure",
    intensity: round2(baseIntensity),
    confidence: 0.74,
    transition,
    vocalDirection: defaultVocalDirection(line.emotion, baseIntensity),
    tension: round2(tensionMap[line.emotion] * (0.6 + 0.4 * baseIntensity)),
    pitchBiasSt: 0,
    rateBias: 1.0,
  };
}

// ---------------------------------------------------------------------------
// 3. Advanced Dialogue Acting
// ---------------------------------------------------------------------------

export function analyzeDialogueAct(
  line: Pick<NarrationLine, "speaker" | "text" | "emotion" | "intensity">,
  micro: MicroEmotionBlend,
  characters: readonly CharacterEntry[],
  prevLine?: Pick<NarrationLine, "speaker" | "text" | "emotion"> | null,
  nextLine?: Pick<NarrationLine, "speaker" | "text"> | null,
): DialogueActMeta {
  const speaker = line.speaker.trim();
  const text = line.text.trim();
  const isNarrator = speaker.toLowerCase() === "narrator";
  const prevEndedInterrupted = Boolean(prevLine && /(?:—|--|-)\s*["'”’)]*$/.test(prevLine.text.trim()));
  const startsInterrupt = /^(?:["'“‘]?\s*(?:wait—|no,\s*stop|stop—|listen—|shut up|don'?t—))/i.test(text);
  const isInterruption = !isNarrator && (prevEndedInterrupted || startsInterrupt);

  let addressedTo: string | null = null;
  if (!isNarrator) {
    // Check explicit vocative inside dialogue.
    for (const ch of characters) {
      if (ch.name.toLowerCase() === speaker.toLowerCase()) continue;
      const escaped = ch.name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      if (new RegExp(`\\b${escaped}\\b`, "i").test(text)) {
        addressedTo = ch.name;
        break;
      }
      if (ch.aliases?.some((a) => new RegExp(`\\b${a.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`, "i").test(text))) {
        addressedTo = ch.name;
        break;
      }
    }
    // Conversational fallback: replying to previous distinct speaker.
    if (!addressedTo && prevLine && prevLine.speaker.toLowerCase() !== "narrator" && prevLine.speaker.toLowerCase() !== speaker.toLowerCase()) {
      addressedTo = prevLine.speaker;
    } else if (!addressedTo && nextLine && nextLine.speaker.toLowerCase() !== "narrator" && nextLine.speaker.toLowerCase() !== speaker.toLowerCase()) {
      addressedTo = nextLine.speaker;
    }
  }

  let style: DialogueStyle = "normal";
  if (micro.label === "sarcastic") {
    style = "sarcastic";
  } else if (micro.label === "suppressed_crying" || (line.emotion === "sad" && line.intensity >= 0.84)) {
    style = "breakdown";
  } else if (isInterruption) {
    style = "interruption";
  } else if (line.emotion === "whisper" || /\b(?:shh+|don'?t make a sound|quietly)\b/i.test(text)) {
    style = "whisper";
  } else if (
    (line.emotion === "angry" && line.intensity >= 0.72) ||
    /\b(?:stop!|get out|run!|help!|enough!)\b/i.test(text) ||
    (/[A-Z]{4,}/.test(text) && /!/.test(text))
  ) {
    style = "shout";
  } else if (line.emotion === "happy" || micro.label === "nervous_laughter" || /\b(?:joke|teas|wink|funny|silly)\b/i.test(text)) {
    style = "playful";
  } else if (line.emotion === "suspense" || line.emotion === "sad" || /\b(?:listen to me|promise me|the truth is)\b/i.test(text)) {
    style = "serious";
  }

  const relationshipCue =
    /\b(?:dad|father|mom|mother|daughter|son|sister|brother)\b/i.test(text)
      ? "family"
      : /\b(?:my love|darling|honey|sweetheart|beloved)\b/i.test(text)
        ? "intimate"
        : /\b(?:sir|madam|captain|lord|king|queen|boss)\b/i.test(text)
          ? "formal"
          : null;

  return { addressedTo, style, isInterruption, relationshipCue };
}

// ---------------------------------------------------------------------------
// 4. Cinematic Pause Intelligence
// ---------------------------------------------------------------------------

const CHAPTER_RE = /^(?:chapter|part|book|prologue|epilogue)\b/i;
const SCENE_SHIFT_RE =
  /^(?:meanwhile|later that (?:night|evening|morning|day)|the next (?:morning|day|night)|hours later|years later|days later|miles away|outside in the|back at the)\b/i;
const DRAMATIC_REVEAL_RE =
  /^(?:suddenly|then|and then|at that moment|in that instant)\b|\b(?:it was him|it was her|he was dead|she was dead|nobody was there|the door swung open|nothing was left)\b/i;

export function computeCinematicPause(params: {
  line: Pick<NarrationLine, "text" | "emotion" | "intensity" | "pause_after_ms" | "speaker">;
  nextLine?: Pick<NarrationLine, "text" | "emotion" | "speaker"> | null;
  dialogueAct: DialogueActMeta;
  micro: MicroEmotionBlend;
  stylePauseMult: number;
}): { pausePlan: PausePlan; chapterTransition: boolean } {
  const text = params.line.text.trim();
  const nextText = params.nextLine?.text.trim() ?? "";
  const isChapter = CHAPTER_RE.test(text) || CHAPTER_RE.test(nextText);

  let kind: PauseKind = "conversational";
  let ms = params.line.pause_after_ms > 0 ? params.line.pause_after_ms : 400;
  let reason = "Natural sentence cadence";

  if (CHAPTER_RE.test(text) || CHAPTER_RE.test(nextText)) {
    kind = "chapter_transition";
    ms = CHAPTER_RE.test(text) ? 1400 : 1950;
    reason = "Intentional chapter boundary silence";
  } else if (params.nextLine && SCENE_SHIFT_RE.test(nextText)) {
    kind = "scene_transition";
    ms = 1480;
    reason = "Scene time/location transition";
  } else if (/(?:—|--)\s*["'”’)]*$/.test(text) && params.nextLine && params.nextLine.speaker !== params.line.speaker) {
    kind = "interruption";
    ms = 85;
    reason = "Dialogue interruption cut-in";
  } else if (DRAMATIC_REVEAL_RE.test(text) || (params.line.emotion === "surprise" && params.line.intensity >= 0.8)) {
    kind = "dramatic";
    ms = Math.max(1050, Math.round(1250 * Math.min(1.25, params.stylePauseMult)));
    reason = "Dramatic beat / revelation hold";
  } else if (
    params.line.emotion === "suspense" ||
    params.micro.label === "suppressed_crying" ||
    params.micro.label === "bittersweet" ||
    params.micro.label === "relief" ||
    /(\.{3}|…)["'”’)]*$/.test(text)
  ) {
    kind = "emotional";
    ms = Math.max(780, Math.round(920 * Math.min(1.3, params.stylePauseMult)));
    reason = "Emotional resonance / hesitation tail";
  } else if (text.length < 48 && /,$/.test(text)) {
    kind = "micro";
    ms = 180;
    reason = "Short clause micro-pause";
  } else if (params.nextLine && params.line.speaker !== params.nextLine.speaker) {
    kind = "conversational";
    ms = params.dialogueAct.style === "shout" ? 260 : 380;
    reason = "Natural speaker handoff";
  } else {
    ms = Math.round(clamp(ms * params.stylePauseMult, 240, 1400));
  }

  return {
    pausePlan: {
      kind,
      ms: Math.round(clamp(ms, 60, 2200)),
      reason,
    },
    chapterTransition: isChapter,
  };
}

// ---------------------------------------------------------------------------
// 5. Scene-Aware Audio Engine
// ---------------------------------------------------------------------------

export function detectSceneAtmosphere(
  text: string,
  explicitScene?: string | null,
  storyMood: StoryMood = "neutral",
): SceneAtmosphereMeta {
  const combined = `${explicitScene ?? ""} ${text}`.toLowerCase();
  const mappedAmbience = mapSceneToAmbienceId(combined);

  if (/\b(?:bedroom|bedtime|lullaby|quilt|pillow|sleep|moonlight|cradle|nursery)\b/.test(combined)) {
    return {
      preset: "bedroom_quiet",
      reverbMix: 0.04,
      lowpassHz: 6200,
      ambienceId: mappedAmbience ?? "calm_pad",
      maxAmbienceDb: -22,
    };
  }
  if (/\b(?:horror|crypt|basement|attic|shadow|corridor|blood|ghost|demon|creak|darkness|haunted)\b/.test(combined) || storyMood === "dark") {
    return {
      preset: "horror_dark",
      reverbMix: 0.14,
      lowpassHz: 4900,
      ambienceId: mappedAmbience ?? "tense_drone",
      maxAmbienceDb: -20,
    };
  }
  if (/\b(?:rain|storm|thunder|drizzle|wet window|downpour)\b/.test(combined)) {
    return {
      preset: "rain_emotional",
      reverbMix: 0.1,
      lowpassHz: 5400,
      ambienceId: "rain",
      maxAmbienceDb: -21,
    };
  }
  if (/\b(?:battle|bridge|explosion|sprint|chase|escape|arrow|sword|crash|canyon|fight)\b/.test(combined) || storyMood === "action") {
    return {
      preset: "action",
      reverbMix: 0.07,
      lowpassHz: 0,
      ambienceId: mappedAmbience ?? "wind",
      maxAmbienceDb: -22,
    };
  }
  if (/\b(?:love|embrace|kiss|darling|wedding|heartbeat|candle|softly smiled)\b/.test(combined) || storyMood === "soft") {
    return {
      preset: "romantic",
      reverbMix: 0.08,
      lowpassHz: 5900,
      ambienceId: mappedAmbience ?? "soft_piano",
      maxAmbienceDb: -23,
    };
  }
  if (/\b(?:cathedral|hall|castle|palace|mountain|valley|cliff|ocean|kingdom|vast|echoed)\b/.test(combined)) {
    return {
      preset: "cinematic_large",
      reverbMix: 0.18,
      lowpassHz: 0,
      ambienceId: mappedAmbience,
      maxAmbienceDb: -20,
    };
  }
  if (/\b(?:whisper|secret|murmur|close to (?:his|her) ear|held (?:his|her) hand|quiet room)\b/.test(combined)) {
    return {
      preset: "intimate",
      reverbMix: 0.02,
      lowpassHz: 5600,
      ambienceId: mappedAmbience,
      maxAmbienceDb: -25,
    };
  }

  return {
    preset: "neutral",
    reverbMix: 0.05,
    lowpassHz: 0,
    ambienceId: mappedAmbience,
    maxAmbienceDb: -22,
  };
}

// ---------------------------------------------------------------------------
// 6. Voice Director Orchestrator (never modifies story text!)
// ---------------------------------------------------------------------------

export function directStoryPerformance<T extends NarrationLine>(
  lines: T[],
  options: {
    characters?: readonly CharacterEntry[];
    storyMood?: StoryMood;
    stylePauseMultiplier?: number;
  } = {},
): T[] {
  const characters = options.characters ?? [];
  const storyMood = options.storyMood ?? "neutral";
  const stylePauseMult = options.stylePauseMultiplier ?? 1.0;

  return lines.map((line, idx) => {
    const prevLine = idx > 0 ? lines[idx - 1] : null;
    const nextLine = idx + 1 < lines.length ? lines[idx + 1] : null;

    const microEmotion = detectMicroEmotion(line, prevLine);
    const dialogueAct = analyzeDialogueAct(line, microEmotion, characters, prevLine, nextLine);
    const { pausePlan, chapterTransition } = computeCinematicPause({
      line,
      nextLine,
      dialogueAct,
      micro: microEmotion,
      stylePauseMult,
    });
    const sceneAtmosphere = detectSceneAtmosphere(
      line.text,
      line.scene,
      storyMood,
    );

    const formantShiftPct =
      dialogueAct.style === "shout"
        ? 1.5
        : dialogueAct.style === "whisper"
          ? -1.2
          : dialogueAct.style === "breakdown"
            ? -2.0
            : sceneAtmosphere.preset === "horror_dark" && line.speaker.toLowerCase() === "narrator"
              ? -2.5
              : 0;

    const deliveryBits = [
      microEmotion.vocalDirection,
      dialogueAct.style !== "normal" ? `act:${dialogueAct.style}` : "",
      dialogueAct.addressedTo ? `to:${dialogueAct.addressedTo}` : "",
      sceneAtmosphere.preset !== "neutral" ? `scene:${sceneAtmosphere.preset}` : "",
      `transition:${microEmotion.transition}`,
    ].filter(Boolean);

    const acting: DirectionCue = {
      microEmotion,
      dialogueAct,
      pausePlan,
      sceneAtmosphere,
      deliveryInstructions: deliveryBits.join(" · "),
      vocalTension: microEmotion.tension,
      formantShiftPct,
      chapterTransition,
      trimSilence: true,
    };

    return {
      ...line,
      pause_after_ms: pausePlan.ms,
      ...(sceneAtmosphere.ambienceId && !line.ambienceId
        ? { ambienceId: sceneAtmosphere.ambienceId }
        : {}),
      acting,
    };
  });
}
