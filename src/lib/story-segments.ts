import type { CharacterEntry, Emotion, Pace, SpeakerGender } from "@/types/narration";

export interface DialogueHint {
  verb: string;
  emotions: readonly Emotion[];
  fallbackEmotion: Emotion;
  pace?: Pace;
}

export interface PreSplitSegment {
  text: string;
  isQuote: boolean;
  isTitleQuote?: boolean;
  suggestedSpeaker: string;
  hint: DialogueHint | null;
  sentenceIndex: number;
  paragraphEnd: boolean;
  isSuspenseLead: boolean;
}

export interface PreSplitChunk {
  text: string;
  segments: PreSplitSegment[];
}

const ABBREVIATIONS = new Set([
  "mr.",
  "mrs.",
  "ms.",
  "dr.",
  "prof.",
  "st.",
  "jr.",
  "sr.",
  "vs.",
  "etc.",
  "e.g.",
  "i.e.",
]);

const GENERIC_SPEAKERS = new Set([
  "character",
  "one",
  "speaker",
  "someone",
  "anyone",
  "everyone",
  "nobody",
  "person",
  "unknown",
  "unspecified",
  "other",
  "none",
  "n/a",
  "voice",
  "he",
  "she",
  "they",
  "it",
  "him",
  "her",
  "them",
  "narrator",
]);

export function isGenericSpeaker(name: string): boolean {
  const clean = name.trim().toLowerCase();
  if (!clean) return true;
  if (GENERIC_SPEAKERS.has(clean)) return true;
  if (/^(?:character|speaker|person|voice)\s*\d*$/i.test(clean)) return true;
  return false;
}

const NON_NAME_WORDS = new Set([
  "The",
  "Then",
  "Suddenly",
  "Nobody",
  "Someone",
  "Everyone",
  "Anyone",
  "Something",
  "Everything",
  "Nothing",
  "He",
  "She",
  "They",
  "It",
  "His",
  "Her",
  "Their",
  "Its",
  "We",
  "You",
  "I",
  "A",
  "An",
  "And",
  "But",
  "Or",
  "So",
  "For",
  "Yet",
  "Nor",
  "In",
  "On",
  "At",
  "To",
  "From",
  "With",
  "Without",
  "After",
  "Before",
  "When",
  "While",
  "Outside",
  "Inside",
  "Later",
  "Soon",
  "Finally",
  "Still",
  "Just",
  "Only",
  "Even",
  "Once",
  "Twice",
  "Here",
  "There",
  "Where",
  "What",
  "Who",
  "Why",
  "How",
  "Come",
  "Wait",
  "Stop",
  "Look",
  "Listen",
  "Please",
  "Yes",
  "No",
  "Oh",
  "Ah",
  "Boo",
  "Grandma",
  "Grandpa",
  "Mother",
  "Father",
  "Mom",
  "Dad",
  "Night",
  "Morning",
  "Evening",
  "Day",
  "Rain",
  "Dark",
  "Slowly",
  "Quickly",
  "Softly",
  "Loudly",
  "One",
  "Character",
  "Speaker",
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
  "Sunday",
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
]);

const PLACE_PHRASE_RE =
  /\b(?:Street|St|Avenue|Ave|Road|Rd|Lane|Ln|Boulevard|Blvd|Drive|Dr|Park|Square|Bridge|Station|Hill|Valley|River|Lake|Mountain|City|Town|Village|House|Hall|Hotel|School|Market|Garden|Square|Floor|Room|Track|Counter)$/;

