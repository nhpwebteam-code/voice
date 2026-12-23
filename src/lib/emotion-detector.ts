import type { Emotion, Pace } from "@/types/narration";

export type StoryMood = "dark" | "soft" | "sad" | "action" | "comedy" | "neutral";

export interface DetectedEmotion {
  emotion: Emotion;
  intensity: number;
  pace: Pace;
  pauseHintMs?: number;
  score: number;
}

interface EmotionRule {
  emotion: Emotion;
  patterns: ReadonlyArray<{ regex: RegExp; weight: number }>;
  baseIntensity: number;
  pace: Pace;
  pauseHintMs?: number;
}

/**
 * Weighted lexical & punctuation rules for English storytelling emotion detection.
 * Used in two places:
 *  1) Reliable fallback whenever the local LLM is offline or skips a line.
 *  2) Safety net to rescue flat "neutral" LLM output on clearly emotional lines.
 */
const EMOTION_RULES: readonly EmotionRule[] = [
  {
    emotion: "whisper",
    baseIntensity: 0.72,
    pace: "slow",
    pauseHintMs: 750,
    patterns: [
      { regex: /\b(?:whisper(?:ed|s|ing)?|murmur(?:ed|s|ing)?|hush(?:ed)?|under (?:his|her|their) breath|barely audible|quiet voice|softly said|breathed)\b/i, weight: 4.5 },
      { regex: /\b(?:don'?t make a sound|be quiet|shh+|keep your voice down|listen closely|secret)\b/i, weight: 2.8 },
    ],
  },
  {
    emotion: "fear",
    baseIntensity: 0.78,
    pace: "fast",
    pauseHintMs: 550,
    patterns: [
      { regex: /\b(?:terrif(?:ied|ying)|horrif(?:ied|ying)|petrif(?:ied|ying)|panic(?:ked|king)?|scream(?:ed|s|ing)?|shriek(?:ed|s|ing)?|nightmare|monster|demon|ghost|haunt(?:ed|ing)?|blood|corpse|dead body|grave(?:yard)?|knife|murder|kill(?:ed|ing)?)\b/i, weight: 3.6 },
      { regex: /\b(?:afraid|scared|frighten(?:ed|ing)?|trembl(?:ed|es|ing)?|shiver(?:ed|s|ing)?|heartbeat|pounding heart|frozen in fear|froze|choked|gasped in terror|run for|trapped|helpless|no escape|pale|dread)\b/i, weight: 2.6 },
    ],
  },
  {
    emotion: "suspense",
    baseIntensity: 0.72,
    pace: "slow",
    pauseHintMs: 1150,
    patterns: [
      { regex: /\b(?:darkness|pitch[- ]black|shadow(?:s|y)?|creak(?:ed|s|ing)?|footstep(?:s)?|eerie|sinister|ominous|unseen|watching|lurk(?:ed|s|ing)?|corridor|basement|attic|fog|mist|midnight|grave|curse(?:d)?|hollow|flicker(?:ed|ing)?)\b/i, weight: 2.8 },
      { regex: /\b(?:dark(?:er|est)?|night|silence|silent|still(?:ness)?|quiet(?:ly)?|cold|chill(?:y|ing)?|wind|howl(?:ed|ing)?|storm|thunder|lightning|rain|locked|door|slowly|suddenly|then|behind (?:him|her|them)|turned around|held (?:his|her|their) breath|something moved|nobody was there|alone in the)\b/i, weight: 1.6 },
    ],
  },
  {
    emotion: "angry",
    baseIntensity: 0.78,
    pace: "fast",
    pauseHintMs: 420,
    patterns: [
      { regex: /\b(?:furious|enraged|livid|rage|anger|angry|snarl(?:ed|ing)?|growl(?:ed|ing)?|slam(?:med|ming)?|bellow(?:ed|ing)?|roar(?:ed|ing)?|cursed|betray(?:ed|al)?|hate(?:d|s)?|screamed at|bark(?:ed|ing)?)\b/i, weight: 3.2 },
      { regex: /\b(?:shout(?:ed|s|ing)?|yell(?:ed|s|ing)?|snap(?:ped|ping)?|glar(?:ed|ing)?|fists|greedy|fool|idiot|stop!|get out|enough!|shut up|how dare)\b/i, weight: 2.1 },
    ],
  },
  {
    emotion: "sad",
    baseIntensity: 0.72,
    pace: "slow",
    pauseHintMs: 950,
    patterns: [
      { regex: /\b(?:sob(?:bed|s|bing)?|weep(?:ing)?|wept|tears?|crying|cried|heartbreak|heartbroken|grief|mourn(?:ed|ing)?|lonely|loneliness|funeral|goodbye|farewell|lost (?:his|her|their|everything)|never came back|empty)\b/i, weight: 3.2 },
      { regex: /\b(?:sad(?:ly|ness)?|sorry|regret|broken|sigh(?:ed|ing)?|hurt|pain|hungry|cold and alone|missed|poor|disappointed|faded|fell in|dropped|ashamed|quietly wept|heavy heart)\b/i, weight: 1.7 },
    ],
  },
  {
    emotion: "tender",
    baseIntensity: 0.68,
    pace: "slow",
    pauseHintMs: 800,
    patterns: [
      { regex: /\b(?:gentle|gently|tender(?:ly)?|loving(?:ly)?|lullaby|cradle|embrace(?:d)?|hug(?:ged|ging)?|kiss(?:ed)?|cuddle(?:d)?|cozy|comfort(?:ed|ing)?|tucked in|sweet dreams|moonlight|sleep peacefully|drifted to sleep|beloved|cherish(?:ed)?)\b/i, weight: 3.0 },
      { regex: /\b(?:warm(?:th|ly)?|soft(?:ly)?|calm(?:ly)?|peace(?:ful|fully)?|kind(?:ly|ness)?|love(?:d|s)?|heart|smile(?:d)? softly|held (?:his|her|their) hand|quietly smiled|safe|home|quilt|breeze|starlight|garden)\b/i, weight: 1.55 },
    ],
  },
  {
    emotion: "excited",
    baseIntensity: 0.78,
    pace: "fast",
    pauseHintMs: 420,
    patterns: [
      { regex: /\b(?:thrill(?:ed|ing)?|excit(?:ed|ing|ement)|exclaim(?:ed|ing)?|cheer(?:ed|ing|ful)?|leap(?:ed|t)?|burst|race(?:d|ing)?|victory|won|celebrat(?:ed|ing|ion)|hurray|hooray|amazing|incredible|unbelievable|finally!|can'?t wait)\b/i, weight: 2.9 },
      { regex: /\b(?:ran fast|rushed|jumped|danced|shouted with joy|eyes lit up|bright|wonderful|magical|adventure|treasure|found a)\b/i, weight: 1.8 },
    ],
  },
  {
    emotion: "happy",
    baseIntensity: 0.68,
    pace: "normal",
    pauseHintMs: 520,
    patterns: [
      { regex: /\b(?:laugh(?:ed|s|ing|ter)?|giggl(?:ed|es|ing)?|chuckl(?:ed|ing)?|grin(?:ned|ning)?|joy(?:ful|fully)?|happy|happily|delight(?:ed|ful)?|glad|merry|playful(?:ly)?|funny|silly|joke|teapot|teacup)\b/i, weight: 2.8 },
      { regex: /\b(?:smil(?:ed|es|ing)?|sunny|bright morning|cheer|good news|thank(?:ed|ful)|pleased|enjoy(?:ed)?|fun|friend(?:s)?|candy|feast|gift|birthday)\b/i, weight: 1.6 },
    ],
  },
  {
    emotion: "surprise",
    baseIntensity: 0.76,
    pace: "fast",
    pauseHintMs: 650,
    patterns: [
      { regex: /\b(?:gasp(?:ed|s|ing)?|shock(?:ed|ing)?|stunned|astonish(?:ed|ing)?|startl(?:ed|ing)?|couldn'?t believe|wide[- ]eyed|jaw dropped|blinks? twice|blinked twice|unexpected|suddenly appeared|to (?:his|her|their) surprise|what\?)\b/i, weight: 3.1 },
      { regex: /\b(?:discovered|realized|stared|reflection|disappeared|vanished|whoa|oh!|wait—|what is that)\b/i, weight: 1.5 },
    ],
  },
];

const DARK_MOOD_RE =
  /\b(?:dark\w*|night|shadow\w*|creak\w*|footstep\w*|eerie|sinister|horror|ghost|demon|monster|blood|scream\w*|shriek\w*|terrified|afraid|scared|dread|haunt\w*|curse\w*|grave\w*|corridor|basement|midnight|whisper\w*|chill\w*|howl\w*|storm|thunder|death|dead|kill\w*|knife|murder|panic\w*|danger\w*|trap\w*|flicker\w*|locked|nobody was there|behind him|behind her|silence|silent)\b/gi;

const SOFT_MOOD_RE =
  /\b(?:gentle|gently|tender\w*|warm\w*|soft\w*|cozy|lullaby|cradle|moonlight|starlight|quilt|sleep\w*|dream\w*|peace\w*|calm\w*|comfort\w*|love\w*|hug\w*|kiss\w*|smile\w*|sweet|kind\w*|garden|breeze|flowers|butterfly|bedtime|cuddle|safe|home|beloved|whispered softly|morning light|sunlight)\b/gi;

const SAD_MOOD_RE =
  /\b(?:sad\w*|cry|cried|crying|sob\w*|tear\w*|weep\w*|wept|heartbreak|heartbroken|lonely|alone|lost|grief|farewell|goodbye|funeral|miss(?:ed|ing)?|empty|pain|hurt|regret|sorry|broken)\b/gi;

const ACTION_MOOD_RE =
  /\b(?:run|ran|sprint\w*|chase\w*|fight\w*|battle|sword|dragon|canyon|ridge|leap\w*|jump\w*|explode\w*|explosion|crash\w*|rescue|hero|escape\w*|danger|mission|ship|captain|arrow|fire|race\w*|roar\w*|thunder)\b/gi;

const COMEDY_MOOD_RE =
  /\b(?:laugh\w*|giggl\w*|chuckl\w*|funny|silly|joke|prank|clumsy|dropped the|slipped|bumped|blushed|goofy|absurd|hilarious|teacup|banana|monkey|trick|giggle|winked|teased)\b/gi;

/**
 * Analyzes a single narration/dialogue segment using weighted lexical + punctuation cues.
 * Returns null only when the line genuinely has neutral phrasing.
 */
export function detectLineEmotion(
  text: string,
  prevEmotion?: Emotion,
): DetectedEmotion | null {
  const clean = text.trim();
  if (!clean) return null;

  let best: DetectedEmotion | null = null;

  for (const rule of EMOTION_RULES) {
    let score = 0;
    for (const p of rule.patterns) {
      const m = clean.match(new RegExp(p.regex.source, `${p.regex.flags.replace("g", "")}g`));
      if (m) {
        score += m.length * p.weight;
      }
    }
    if (score <= 0) continue;

    // Slight continuity nudge so consecutive lines in a dark/soft scene stay cohesive.
    if (prevEmotion && prevEmotion === rule.emotion) {
      score += 0.4;
    }

    const exclCount = (clean.match(/!/g) ?? []).length;
    if (exclCount > 0 && (rule.emotion === "excited" || rule.emotion === "angry" || rule.emotion === "fear" || rule.emotion === "surprise" || rule.emotion === "happy")) {
      score += Math.min(1.5, exclCount * 0.6);
    }

    const hasEllipsis = /\.{3}|…/.test(clean);
    if (hasEllipsis && (rule.emotion === "suspense" || rule.emotion === "sad" || rule.emotion === "whisper" || rule.emotion === "tender")) {
      score += 0.7;
    }

    const intensity = Math.min(
      0.96,
      Math.max(0.45, Number((rule.baseIntensity + Math.min(0.24, (score - 1.5) * 0.06)).toFixed(2))),
    );

    if (!best || score > best.score) {
      best = {
        emotion: rule.emotion,
        intensity,
        pace: rule.pace,
        ...(rule.pauseHintMs ? { pauseHintMs: rule.pauseHintMs } : {}),
        score,
      };
    }
  }

  // Require a meaningful cue so plain factual lines stay naturally neutral.
  if (best && best.score >= 1.45) {
    return best;
  }

  // Standalone exclamation or suspenseful ellipsis cue.
  if (/!["'”’)\]]*$/.test(clean)) {
    return {
      emotion: "excited",
      intensity: 0.66,
      pace: "fast",
      pauseHintMs: 500,
      score: 1.5,
    };
  }
  if (/(\.{3}|…)["'”’)\]]*$/.test(clean)) {
    return {
      emotion: prevEmotion === "sad" || prevEmotion === "tender" ? prevEmotion : "suspense",
      intensity: 0.62,
      pace: "slow",
      pauseHintMs: 950,
      score: 1.5,
    };
  }

  return null;
}

/**
 * Computes the dominant emotional mood of a story from its text and/or analyzed lines.
 * Used internally to choose a DISTINCT fitting narrator voice (e.g. deep dark male voice
 * for dark/horror stories vs warm gentle female voice for soft/bedtime stories) whenever
 * the user hasn't explicitly chosen a voice or story type.
 */
export function detectStoryMood(
  fullText: string,
  analyzedLines?: ReadonlyArray<{ emotion: Emotion; intensity: number }>,
): StoryMood {
  const sample = fullText.slice(0, 8000);
  const count = (re: RegExp) => (sample.match(re) ?? []).length;

  let darkScore = count(DARK_MOOD_RE) * 1.3;
  let softScore = count(SOFT_MOOD_RE) * 1.25;
  let sadScore = count(SAD_MOOD_RE) * 1.2;
  let actionScore = count(ACTION_MOOD_RE) * 1.1;
  let comedyScore = count(COMEDY_MOOD_RE) * 1.25;

  if (analyzedLines && analyzedLines.length > 0) {
    for (const line of analyzedLines) {
      const w = 1.4 * Math.max(0.4, line.intensity);
      if (line.emotion === "suspense" || line.emotion === "fear" || line.emotion === "whisper") {
        darkScore += w;
      } else if (line.emotion === "tender") {
        softScore += w * 1.2;
      } else if (line.emotion === "sad") {
        sadScore += w * 1.15;
      } else if (line.emotion === "excited" || line.emotion === "angry") {
        actionScore += w * 0.9;
      } else if (line.emotion === "happy") {
        comedyScore += w * 0.8;
        softScore += w * 0.45;
      }
    }
  }

  const candidates: Array<{ mood: StoryMood; score: number }> = [
    { mood: "dark", score: darkScore },
    { mood: "soft", score: softScore },
    { mood: "sad", score: sadScore },
    { mood: "action", score: actionScore },
    { mood: "comedy", score: comedyScore },
  ];
  const ranked = candidates.sort((a, b) => b.score - a.score);

  if (ranked[0].score < 1.5) return "neutral";
  return ranked[0].mood;
}

/**
 * Distinct verified-installed Kokoro voices mapped to each story mood.
 * Guarantees soft/tender stories and dark/horror stories NEVER share the same voice.
 */
export const MOOD_TO_KOKORO_VOICE: Record<StoryMood, string> = {
  dark: "am_onyx",       // Deep, brooding, cinematic male voice for dark/horror/suspense
  soft: "af_heart",      // Warm, silky, gentle female voice for soft/bedtime/romance
  sad: "bf_emma",        // Expressive, soft British female voice for sad/emotional drama
  action: "am_michael",  // Bold, energetic male voice for action/adventure
  comedy: "am_puck",     // Lively, playful male voice for comedy/lighthearted stories
  neutral: "bm_george",  // Classic clear British storyteller for neutral/documentary
};

export const MOOD_TO_UI_VOICE: Record<StoryMood, string> = {
  dark: "onyx",
  soft: "hannah",
  sad: "diana",
  action: "austin",
  comedy: "puck",
  neutral: "troy",
};

export const MOOD_DELIVERY_PROFILE: Record<
  StoryMood,
  { defaultSpeed: number; pauseMultiplier: number }
> = {
  dark: { defaultSpeed: 0.92, pauseMultiplier: 1.38 },
  soft: { defaultSpeed: 0.91, pauseMultiplier: 1.28 },
  sad: { defaultSpeed: 0.88, pauseMultiplier: 1.35 },
  action: { defaultSpeed: 1.06, pauseMultiplier: 0.88 },
  comedy: { defaultSpeed: 1.05, pauseMultiplier: 0.92 },
  neutral: { defaultSpeed: 1.0, pauseMultiplier: 1.0 },
};
