import type {
  BreathEvent,
  BreathEventType,
  BreathPosition,
  NarrationLine,
} from "@/types/narration";
import type { StoryMood } from "@/lib/emotion-detector";

export interface BreathDetectionContext {
  prevLines: ReadonlyArray<Pick<NarrationLine, "text" | "speaker" | "emotion" | "intensity">>;
  nextLine?: Pick<NarrationLine, "text" | "speaker" | "emotion" | "intensity"> | null;
  storyMood?: StoryMood;
  lineIndex: number;
  totalLines?: number;
  /** Cooldown tracking to prevent repetitive breathing across adjacent lines. */
  lastBreathLineIndex: number;
  lastBreathType: BreathEventType | null;
  /** Recent breath counts in rolling window (limits excessive breathing). */
  recentBreathIndices: readonly number[];
}

export interface BreathCandidate {
  type: BreathEventType;
  score: number;
  confidence: number;
  intensity: number;
  duration_ms: number;
  position: BreathPosition;
  reason: string;
}

const MIN_CONFIDENCE_THRESHOLD = 0.62;
const MIN_GAP_LINES_DEFAULT = 2; // Normally wait at least 2 lines before another breath
const MAX_BREATHS_PER_6_LINES = 2; // Natural sparse pacing (never spam every sentence)

function clamp(v: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, v));
}

function round2(v: number): number {
  return Number(v.toFixed(2));
}

// ---------------------------------------------------------------------------
// Context-aware lexical & semantic cue patterns
// ---------------------------------------------------------------------------