const ROLE_PATTERNS: ReadonlyArray<{
  regex: RegExp;
  label: string;
  gender: SpeakerGender;
}> = [
  { regex: /\b(?:little\s+|young\s+)?daughter\b/i, label: "Daughter", gender: "female" },
  { regex: /\b(?:little\s+|young\s+)?son\b/i, label: "Son", gender: "male" },
  { regex: /\b(?:old\s+)?grandmother|grandma|granny\b/i, label: "Grandmother", gender: "female" },
  { regex: /\b(?:old\s+)?grandfather|grandpa\b/i, label: "Grandfather", gender: "male" },
  { regex: /\b(?:mother|mom|mama|mum)\b/i, label: "Mother", gender: "female" },
  { regex: /\b(?:father|dad|papa)\b/i, label: "Father", gender: "male" },
  { regex: /\b(?:little\s+|older\s+|younger\s+)?sister\b/i, label: "Sister", gender: "female" },
  { regex: /\b(?:little\s+|older\s+|younger\s+)?brother\b/i, label: "Brother", gender: "male" },
  { regex: /\bold\s+woman\b/i, label: "Old Woman", gender: "female" },
  { regex: /\bold\s+man\b/i, label: "Old Man", gender: "male" },
  { regex: /\b(?:young\s+|little\s+)?girl\b/i, label: "Girl", gender: "female" },
  { regex: /\b(?:young\s+|little\s+)?boy\b/i, label: "Boy", gender: "male" },
  { regex: /\bwoman\b/i, label: "Woman", gender: "female" },
  { regex: /\bman\b/i, label: "Man", gender: "male" },
  { regex: /\bstranger\b/i, label: "Stranger", gender: "unknown" },
  { regex: /\bteacher\b/i, label: "Teacher", gender: "unknown" },
  { regex: /\bdoctor\b/i, label: "Doctor", gender: "unknown" },
  { regex: /\bqueen\b/i, label: "Queen", gender: "female" },
  { regex: /\bking\b/i, label: "King", gender: "male" },
  { regex: /\bprincess\b/i, label: "Princess", gender: "female" },
  { regex: /\bprince\b/i, label: "Prince", gender: "male" },
  { regex: /\blion\b/i, label: "Lion", gender: "male" },
  { regex: /\bmouse\b/i, label: "Mouse", gender: "unknown" },
  { regex: /\bfox\b/i, label: "Fox", gender: "unknown" },
  { regex: /\bwolf\b/i, label: "Wolf", gender: "male" },
];

const ATTRIBUTION_VERB_RE =
  /\b(?:said|asked|replied|answered|whispered|shouted|yelled|called|cried|sobbed|giggled|laughed|gasped|muttered|murmured|sighed|pleaded|begged|roared|squeaked|exclaimed|snapped|warned|promised|smiled|told|spoke|breathed|added|continued|stammered)\b/i;

const PLAYFUL_CONTEXT_RE =
  /\b(boo|laugh\w*|giggl\w*|smil\w*|jump\w*|grin\w*|cheer\w*|play\w*|teas\w*|excit\w*)\b/i;

const VERB_PATTERNS: ReadonlyArray<{
  regex: RegExp;
  verb: string;
  emotions: readonly Emotion[];
  fallbackEmotion: Emotion;
  pace?: Pace;
}> = [
  {
    regex: /\bwhisper(?:ed|s|ing)?\b/gi,
    verb: "whispered",
    emotions: ["whisper"],
    fallbackEmotion: "whisper",
    pace: "slow",
  },
  {
    regex: /\b(?:shout(?:ed|s|ing)?|yell(?:ed|s|ing)?)\b/gi,
    verb: "shouted/yelled",
    emotions: ["angry", "excited"],
    fallbackEmotion: "angry",
    pace: "fast",
  },
  {
    regex: /\b(?:giggl(?:ed|es|ing)?|laugh(?:ed|s|ing)?)\b/gi,
    verb: "giggled/laughed",
    emotions: ["happy"],
    fallbackEmotion: "happy",
  },
  {
    regex: /\b(?:cri(?:ed|es)|cry(?:ing)?|sobb?(?:ed|s|ing)?)\b/gi,
    verb: "cried/sobbed",
    emotions: ["sad"],
    fallbackEmotion: "sad",
  },
  {
    regex: /\bgasp(?:ed|s|ing)?\b/gi,
    verb: "gasped",
    emotions: ["surprise"],
    fallbackEmotion: "surprise",
  },
];

const MALE_PRONOUN_RE = /\b(?:he|him|his)\b/i;
const FEMALE_PRONOUN_RE = /\b(?:she|her|hers)\b/i;

const SUSPENSE_LEAD_RE = /^(?:Then|Suddenly)\b/;

const EMOTIONAL_CLUE_RE =
  /\b(?:dark\w*|night|shadow\w*|silent|silence|quiet\w*|creak\w*|howl\w*|wind|storm|thunder|rain|footstep\w*|eerie|cold|chill\w*|breath\w*|froze|frozen|trembl\w*|shiver\w*|whisper\w*|shout\w*|yell\w*|scream\w*|shriek\w*|roar\w*|growl\w*|snarl\w*|cry|cried|crying|sob\w*|tear\w*|weep\w*|wept|gasp\w*|startl\w*|shock\w*|surpris\w*|stun\w*|fear\w*|afraid|scared|terrif\w*|horrif\w*|panic\w*|dread|angr\w*|anger|furious|livid|mad|rage|hate|bark\w*|laugh\w*|giggl\w*|chuckl\w*|smil\w*|grin\w*|happy|joy\w*|cheer\w*|delight\w*|excit\w*|thrill\w*|jump\w*|leap\w*|dance\w*|celebrat\w*|hug\w*|kiss\w*|cuddle\w*|warm\w*|gentle|soft\w*|tender\w*|kind\w*|love\w*|heart\w*|sweet\w*|comfort\w*|peace\w*|calm\w*|cozy|lullaby|cradle|moonlight|starlight|sleep\w*|dream\w*|sigh\w*|sad\w*|lonely|alone|sorry|lost|hurt|pain|hungry|greedy|regret|danger\w*|trap\w*|blood|dead|death|kill\w*|knife|murder|run|ran|rush\w*|hurr\w*|sudden\w*|slowly|tight\w*|still|wait\w*|stare\w*|door|gate|corridor|basement|monster|ghost|demon|haunt\w*|curse\w*|grave\w*|secret|mystery|stranger|reflection|magical|wonderful|amazing|incredible)\b/i;

export function needsLlmAnalysis(seg: PreSplitSegment): boolean {
  if (seg.isQuote) return true;
  if (seg.hint !== null) return true;
  if (seg.isSuspenseLead) return true;
  if (/[?!]/.test(seg.text)) return true;
  if (EMOTIONAL_CLUE_RE.test(seg.text)) return true;
  return false;
}

export const FALLBACK_MIN_LINE_CHARS = 80;
export const FALLBACK_MAX_LINE_CHARS = 180;