const SHARP_SHOCK_RE =
  /(?:\b(?:what\?!|no!|stop!|oh my god|my god|he'?s alive|she'?s alive|not dead|it'?s (?:him|her|you|them)!|impossible!|gasped|suddenly\s+(?:a|the)\s+\w+|jumped back|recoiled|bolt(?:ed)? upright|blood drained)\b|\?!|!\?)/i;

const FEARFUL_SHOCK_RE =
  /\b(?:scream(?:ed|ing)?|shriek(?:ed|ing)?|terrified|horrified|petrified|something (?:grabbed|touched|moved)|right behind (?:him|her|me|them)|eyes in the dark|knife|blade|monster|demon|ghost|standing (?:right )?there|watching (?:him|her|me|them)|not alone|in the shadows|trapped|couldn'?t breathe|heart stopped)\b/i;

const SILENT_SHOCK_RE =
  /\b(?:froze|frozen|breathless|speechless|stared in (?:disbelief|silence|shock|horror)|unable to (?:speak|move)|wordlessly|dead silence|time stopped|jaw dropped|gone\.\s*completely gone|empty bed|vanished without|no one was there|nobody was there)\b/i;

const SOFT_SURPRISE_RE =
  /\b(?:oh\.{0,3}|couldn'?t believe|really\?|wait[,.!—…]+|is that true|unexpected|blinked twice|surprised|never expected|you remembered|you came back|for me\?|still here|after all this time|stared at (?:him|her|the))\b/i;

const STRAINED_DISTRESS_RE =
  /\b(?:began to cry|started (?:crying|to cry|sobbing)|burst into tears|tears (?:welled|rolled|fell|streamed|filled)|choked (?:back|up|on)|lump in (?:his|her|their) throat|hands? (?:shook|trembled)|holding back tears|tried not to cry|broke down|heart (?:shattered|broke|sank)|whispered painfully|photograph and|letter and|couldn'?t hold)\b/i;

const SHAKY_DISTRESS_RE =
  /\b(?:thought i (?:had )?lost you|never leave me|please don'?t (?:go|leave)|i'?m (?:so )?scared|i'?m sorry|forgive me|miss(?:ed)? you (?:so much|every day)|voice (?:trembled|shook|cracked|broke)|shaking|trembling|sobbing|weeping|afraid to|don'?t hurt me|lost everything|all alone)\b/i;

const SOFT_EXHALE_RE =
  /\b(?:finally\.{0,3}|it'?s over|at last\.{0,3}|we'?re safe|you'?re safe|thank god|thank goodness|relieved|relief|tension (?:left|faded|melted)|let out a (?:long |soft )?breath|exhaled|closed (?:his|her|their) eyes and (?:smiled|rested)|drifted (?:off )?to sleep|peacefully|safe at home|warm quilt|quiet rest|can breathe again)\b/i;

const SIGH_RE =
  /\b(?:sighed|let out a sigh|heavy sigh|deep sigh|soft sigh|disappoint(?:ed|ment)|nothing left|what'?s the point|oh well|never mind|i suppose|it doesn'?t matter|tired of|exhausted|gave up|turned away sadly|shook (?:his|her|their) head|accepted|too late|maybe next time|wished things)\b/i;

const SUSPENSE_TENSION_RE =
  /\b(?:footsteps? stopped|right behind|held (?:his|her|their) breath|opened the door|creak(?:ed|ing) open|slowly turned|reaching for the handle|peered into|dark corridor|locked door|something was standing|heard a (?:noise|sound|click|scratch)|waiting in the dark|listened closely|silence stretched|quietly stepped|didn'?t dare move)\b/i;

const RESTRAINED_GASP_RE =
  /\b(?:caught (?:his|her|their|my) breath|sharp intake|tiny gasp|muffled gasp|held back a gasp|sucked in a quiet breath|stifled a gasp)\b/i;

const SUPPRESSED_SOB_RE =
  /\b(?:suppressed (?:a )?sob|stifled (?:a )?sob|swallowed hard|voice cracked|voice broke|choked back (?:a )?sob|tried not to cry|fighting back tears|blinked back tears|through tears)\b/i;

const NERVOUS_BREATH_RE =
  /\b(?:nervous(?:ly)?|anxious(?:ly)?|uneasy|heart racing|palms sweating|swallowed nervously|laughed nervously|awkward pause|fidgeted|shaky inhale)\b/i;

const EXHAUSTED_BREATH_RE =
  /\b(?:pant(?:ed|ing)?|out of breath|exhausted|gasping for air|collapsed onto|collapsed against|couldn'?t catch (?:his|her|their|my) breath|tired to the bone|heavily breathing|huffing|collapsed in exhaustion)\b/i;

const INHALE_RE = /\b(?:took a deep breath|breathed in|inhaled deeply|drew a slow breath|steadied (?:himself|herself|myself))\b/i;
const EXHALE_RE = /\b(?:breathed out|let his breath out|let her breath out|exhaled slowly|blew out a breath)\b/i;

const COMEDY_GUARD_RE =
  /\b(?:teacup|pudding|banana|prank|joke|hilarious|silly|goofy|clumsy|giggled|chuckled|laughed out loud|winked|funny)\b/i;

const EXPLICIT_ACTION_SUPPRESS_RE =
  /^(?:chapter|part|moral of the story|the end|once upon a time\b)/i;

function hasOpeningDoorThenReveal(
  currentText: string,
  prevText: string,
  nextText: string,
): boolean {
  const prevOpened = /\b(?:opened the door|pushed the door|creaked open|stepped into the dark|turned the handle|looked inside)\b/i.test(prevText);
  const currReveal = /\b(?:something|someone|figure|shadow|eyes|standing there|waiting|blood|body|silence|darkness)\b/i.test(currentText);
  const currOpened = /\b(?:opened the door|pushed the door|creaked open|slowly turned)\b/i.test(currentText);
  const nextReveal = /\b(?:something|someone|standing there|shadow|eyes|scream|frozen|dead)\b/i.test(nextText);
  return (prevOpened && currReveal) || (currOpened && nextReveal);
}

function isDialogueLine(text: string): boolean {
  return /[“”"]/.test(text.trim());
}

/**
 * Evaluates a single line against surrounding story context to decide whether
 * a realistic human breath/gasp event belongs here — and strictly suppresses
 * unnecessary or repetitive breaths.
 */
export function detectBreathEventsForLine(
  line: Pick<NarrationLine, "text" | "speaker" | "emotion" | "intensity">,
  ctx: BreathDetectionContext,
): BreathEvent[] {
  const text = line.text.trim();
  if (!text || text.length < 4) return [];

  // Never insert breaths on titles, chapter labels, or moral endings.
  if (EXPLICIT_ACTION_SUPPRESS_RE.test(text)) return [];

  // Skip comedy punchlines unless there is an explicit gasp/shock cue.
  const isComedyMood = ctx.storyMood === "comedy";
  const isComedicLine = COMEDY_GUARD_RE.test(text);

  // Skip plain factual neutral lines with low intensity and no breath cues.
  const prevText = ctx.prevLines.map((l) => l.text).join(" ");
  const nextText = ctx.nextLine?.text ?? "";
  const prevEmotion = ctx.prevLines[ctx.prevLines.length - 1]?.emotion;
  const isDialogue = isDialogueLine(text);

  const candidates: BreathCandidate[] = [];
  const lineInt = clamp(line.intensity, 0.25, 1.0);

  // 1) sharp_gasp — sudden shock / unexpected revelation
  if (
    SHARP_SHOCK_RE.test(text) ||
    (/\?!|!\?/.test(text) && lineInt >= 0.6) ||
    (line.emotion === "surprise" && lineInt >= 0.8 && /!/.test(text))
  ) {
    const hasExplicitShock = SHARP_SHOCK_RE.test(text);
    const hasDoublePunct = /\?!|!\?/.test(text);
    const score =
      (hasExplicitShock ? 0.86 : 0.64) +
      (hasDoublePunct ? 0.14 : 0) +
      (isDialogue ? 0.06 : 0);
    candidates.push({
      type: "sharp_gasp",
      score,
      confidence: clamp(round2(score * 0.92), 0, 0.98),
      intensity: clamp(round2(0.76 + lineInt * 0.2), 0.65, 0.96),
      duration_ms: hasDoublePunct ? 280 : 240,
      position: "before",
      reason: hasDoublePunct
        ? "Sudden shocked exclamation/question punctuation"
        : "Unexpected revelation or sharp startle cue",
    });
  }

  // 2) fearful_gasp — frightened inhalation
  if (
    FEARFUL_SHOCK_RE.test(text) ||
    (line.emotion === "fear" && lineInt >= 0.72)
  ) {
    const explicit = FEARFUL_SHOCK_RE.test(text);
    const darkBonus = ctx.storyMood === "dark" ? 0.08 : 0;
    const score = (explicit ? 0.84 : 0.68) + darkBonus + (line.emotion === "fear" ? 0.08 : 0);
    candidates.push({
      type: "fearful_gasp",
      score,
      confidence: clamp(round2(score * 0.9), 0, 0.97),
      intensity: clamp(round2(0.72 + lineInt * 0.22), 0.6, 0.95),
      duration_ms: 310,
      position: isDialogue ? "before" : "before",
      reason: explicit
        ? "Frightening reveal or immediate threat in text"
        : "High-intensity fear line",
    });
  }

  // 3) silent_gasp — breathless shock (frozen / speechless)
  if (SILENT_SHOCK_RE.test(text)) {
    const score = 0.82 + (prevEmotion === "suspense" || prevEmotion === "fear" ? 0.08 : 0);
    candidates.push({
      type: "silent_gasp",
      score,
      confidence: clamp(round2(score * 0.9), 0, 0.94),
      intensity: clamp(round2(0.48 + lineInt * 0.26), 0.42, 0.78),
      duration_ms: 195,
      position: "before",
      reason: "Breathless shock or frozen stillness",
    });
  }

  // 4) suspense_breath — controlled tension (door opening, footsteps stopping)
  if (
    SUSPENSE_TENSION_RE.test(text) ||
    hasOpeningDoorThenReveal(text, prevText, nextText) ||
    (line.emotion === "suspense" && lineInt >= 0.84 && ctx.storyMood === "dark")
  ) {
    const doorReveal = hasOpeningDoorThenReveal(text, prevText, nextText);
    const explicit = SUSPENSE_TENSION_RE.test(text);
    const score = (doorReveal ? 0.85 : explicit ? 0.8 : 0.66) + (ctx.storyMood === "dark" ? 0.06 : 0);
    const putAfter = /\b(?:stopped right behind|locked door|opened the door|creaked open|peered into)\b/i.test(text) && !nextText;
    candidates.push({
      type: "suspense_breath",
      score,
      confidence: clamp(round2(score * 0.89), 0, 0.93),
      intensity: clamp(round2(0.5 + lineInt * 0.24), 0.44, 0.78),
      duration_ms: 520,
      position: doorReveal && /\bsomething|figure|standing/i.test(text) ? "before" : putAfter ? "after" : "after",
      reason: doorReveal
        ? "Door-opening suspense buildup into reveal"
        : explicit
          ? "Controlled tension cue (footsteps/silence/hold breath)"
          : "High-tension dark narration beat",
    });
  }

  // 5) strained_inhale — emotional distress / about to cry
  if (STRAINED_DISTRESS_RE.test(text)) {
    const score = 0.84 + (line.emotion === "sad" ? 0.08 : 0);
    candidates.push({
      type: "strained_inhale",
      score,
      confidence: clamp(round2(score * 0.91), 0, 0.95),
      intensity: clamp(round2(0.62 + lineInt * 0.24), 0.54, 0.88),
      duration_ms: 460,
      position: /\bbegan to cry|burst into tears|started (?:crying|sobbing)\b/i.test(text)
        ? "after"
        : "before",
      reason: "Emotional distress or suppressed crying cue",
    });
  }

  // 6) shaky_breath — fear, sadness, crying dialogue
  if (
    SHAKY_DISTRESS_RE.test(text) ||
    ((line.emotion === "sad" || line.emotion === "fear") && isDialogue && lineInt >= 0.72)
  ) {
    const explicit = SHAKY_DISTRESS_RE.test(text);
    const score = (explicit ? 0.82 : 0.65) + (isDialogue ? 0.07 : 0);
    candidates.push({
      type: "shaky_breath",
      score,
      confidence: clamp(round2(score * 0.89), 0, 0.93),
      intensity: clamp(round2(0.56 + lineInt * 0.24), 0.48, 0.84),
      duration_ms: 680,
      position: "before",
      reason: explicit
        ? "Trembling emotional vulnerability or loss"
        : "Intense sad/fearful spoken dialogue",
    });
  }

  // 7) sigh — disappointment, sadness, or tired relief
  if (SIGH_RE.test(text)) {
    const explicit = /\b(?:sighed|heavy sigh|deep sigh|soft sigh|let out a sigh)\b/i.test(text);
    const score = explicit ? 0.88 : 0.69 + (line.emotion === "sad" ? 0.08 : 0);
    candidates.push({
      type: "sigh",
      score,
      confidence: clamp(round2(score * 0.92), 0, 0.96),
      intensity: clamp(round2(0.52 + lineInt * 0.22), 0.45, 0.78),
      duration_ms: explicit ? 800 : 720,
      position: /\bsighed\b/i.test(text) ? "after" : "after",
      reason: explicit
        ? "Explicit sigh described in sentence"
        : "Disappointment, resignation, or weary sadness",
    });
  }

  // 8) soft_exhale — relief or gentle emotional release
  if (SOFT_EXHALE_RE.test(text)) {
    const isFinalRelief = /\b(?:finally\.{0,3}|it'?s over|we'?re safe|you'?re safe|can breathe again)\b/i.test(text);
    const explicit =
      isFinalRelief ||
      /\b(?:relieved|let out a (?:long |soft )?breath|exhaled)\b/i.test(text);
    const reliefShift =
      prevEmotion === "fear" || prevEmotion === "suspense" || prevEmotion === "angry" ? 0.1 : 0;
    const score = (isFinalRelief ? 0.88 : explicit ? 0.78 : 0.6) + reliefShift + (ctx.storyMood === "soft" ? 0.04 : 0);
    const isSleepLine = /\b(?:drifted (?:off )?to sleep|peacefully|warm quilt)\b/i.test(text);
    candidates.push({
      type: "soft_exhale",
      score,
      confidence: clamp(round2(score * 0.92), 0, 0.94),
      intensity: clamp(round2(isSleepLine ? 0.38 : 0.46 + lineInt * 0.22), 0.35, 0.72),
      duration_ms: isSleepLine ? 620 : 580,
      position: /\bfinally\b/i.test(text) && !isSleepLine ? "before" : "after",
      reason: explicit
        ? "Relief or emotional release cue"
        : "Gentle calming exhale after tension or bedtime imagery",
    });
  }

  // 9) soft_gasp — subtle surprise or touching emotional reaction
  if (
    SOFT_SURPRISE_RE.test(text) ||
    (line.emotion === "surprise" && lineInt >= 0.58 && lineInt < 0.8)
  ) {
    const isWarmReaction = /\b(?:you remembered|you came back|for me\?|after all this time)\b/i.test(text);
    const score = (isWarmReaction ? 0.78 : 0.64) + (isDialogue ? 0.06 : 0);
    candidates.push({
      type: "soft_gasp",
      score,
      confidence: clamp(round2(score * 0.88), 0, 0.88),
      intensity: clamp(round2(0.45 + lineInt * 0.2), 0.4, 0.68),
      duration_ms: 260,
      position: "before",
      reason: isWarmReaction
        ? "Warm emotional realization or tender surprise"
        : "Subtle surprise reaction",
    });
  }

  // 10) restrained_gasp — muffled or caught breath in tension/disbelief
  if (RESTRAINED_GASP_RE.test(text)) {
    candidates.push({
      type: "restrained_gasp",
      score: 0.87,
      confidence: 0.84,
      intensity: clamp(round2(0.5 + lineInt * 0.25), 0.45, 0.8),
      duration_ms: 220,
      position: "before",
      reason: "Caught or muffled breath in restrained tension",
    });
  }

  // 11) suppressed_sob — fighting back tears / voice cracking
  if (SUPPRESSED_SOB_RE.test(text)) {
    candidates.push({
      type: "suppressed_sob",
      score: 0.92,
      confidence: 0.88,
      intensity: clamp(round2(0.62 + lineInt * 0.28), 0.55, 0.9),
      duration_ms: 540,
      position: /\b(?:voice cracked|voice broke|through tears)\b/i.test(text) ? "before" : "after",
      reason: "Suppressed sob or emotional breakdown cue",
    });
  }

  // 12) nervous_breath — uneasy/anxious quick breath
  if (NERVOUS_BREATH_RE.test(text)) {
    candidates.push({
      type: "nervous_breath",
      score: 0.8,
      confidence: 0.78,
      intensity: clamp(round2(0.48 + lineInt * 0.24), 0.42, 0.75),
      duration_ms: 360,
      position: "before",
      reason: "Anxious or nervous tension cue",
    });
  }

  // 13) exhausted_breath — panting / out of breath after running or strain
  if (EXHAUSTED_BREATH_RE.test(text)) {
    candidates.push({
      type: "exhausted_breath",
      score: 0.89,
      confidence: 0.86,
      intensity: clamp(round2(0.68 + lineInt * 0.24), 0.6, 0.94),
      duration_ms: 760,
      position: "after",
      reason: "Physical exhaustion or panting cue",
    });
  }

  // 14) inhale — deliberate steadying breath before acting/speaking
  if (INHALE_RE.test(text)) {
    candidates.push({
      type: "inhale",
      score: 0.79,
      confidence: 0.76,
      intensity: clamp(round2(0.46 + lineInt * 0.2), 0.4, 0.7),
      duration_ms: 480,
      position: "before",
      reason: "Deliberate steadying inhalation",
    });
  }

  // 15) exhale — deliberate slow release
  if (EXHALE_RE.test(text)) {
    candidates.push({
      type: "exhale",
      score: 0.78,
      confidence: 0.75,
      intensity: clamp(round2(0.44 + lineInt * 0.2), 0.38, 0.68),
      duration_ms: 560,
      position: "after",
      reason: "Intentional slow exhalation",
    });
  }

  if (candidates.length === 0) return [];

  // Suppress breaths inside lighthearted comedy beats unless there's a strong shock cue.
  if (isComedyMood && isComedicLine) {
    const shockedOnly = candidates.filter((c) => c.type === "sharp_gasp" && c.confidence >= 0.82);
    if (shockedOnly.length === 0) return [];
  }

  // Sort by strongest contextual match.
  candidates.sort((a, b) => b.score - a.score);
  const top = candidates[0];
  if (top.confidence < MIN_CONFIDENCE_THRESHOLD) return [];

  // Anti-repetition cooldown: avoid breathing on consecutive lines or bare attribution tags
  // (e.g. "she screamed in shock.") right after a dialogue line that already gasped.
  const isBareAttributionTag =
    !isDialogue &&
    text.length <= 42 &&
    /^(?:he|she|they|[A-Z][a-z]+)\s+(?:said|asked|replied|whispered|shouted|yelled|screamed|gasped|cried|sobbed|exclaimed|murmured|breathed)\b/i.test(text);

  const gap = ctx.lineIndex - ctx.lastBreathLineIndex;
  const isCriticalPeak =
    !isBareAttributionTag &&
    (top.type === "sharp_gasp" || top.type === "fearful_gasp") &&
    top.confidence >= 0.84;

  if (isBareAttributionTag && gap <= 2) {
    return [];
  }

  if (ctx.lastBreathLineIndex >= 0 && gap < MIN_GAP_LINES_DEFAULT) {
    if (!isCriticalPeak || gap < 1 || top.type === ctx.lastBreathType) {
      return [];
    }
  }

  // Avoid repeating the exact same breath type within 3 lines.
  if (ctx.lastBreathType === top.type && gap < 3) {
    return [];
  }

  // Rolling density budget: max ~2 breaths per 6 lines (keeps storytelling natural & subtle).
  const windowHits = ctx.recentBreathIndices.filter((idx) => ctx.lineIndex - idx < 6).length;
  if (windowHits >= MAX_BREATHS_PER_6_LINES && !isCriticalPeak) {
    return [];
  }

  return [
    {
      type: top.type,
      intensity: top.intensity,
      duration_ms: top.duration_ms,
      position: top.position,
      reason: top.reason,
      confidence: top.confidence,
    },
  ];
}

/**
 * Annotates an ordered array of narration lines with realistic, non-repetitive
 * breath/gasp events using surrounding sentence context. Never mutates text.
 */
export function annotateLinesWithBreaths<T extends NarrationLine>(
  lines: T[],
  options?: { storyMood?: StoryMood },
): T[] {
  let lastBreathLineIndex = -999;
  let lastBreathType: BreathEventType | null = null;
  const recentBreathIndices: number[] = [];

  return lines.map((line, idx) => {
    const prevLines = lines.slice(Math.max(0, idx - 2), idx);
    const nextLine = idx + 1 < lines.length ? lines[idx + 1] : null;
    const events = detectBreathEventsForLine(line, {
      prevLines,
      nextLine,
      storyMood: options?.storyMood,
      lineIndex: idx,
      totalLines: lines.length,
      lastBreathLineIndex,
      lastBreathType,
      recentBreathIndices,
    });

    if (events.length > 0) {
      lastBreathLineIndex = idx;
      lastBreathType = events[0].type;
      recentBreathIndices.push(idx);
    }

    return events.length > 0 ? { ...line, breath_events: events } : { ...line };
  });
}