export function pauseMsForPunctuation(
  text: string,
  isParagraphEnd: boolean,
): number {
  if (isParagraphEnd) return 900;
  const trimmed = text.trim();
  if (/[.!?]["'”’)\]]*$/.test(trimmed)) return 500;
  if (/[,;:\u2014—–]["'”’)\]]*$/.test(trimmed)) return 250;
  return 350;
}

function splitOversizedPieceAtClauses(piece: string, maxChars: number): string[] {
  const clean = piece.replace(/\s+/g, " ").trim();
  if (clean.length <= maxChars) return clean ? [clean] : [];

  const clauses = clean.split(/(?<=[,;:\u2014—–]["'”’)\]]*)\s+/);
  const parts: string[] = [];
  let current = "";

  const pushWordSplit = (text: string) => {
    const words = text.split(/\s+/).filter(Boolean);
    let buf = "";
    for (const word of words) {
      if (!buf) {
        buf = word;
      } else if (buf.length + 1 + word.length <= maxChars) {
        buf = `${buf} ${word}`;
      } else {
        parts.push(buf);
        buf = word;
      }
    }
    if (buf) parts.push(buf);
  };

  for (const rawClause of clauses) {
    const clause = rawClause.trim();
    if (!clause) continue;

    if (clause.length > maxChars) {
      if (current) {
        parts.push(current);
        current = "";
      }
      pushWordSplit(clause);
      continue;
    }

    if (!current) {
      current = clause;
    } else if (current.length + 1 + clause.length <= maxChars) {
      current = `${current} ${clause}`;
    } else {
      parts.push(current);
      current = clause;
    }
  }

  if (current) parts.push(current);
  return parts;
}

/**
 * Splits text into readable TTS-friendly lines of 80–180 characters.
 * Keeps quoted dialogue together whenever it fits within maxChars.
 */
export function splitTextIntoSizedLines(
  text: string,
  isParagraphEnd: boolean,
  minChars: number = FALLBACK_MIN_LINE_CHARS,
  maxChars: number = FALLBACK_MAX_LINE_CHARS,
): Array<{ text: string; pause_after_ms: number }> {
  const normalized = text.replace(/\r\n?/g, "\n").trim();
  if (!normalized) return [];

  const paragraphs = normalized
    .split(/\n\s*\n+/)
    .map((p) => p.trim())
    .filter(Boolean);

  const output: Array<{ text: string; pause_after_ms: number }> = [];

  paragraphs.forEach((paragraph, pIdx) => {
    const paraEnd = pIdx < paragraphs.length - 1 || isParagraphEnd;
    const sentences = splitParagraphIntoRawSentences(paragraph);
    const pieces: string[] = [];

    for (const sentence of sentences) {
      const cleanSentence = sentence.replace(/\s+/g, " ").trim();
      if (!cleanSentence) continue;
      if (cleanSentence.length <= maxChars) {
        pieces.push(cleanSentence);
      } else {
        pieces.push(...splitOversizedPieceAtClauses(cleanSentence, maxChars));
      }
    }

    const grouped: string[] = [];
    let current = "";

    for (const piece of pieces) {
      if (!current) {
        current = piece;
        continue;
      }
      if (current.length + 1 + piece.length <= maxChars) {
        // Group short sentences together until comfortably in the 80–180 range.
        if (current.length < minChars || current.length + 1 + piece.length <= maxChars) {
          current = `${current} ${piece}`;
          continue;
        }
      }
      grouped.push(current);
      current = piece;
    }
    if (current) grouped.push(current);

    grouped.forEach((lineText, idx) => {
      const isLastInPara = idx === grouped.length - 1;
      output.push({
        text: lineText,
        pause_after_ms: pauseMsForPunctuation(lineText, isLastInPara && paraEnd),
      });
    });
  });

  return output;
}

/**
 * Splits any narration line longer than maxChars (default 180) into smaller
 * lines preserving speaker, emotion, intensity, and pace.
 */
export function splitOversizedNarrationLines<
  T extends {
    id: number;
    speaker: string;
    text: string;
    emotion: Emotion;
    intensity: number;
    pace: Pace;
    pause_after_ms: number;
  },
>(lines: T[], maxChars: number = FALLBACK_MAX_LINE_CHARS): T[] {
  const expanded: T[] = [];
  for (const line of lines) {
    if (line.text.trim().length <= maxChars) {
      expanded.push({ ...line, id: expanded.length + 1 });
      continue;
    }

    const parts = splitTextIntoSizedLines(
      line.text,
      false,
      FALLBACK_MIN_LINE_CHARS,
      maxChars,
    );
    if (parts.length <= 1) {
      expanded.push({ ...line, id: expanded.length + 1 });
      continue;
    }

    parts.forEach((part, idx) => {
      const isLast = idx === parts.length - 1;
      expanded.push({
        ...line,
        id: expanded.length + 1,
        text: part.text,
        pause_after_ms: isLast ? line.pause_after_ms : part.pause_after_ms,
      });
    });
  }
  return expanded;
}

export function normalizeForFidelity(text: string): string {
  return text
    .replace(/[“”]/g, '"')
    .replace(/[‘’]/g, "'")
    .replace(/"/g, "")
    .replace(/\s+/g, "")
    .trim();
}

function splitParagraphIntoRawSentences(paragraph: string): string[] {
  const parts: string[] = [];
  let start = 0;
  let inQuote = false;

  for (let i = 0; i < paragraph.length; i++) {
    const ch = paragraph[i];

    if (ch === "“") {
      inQuote = true;
      continue;
    }
    if (ch === "”" || (ch === '"' && inQuote)) {
      inQuote = false;
      const prevChar = i > 0 ? paragraph[i - 1] : "";
      if (prevChar === "." || prevChar === "!" || prevChar === "?") {
        const nextNonSpace = paragraph.slice(i + 1).search(/\S/);
        if (nextNonSpace === -1) {
          parts.push(paragraph.slice(start).trim());
          start = paragraph.length;
          break;
        }
        const nextChar = paragraph[i + 1 + nextNonSpace];
        if (nextNonSpace > 0 && /[A-Z“"]/.test(nextChar)) {
          parts.push(paragraph.slice(start, i + 1).trim());
          start = i + 1 + nextNonSpace;
          i = start - 1;
        }
      }
      continue;
    }
    if (ch === '"') {
      inQuote = true;
      continue;
    }

    if (inQuote) continue;

    if (ch === "." || ch === "!" || ch === "?") {
      let end = i + 1;
      while (end < paragraph.length && /[.!?]/.test(paragraph[end])) {
        end += 1;
      }

      const candidate = paragraph.slice(start, end).trim();
      const lastWord = candidate.split(/\s+/).pop()?.toLowerCase() ?? "";
      const isInitial = /\b[A-Z]\.$/.test(candidate);

      if (ABBREVIATIONS.has(lastWord) || isInitial) {
        i = end - 1;
        continue;
      }

      const nextNonSpace = paragraph.slice(end).search(/\S/);
      if (nextNonSpace === -1) {
        parts.push(paragraph.slice(start).trim());
        start = paragraph.length;
        break;
      }

      const nextChar = paragraph[end + nextNonSpace];
      if (nextNonSpace > 0 && /[A-Z“"]/.test(nextChar)) {
        parts.push(paragraph.slice(start, end).trim());
        start = end + nextNonSpace;
        i = start - 1;
      } else {
        i = end - 1;
      }
    }
  }

  if (start < paragraph.length) {
    const tail = paragraph.slice(start).trim();
    if (tail) parts.push(tail);
  }

  return parts.length > 0 ? parts : [paragraph.trim()];
}

function splitSentenceByQuotes(
  sentence: string,
): Array<{ text: string; isQuote: boolean }> {
  const segments: Array<{ text: string; isQuote: boolean }> = [];
  const quoteRegex = /“[^”]*”|"[^"]*"/g;
  let lastIndex = 0;

  for (const match of sentence.matchAll(quoteRegex)) {
    const matchIndex = match.index ?? 0;
    const before = sentence.slice(lastIndex, matchIndex).trim();
    if (before) {
      segments.push({ text: before, isQuote: false });
    }

    const quoted = match[0].trim();
    if (quoted) {
      segments.push({ text: quoted, isQuote: true });
    }

    lastIndex = matchIndex + match[0].length;
  }

  const after = sentence.slice(lastIndex).trim();
  if (after) {
    segments.push({ text: after, isQuote: false });
  }

  return segments.length > 0 ? segments : [{ text: sentence.trim(), isQuote: false }];
}

function extractCandidateNames(text: string): string[] {
  const matches = text.match(/\b[A-Z][a-z]+(?:\s+[A-Z][a-z]+)?\b/g) ?? [];
  const names: string[] = [];

  for (const raw of matches) {
    const firstWord = raw.split(/\s+/)[0];
    if (NON_NAME_WORDS.has(firstWord)) continue;
    if (PLACE_PHRASE_RE.test(raw)) continue;
    if (isGenericSpeaker(raw)) continue;
    if (!names.includes(raw)) {
      names.push(raw);
    }
  }

  return names;
}

function extractRoleLabel(
  text: string,
): { label: string; gender: SpeakerGender } | null {
  for (const role of ROLE_PATTERNS) {
    if (role.regex.test(text)) {
      return { label: role.label, gender: role.gender };
    }
  }
  return null;
}

function detectPronounGender(text: string): "female" | "male" | null {
  const hasFemale = FEMALE_PRONOUN_RE.test(text);
  const hasMale = MALE_PRONOUN_RE.test(text);
  if (hasFemale && !hasMale) return "female";
  if (hasMale && !hasFemale) return "male";
  return null;
}

function detectVocativeRole(quotedText: string): {
  addressed: string;
  impliedSpeaker: string | null;
  impliedGender: SpeakerGender;
} | null {
  const inner = quotedText.replace(/^[“"]|[”"]$/g, "").trim();
  if (/\b(?:dad|father|papa)\b/i.test(inner)) {
    return { addressed: "Father", impliedSpeaker: "Daughter", impliedGender: "unknown" };
  }
  if (/\b(?:mom|mother|mama|mum)\b/i.test(inner)) {
    return { addressed: "Mother", impliedSpeaker: "Daughter", impliedGender: "unknown" };
  }
  if (/\b(?:grandma|grandmother|granny)\b/i.test(inner)) {
    return { addressed: "Grandmother", impliedSpeaker: "Child", impliedGender: "unknown" };
  }
  if (/\b(?:grandpa|grandfather)\b/i.test(inner)) {
    return { addressed: "Grandfather", impliedSpeaker: "Child", impliedGender: "unknown" };
  }
  return null;
}

function detectDialogueHint(
  attributionText: string,
  quotedText: string,
  pick: "first" | "last",
): DialogueHint | null {
  const hits: Array<{ index: number; hint: DialogueHint }> = [];

  for (const pattern of VERB_PATTERNS) {
    pattern.regex.lastIndex = 0;
    for (const match of attributionText.matchAll(pattern.regex)) {
      const idx = match.index ?? 0;
      let fallbackEmotion = pattern.fallbackEmotion;
      if (
        pattern.verb === "shouted/yelled" &&
        PLAYFUL_CONTEXT_RE.test(`${quotedText} ${attributionText}`)
      ) {
        fallbackEmotion = "excited";
      }

      hits.push({
        index: idx,
        hint: {
          verb: pattern.verb,
          emotions: pattern.emotions,
          fallbackEmotion,
          ...(pattern.pace ? { pace: pattern.pace } : {}),
        },
      });
    }
  }

  if (hits.length === 0) return null;
  hits.sort((a, b) => a.index - b.index);
  return pick === "first" ? hits[0].hint : hits[hits.length - 1].hint;
}

function looksLikeStandaloneTitleQuote(
  quotedText: string,
  sentenceIndex: number,
  paragraphIndex: number,
  sameSentenceHasNarration: boolean,
  nextNarrationText: string | null,
): boolean {
  if (paragraphIndex !== 0 || sentenceIndex !== 0) return false;
  if (sameSentenceHasNarration) return false;

  const inner = quotedText.replace(/^[“"]|[”"]$/g, "").trim();
  const words = inner.split(/\s+/).filter(Boolean);
  if (words.length === 0 || words.length > 8) return false;
  // Spoken questions/exclamations or multi-sentence dialogue aren't titles.
  if (/[?!]/.test(inner)) return false;
  if (nextNarrationText && ATTRIBUTION_VERB_RE.test(nextNarrationText)) {
    return false;
  }
  return true;
}

function matchCharacterByAlias(
  rawName: string,
  characters: CharacterEntry[],
): CharacterEntry | null {
  const lower = rawName.trim().toLowerCase();
  for (const ch of characters) {
    if (ch.name.toLowerCase() === lower) return ch;
    if (ch.aliases?.some((a) => a.toLowerCase() === lower)) return ch;
  }
  return null;
}

function resolveFromCharacterList(
  gender: SpeakerGender,
  characters: CharacterEntry[],
  excludeLower: string | null,
): string | null {
  if (gender === "unknown") return null;
  const matches = characters.filter(
    (c) =>
      c.gender === gender &&
      !isGenericSpeaker(c.name) &&
      c.name.toLowerCase() !== excludeLower,
  );
  if (matches.length === 1) return matches[0].name;
  return null;
}

function resolveNameFromNarration(
  narrationText: string,
  quotedText: string,
  characters: CharacterEntry[],
  recentCharacter: string | null,
  recentByGender: { female: string | null; male: string | null },
  previousQuoteSpeaker: string | null,
  prefer: "first" | "last",
): string | null {
  const vocative = detectVocativeRole(quotedText);
  const pronounGender = detectPronounGender(narrationText);

  // 1) Explicit proper name in narration (or matching a character alias from the extracted list).
  const names = extractCandidateNames(narrationText);
  if (names.length > 0) {
    const picked = prefer === "first" ? names[0] : names[names.length - 1];
    const matched = matchCharacterByAlias(picked, characters);
    return matched ? matched.name : picked;
  }

  // 2) Explicit role label in narration (e.g., "the old man", "his daughter", "her mother").
  const role = extractRoleLabel(narrationText);
  if (role) {
    const matched = matchCharacterByAlias(role.label, characters);
    return matched ? matched.name : role.label;
  }

  // 3) Pronoun attribution ("she whispered", "he said").
  if (pronounGender) {
    const fromList = resolveFromCharacterList(
      pronounGender,
      characters,
      vocative?.addressed.toLowerCase() ?? null,
    );
    if (fromList) return fromList;

    const fromRecentGender = recentByGender[pronounGender];
    if (fromRecentGender && !isGenericSpeaker(fromRecentGender)) {
      return fromRecentGender;
    }

    if (vocative && (vocative.addressed === "Father" || vocative.addressed === "Mother")) {
      return pronounGender === "female" ? "Daughter" : "Son";
    }

    return pronounGender === "female" ? "Woman" : "Man";
  }

  // 4) Fallback to recent character when narration mentions no name/role/pronoun.
  if (recentCharacter && !isGenericSpeaker(recentCharacter)) {
    return recentCharacter;
  }
  if (previousQuoteSpeaker && !isGenericSpeaker(previousQuoteSpeaker)) {
    return previousQuoteSpeaker;
  }

  return null;
}

export function splitStoryIntoPreSplitChunks(
  story: string,
  minSentences: number,
  maxSentences: number,
  characters: CharacterEntry[] = [],
): PreSplitChunk[] {
  const normalized = story.replace(/\r\n?/g, "\n").trim();
  if (!normalized) return [];

  const paragraphs = normalized
    .split(/\n\s*\n+/)
    .map((p) => p.trim())
    .filter((p) => p.length > 0);

  interface SentenceBlock {
    rawText: string;
    rawSegments: Array<{ text: string; isQuote: boolean }>;
    paragraphEnd: boolean;
    paragraphIndex: number;
    sentenceIndex: number;
  }

  const allSentences: SentenceBlock[] = [];
  let globalSentenceIdx = 0;

  paragraphs.forEach((paragraph, pIndex) => {
    const rawSentences = splitParagraphIntoRawSentences(paragraph);
    rawSentences.forEach((rawSentence, sIndex) => {
      allSentences.push({
        rawText: rawSentence,
        rawSegments: splitSentenceByQuotes(rawSentence),
        paragraphEnd: sIndex === rawSentences.length - 1,
        paragraphIndex: pIndex,
        sentenceIndex: globalSentenceIdx++,
      });
    });
  });

  const flatSegments: PreSplitSegment[] = [];
  for (const sBlock of allSentences) {
    const total = sBlock.rawSegments.length;
    sBlock.rawSegments.forEach((seg, segIdx) => {
      const isLastInSentence = segIdx === total - 1;
      flatSegments.push({
        text: seg.text,
        isQuote: seg.isQuote,
        suggestedSpeaker: seg.isQuote ? "" : "Narrator",
        hint: null,
        sentenceIndex: sBlock.sentenceIndex,
        paragraphEnd: isLastInSentence && sBlock.paragraphEnd,
        isSuspenseLead: !seg.isQuote && SUSPENSE_LEAD_RE.test(seg.text),
      });
    });
  }

  let recentCharacter: string | null = null;
  const recentByGender: { female: string | null; male: string | null } = {
    female: null,
    male: null,
  };
  let previousQuoteSpeaker: string | null = null;

  // Build gender lookup from extracted character list.
  const genderMap = new Map<string, SpeakerGender>();
  for (const ch of characters) {
    if (!isGenericSpeaker(ch.name)) {
      genderMap.set(ch.name.toLowerCase(), ch.gender);
    }
  }

  const rememberCharacter = (name: string, fallbackGender: SpeakerGender = "unknown") => {
    if (isGenericSpeaker(name)) return;
    recentCharacter = name;
    const g = genderMap.get(name.toLowerCase()) ?? fallbackGender;
    if (g === "female") recentByGender.female = name;
    if (g === "male") recentByGender.male = name;
  };

  for (let i = 0; i < flatSegments.length; i++) {
    const seg = flatSegments[i];

    if (!seg.isQuote) {
      const names = extractCandidateNames(seg.text);
      if (names.length > 0) {
        for (const rawName of names) {
          const matched = matchCharacterByAlias(rawName, characters);
          const canonical = matched ? matched.name : rawName;
          rememberCharacter(canonical, matched?.gender ?? "unknown");
        }
      } else {
        const role = extractRoleLabel(seg.text);
        if (role) {
          const matched = matchCharacterByAlias(role.label, characters);
          rememberCharacter(matched ? matched.name : role.label, matched?.gender ?? role.gender);
        }
      }
      continue;
    }

    const prevSeg = i > 0 && !flatSegments[i - 1].isQuote ? flatSegments[i - 1] : null;
    const nextSeg =
      i + 1 < flatSegments.length && !flatSegments[i + 1].isQuote
        ? flatSegments[i + 1]
        : null;

    const sameSentenceNext =
      nextSeg && nextSeg.sentenceIndex === seg.sentenceIndex ? nextSeg : null;
    const sameSentencePrev =
      prevSeg && prevSeg.sentenceIndex === seg.sentenceIndex ? prevSeg : null;

    const sentenceBlock = allSentences.find((s) => s.sentenceIndex === seg.sentenceIndex);
    const sameSentenceHasNarration = Boolean(sameSentenceNext || sameSentencePrev);

    if (
      sentenceBlock &&
      looksLikeStandaloneTitleQuote(
        seg.text,
        sentenceBlock.sentenceIndex,
        sentenceBlock.paragraphIndex,
        sameSentenceHasNarration,
        nextSeg?.text ?? null,
      )
    ) {
      seg.isTitleQuote = true;
      seg.isQuote = false;
      seg.suggestedSpeaker = "Narrator";
      continue;
    }

    const orderedCandidates: Array<{ seg: PreSplitSegment; pick: "first" | "last" }> = [];
    if (sameSentenceNext) orderedCandidates.push({ seg: sameSentenceNext, pick: "first" });
    if (sameSentencePrev) orderedCandidates.push({ seg: sameSentencePrev, pick: "last" });
    if (prevSeg && prevSeg !== sameSentencePrev)
      orderedCandidates.push({ seg: prevSeg, pick: "last" });
    if (nextSeg && nextSeg !== sameSentenceNext)
      orderedCandidates.push({ seg: nextSeg, pick: "first" });

    let resolvedSpeaker: string | null = null;
    for (const candidate of orderedCandidates) {
      const found = resolveNameFromNarration(
        candidate.seg.text,
        seg.text,
        characters,
        recentCharacter,
        recentByGender,
        previousQuoteSpeaker,
        candidate.pick,
      );
      if (found && !isGenericSpeaker(found)) {
        resolvedSpeaker = found;
        break;
      }
    }

    if (!resolvedSpeaker) {
      const vocative = detectVocativeRole(seg.text);
      if (vocative?.impliedSpeaker) {
        resolvedSpeaker = vocative.impliedSpeaker;
      } else if (previousQuoteSpeaker && !isGenericSpeaker(previousQuoteSpeaker)) {
        resolvedSpeaker = previousQuoteSpeaker;
      } else if (recentCharacter && !isGenericSpeaker(recentCharacter)) {
        resolvedSpeaker = recentCharacter;
      } else if (characters.length > 0 && !isGenericSpeaker(characters[0].name)) {
        resolvedSpeaker = characters[0].name;
      } else {
        resolvedSpeaker = "Narrator";
      }
    }

    seg.suggestedSpeaker = resolvedSpeaker;
    if (resolvedSpeaker !== "Narrator") {
      previousQuoteSpeaker = resolvedSpeaker;
      rememberCharacter(resolvedSpeaker);
    }

    for (const candidate of orderedCandidates) {
      const detected = detectDialogueHint(candidate.seg.text, seg.text, candidate.pick);
      if (detected) {
        seg.hint = detected;
        break;
      }
    }
  }

  const segmentsBySentence = new Map<number, PreSplitSegment[]>();
  for (const seg of flatSegments) {
    const existing = segmentsBySentence.get(seg.sentenceIndex) ?? [];
    existing.push(seg);
    segmentsBySentence.set(seg.sentenceIndex, existing);
  }

  const paragraphSentenceGroups: SentenceBlock[][] = [];
  for (const sBlock of allSentences) {
    const prevGroup = paragraphSentenceGroups[paragraphSentenceGroups.length - 1];
    if (!prevGroup || prevGroup[0].paragraphIndex !== sBlock.paragraphIndex) {
      paragraphSentenceGroups.push([sBlock]);
    } else {
      prevGroup.push(sBlock);
    }
  }

  const blocks: SentenceBlock[][] = [];
  for (const pSentences of paragraphSentenceGroups) {
    if (pSentences.length <= maxSentences) {
      blocks.push(pSentences);
      continue;
    }

    let idx = 0;
    while (idx < pSentences.length) {
      const remaining = pSentences.length - idx;
      if (remaining <= maxSentences) {
        blocks.push(pSentences.slice(idx));
        break;
      }
      let take = maxSentences;
      const leftover = remaining - take;
      if (leftover > 0 && leftover < minSentences && remaining >= minSentences * 2) {
        take = Math.ceil(remaining / 2);
      }
      blocks.push(pSentences.slice(idx, idx + take));
      idx += take;
    }
  }

  const chunks: PreSplitChunk[] = [];
  let currentBlocks: SentenceBlock[][] = [];
  let currentSentenceCount = 0;

  const flush = () => {
    if (currentBlocks.length === 0) return;
    const chunkText = currentBlocks
      .map((block) => block.map((s) => s.rawText).join(" "))
      .join("\n\n");
    const chunkSegments = currentBlocks.flatMap((block) =>
      block.flatMap((s) => segmentsBySentence.get(s.sentenceIndex) ?? []),
    );
    chunks.push({ text: chunkText, segments: chunkSegments });
    currentBlocks = [];
    currentSentenceCount = 0;
  };

  for (const block of blocks) {
    if (currentSentenceCount > 0 && currentSentenceCount + block.length > maxSentences) {
      flush();
    }
    currentBlocks.push(block);
    currentSentenceCount += block.length;
  }
  flush();

  return chunks;
}
