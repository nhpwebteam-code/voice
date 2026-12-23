import { NextResponse } from "next/server";
import { mapSceneToAmbienceId } from "@/lib/ambience-config";
import {
  MOOD_DELIVERY_PROFILE,
  MOOD_TO_UI_VOICE,
  detectLineEmotion,
  detectStoryMood,
  type StoryMood,
} from "@/lib/emotion-detector";
import {
  annotateLinesWithBreaths,
  detectBreathEventsForLine,
} from "@/lib/gasp-detector";
import { directStoryPerformance } from "@/lib/voice-director";
import { LLM_CONFIG } from "@/lib/llm-config";
import {
  clampEmotionToStyle,
  getNarrationStyle,
  type NarrationStylePreset,
} from "@/lib/narration-styles";
import {
  FALLBACK_MAX_LINE_CHARS,
  FALLBACK_MIN_LINE_CHARS,
  isGenericSpeaker,
  needsLlmAnalysis,
  normalizeForFidelity,
  pauseMsForPunctuation,
  splitOversizedNarrationLines,
  splitStoryIntoPreSplitChunks,
  splitTextIntoSizedLines,
  type PreSplitChunk,
  type PreSplitSegment,
} from "@/lib/story-segments";
import {
  EMOTIONS,
  type CharacterEntry,
  type Emotion,
  type NarrationLine,
  type NarrationStyleSelection,
  type Pace,
  type SpeakerGender,
} from "@/types/narration";

const CHARACTER_SYSTEM_PROMPT = `Identify speaking characters for voice casting. JSON only.
Use real names or specific role labels (Daughter, Father, Mother, Girl, Boy, Old Man, Woman, Man). Never use Character, One, Speaker, Someone, Voice, or Narrator.
Use attribution ("she whispered"->female, "he said"->male) and dialogue clues ("Dad"->Father + Daughter/Son).
gender: female, male, or unknown. Include aliases (e.g. ["Dad"] for Father).`;

const CHARACTER_SCHEMA = {
  type: "object",
  properties: {
    characters: {
      type: "array",
      items: {
        type: "object",
        properties: {
          name: { type: "string" },
          gender: {
            type: "string",
            enum: ["female", "male", "unknown"],
          },
          aliases: {
            type: "array",
            items: { type: "string" },
          },
        },
        required: ["name", "gender", "aliases"],
        additionalProperties: false,
      },
    },
  },
  required: ["characters"],
  additionalProperties: false,
};

// Concise system prompt for fast local inference while preserving accuracy.
const SYSTEM_PROMPT = `You are an audiobook director. Tag each pre-split segment with speaker, emotion, intensity (0-1), pace (slow/normal/fast), pause_after_ms. Return JSON only.
Rules:
- Copy each segment's text verbatim and keep the exact id and order.
- narration/title_heading speaker MUST be "Narrator".
- dialogue speaker: use the matching name/role from the character list (never Character, One, Speaker, Unknown).
- emotion: one of ${EMOTIONS.join(", ")}.
- Dark/eerie/tense atmosphere (night, wind, creaking, silence, shadows, footsteps) = "suspense", not "sad".
- Follow any verb hint (whispered->whisper/slow; shouted/yelled->angry|excited/fast; giggled/laughed->happy; cried/sobbed->sad; gasped->surprise).
- Keep emotion continuity with prior context lines (never output context lines).
- pause_after_ms: 300-600 normally, 1000-1500 after "Then"/"Suddenly" or scene changes.
- Also include an optional short "scene" phrase describing the atmosphere (e.g. "rain at night", "forest", "fireplace", "tense", "ocean", "happy home", or "" if neutral).
Example:
Input: id:1 | dialogue | Daughter | hint: whisper,slow | text:"\\"Dad, did you hear that?\\""
Output: {"scene":"tense","lines":[{"id":1,"speaker":"Daughter","text":"\\"Dad, did you hear that?\\"","emotion":"whisper","intensity":0.6,"pace":"slow","pause_after_ms":300}]}`;

const OUTPUT_FORMAT_SCHEMA = {
  type: "object",
  properties: {
    scene: { type: "string" },
    lines: {
      type: "array",
      items: {
        type: "object",
        properties: {
          id: { type: "integer" },
          speaker: { type: "string" },
          text: { type: "string" },
          emotion: {
            type: "string",
            enum: [...EMOTIONS],
          },
          intensity: { type: "number" },
          pace: {
            type: "string",
            enum: ["slow", "normal", "fast"],
          },
          pause_after_ms: { type: "integer" },
        },
        required: [
          "id",
          "speaker",
          "text",
          "emotion",
          "intensity",
          "pace",
          "pause_after_ms",
        ],
        additionalProperties: false,
      },
    },
  },
  required: ["lines"],
  additionalProperties: false,
};

const VALID_EMOTIONS = new Set<Emotion>(EMOTIONS);
const VALID_PACES = new Set<Pace>(["slow", "normal", "fast"]);
const VALID_GENDERS = new Set<SpeakerGender>(["female", "male", "unknown"]);

function isValidLine(item: unknown): item is NarrationLine {
  if (typeof item !== "object" || item === null) return false;
  const record = item as Record<string, unknown>;
  return (
    typeof record.id === "number" &&
    Number.isInteger(record.id) &&
    typeof record.speaker === "string" &&
    record.speaker.trim().length > 0 &&
    typeof record.text === "string" &&
    record.text.length > 0 &&
    typeof record.emotion === "string" &&
    VALID_EMOTIONS.has(record.emotion as Emotion) &&
    typeof record.intensity === "number" &&
    Number.isFinite(record.intensity) &&
    typeof record.pace === "string" &&
    VALID_PACES.has(record.pace as Pace) &&
    typeof record.pause_after_ms === "number" &&
    Number.isInteger(record.pause_after_ms) &&
    record.pause_after_ms >= 0
  );
}

interface OllamaChatResponse {
  message?: { content?: string };
  error?: string;
}

class OllamaUnavailableError extends Error {}

async function callOllamaJson(
  system: string,
  userPrompt: string,
  format: Record<string, unknown>,
): Promise<unknown | null> {
  const endpoint = `${LLM_CONFIG.baseUrl.replace(/\/$/, "")}/api/chat`;

  let response: Response;
  try {
    response = await fetch(endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        model: LLM_CONFIG.model,
        stream: LLM_CONFIG.stream,
        think: LLM_CONFIG.think,
        keep_alive: LLM_CONFIG.keepAlive,
        format,
        options: {
          temperature: LLM_CONFIG.temperature,
          num_ctx: LLM_CONFIG.numCtx,
        },
        messages: [
          { role: "system", content: system },
          { role: "user", content: userPrompt },
        ],
      }),
    });
  } catch (err) {
    console.error("[/api/analyze] Ollama fetch error:", err);
    throw new OllamaUnavailableError(
      `Could not reach local Ollama server at ${LLM_CONFIG.baseUrl}. Make sure Ollama is running.`,
    );
  }

  const payload = (await response
    .json()
    .catch(() => null)) as OllamaChatResponse | null;

  if (!response.ok) {
    console.error("[/api/analyze] Ollama HTTP error:", response.status, payload);
    throw new OllamaUnavailableError(
      payload?.error ??
        `Ollama returned HTTP ${response.status} for model "${LLM_CONFIG.model}".`,
    );
  }

  const content = payload?.message?.content;
  if (typeof content !== "string" || content.trim().length === 0) {
    return null;
  }

  try {
    return JSON.parse(content);
  } catch {
    return null;
  }
}

async function extractCharacters(story: string): Promise<CharacterEntry[]> {
  const excerpt = story.slice(0, 6000);
  const parsed = await callOllamaJson(
    CHARACTER_SYSTEM_PROMPT,
    `Extract speaking characters and genders:\n\n${excerpt}`,
    CHARACTER_SCHEMA,
  );

  const rawChars =
    typeof parsed === "object" && parsed !== null && "characters" in parsed
      ? (parsed as { characters: unknown }).characters
      : null;

  if (!Array.isArray(rawChars)) return [];

  const seen = new Set<string>();
  const characters: CharacterEntry[] = [];

  for (const item of rawChars) {
    if (typeof item !== "object" || item === null) continue;
    const rec = item as Record<string, unknown>;
    const name = typeof rec.name === "string" ? rec.name.trim() : "";
    if (!name || isGenericSpeaker(name)) continue;

    const lower = name.toLowerCase();
    if (seen.has(lower)) continue;
    seen.add(lower);

    const gender: SpeakerGender =
      typeof rec.gender === "string" && VALID_GENDERS.has(rec.gender as SpeakerGender)
        ? (rec.gender as SpeakerGender)
        : "unknown";

    const aliases = Array.isArray(rec.aliases)
      ? rec.aliases
          .filter((a): a is string => typeof a === "string")
          .map((a) => a.trim())
          .filter((a) => a.length > 0 && a.toLowerCase() !== lower && !isGenericSpeaker(a))
      : [];

    characters.push({ name, gender, aliases });
  }

  return characters;
}

async function requestOllamaChunk(
  userPrompt: string,
): Promise<{ lines: NarrationLine[]; scene: string | null } | null> {
  const parsed = await callOllamaJson(
    SYSTEM_PROMPT,
    userPrompt,
    OUTPUT_FORMAT_SCHEMA,
  );
  if (!parsed) return null;

  const rawLines = Array.isArray(parsed)
    ? parsed
    : typeof parsed === "object" && parsed !== null && "lines" in parsed
      ? (parsed as { lines: unknown }).lines
      : null;

  const rawScene =
    typeof parsed === "object" && parsed !== null && "scene" in parsed
      ? (parsed as { scene?: unknown }).scene
      : null;
  const scene =
    typeof rawScene === "string" && rawScene.trim().length > 0
      ? rawScene.trim().slice(0, 80)
      : null;

  if (
    !Array.isArray(rawLines) ||
    rawLines.length === 0 ||
    !rawLines.every(isValidLine)
  ) {
    return null;
  }

  return { lines: rawLines, scene };
}

function buildNeutralLine(
  segment: PreSplitSegment,
  id: number,
  isLastInChunk: boolean,
  isLastChunk: boolean,
  style: NarrationStylePreset | null,
  prevEmotion?: Emotion,
  mood: StoryMood = "neutral",
): NarrationLine {
  const detected = detectLineEmotion(segment.text, prevEmotion);
  let emotion: Emotion = detected?.emotion ?? "neutral";
  let intensity = detected?.intensity ?? 0.35;
  let pace: Pace = detected?.pace ?? "normal";

  if (segment.hint) {
    if (!segment.hint.emotions.includes(emotion)) {
      emotion = segment.hint.fallbackEmotion;
    }
    if (segment.hint.pace) {
      pace = segment.hint.pace;
    }
    intensity = Math.max(intensity, 0.72);
  }

  emotion = clampEmotionToStyle(emotion, intensity, "Narrator", style);

  let pause = pauseMsForPunctuation(
    segment.text,
    segment.paragraphEnd && (!isLastChunk || isLastInChunk),
  );
  if (detected?.pauseHintMs) {
    pause = Math.max(pause, detected.pauseHintMs);
  }
  if (segment.isSuspenseLead) {
    pause = Math.max(pause, 1200);
  }
  const pauseMult = style ? style.pauseMultiplier : MOOD_DELIVERY_PROFILE[mood].pauseMultiplier;
  pause = Math.max(150, Math.round(pause * pauseMult));

  return {
    id,
    speaker: "Narrator",
    text: segment.text,
    emotion,
    intensity,
    pace,
    pause_after_ms: pause,
  };
}

function buildSizedFallbackForSegment(
  segment: PreSplitSegment,
  startingId: number,
  style: NarrationStylePreset | null,
  prevEmotion?: Emotion,
  mood: StoryMood = "neutral",
): NarrationLine[] {
  const sized = splitTextIntoSizedLines(
    segment.text,
    segment.paragraphEnd,
    FALLBACK_MIN_LINE_CHARS,
    FALLBACK_MAX_LINE_CHARS,
  );
  const parts =
    sized.length > 0
      ? sized
      : [
          {
            text: segment.text,
            pause_after_ms: pauseMsForPunctuation(segment.text, segment.paragraphEnd),
          },
        ];

  const pauseMult = style ? style.pauseMultiplier : MOOD_DELIVERY_PROFILE[mood].pauseMultiplier;
  let lastEmotion: Emotion | undefined = prevEmotion;

  return parts.map((part, idx) => {
    const detected = detectLineEmotion(part.text, lastEmotion);
    let emotion: Emotion = detected?.emotion ?? "neutral";
    let intensity = detected?.intensity ?? 0.35;
    let pace: Pace = detected?.pace ?? "normal";

    if (segment.hint) {
      if (!segment.hint.emotions.includes(emotion)) {
        emotion = segment.hint.fallbackEmotion;
      }
      if (segment.hint.pace) {
        pace = segment.hint.pace;
      }
      intensity = Math.max(intensity, 0.72);
    }

    emotion = clampEmotionToStyle(emotion, intensity, "Narrator", style);
    if (emotion !== "neutral") lastEmotion = emotion;

    let pause = part.pause_after_ms;
    if (detected?.pauseHintMs) {
      pause = Math.max(pause, detected.pauseHintMs);
    }
    if (segment.isSuspenseLead && idx === 0) {
      pause = Math.max(pause, 1200);
    }

    return {
      id: startingId + idx,
      speaker: segment.isQuote && !segment.isTitleQuote && !isGenericSpeaker(segment.suggestedSpeaker)
        ? segment.suggestedSpeaker
        : "Narrator",
      text: part.text,
      emotion,
      intensity,
      pace,
      pause_after_ms: Math.max(150, Math.round(pause * pauseMult)),
    };
  });
}

function canonicalizeSpeaker(
  rawSpeaker: string,
  characters: CharacterEntry[],
): string {
  const trimmed = rawSpeaker.trim();
  if (!trimmed) return "";
  const lower = trimmed.toLowerCase();

  for (const ch of characters) {
    if (ch.name.toLowerCase() === lower) return ch.name;
    if (ch.aliases?.some((a) => a.toLowerCase() === lower)) return ch.name;
  }
  return trimmed;
}

function applySegmentRules(
  item: NarrationLine,
  segment: PreSplitSegment,
  characters: CharacterEntry[],
  id: number,
  lastValidCharacter: { value: string | null },
  style: NarrationStylePreset | null,
): NarrationLine {
  let speaker = "Narrator";

  if (segment.isTitleQuote || !segment.isQuote) {
    speaker = "Narrator";
  } else {
    const llmSpeaker = canonicalizeSpeaker(item.speaker, characters);
    const suggested = canonicalizeSpeaker(segment.suggestedSpeaker, characters);

    if (llmSpeaker && !isGenericSpeaker(llmSpeaker)) {
      speaker = llmSpeaker;
    } else if (suggested && !isGenericSpeaker(suggested)) {
      speaker = suggested;
    } else if (lastValidCharacter.value && !isGenericSpeaker(lastValidCharacter.value)) {
      speaker = lastValidCharacter.value;
    } else if (characters.length > 0 && !isGenericSpeaker(characters[0].name)) {
      speaker = characters[0].name;
    }
  }

  if (speaker !== "Narrator" && !isGenericSpeaker(speaker)) {
    lastValidCharacter.value = speaker;
  }

  let emotion: Emotion = item.emotion;
  let pace: Pace = item.pace;
  let intensity = Math.min(1, Math.max(0, Number(item.intensity.toFixed(2))));

  // Rescue flat "neutral" LLM output when the line clearly carries strong emotional cues.
  if (emotion === "neutral") {
    const detected = detectLineEmotion(segment.text);
    if (detected && detected.score >= 2.2) {
      emotion = detected.emotion;
      intensity = Math.max(intensity, detected.intensity);
      pace = detected.pace;
    }
  }

  if (segment.hint) {
    if (!segment.hint.emotions.includes(emotion)) {
      emotion = segment.hint.fallbackEmotion;
    }
    if (segment.hint.pace && pace !== segment.hint.pace) {
      pace = segment.hint.pace;
    }
    intensity = Math.max(intensity, 0.72);
  }

  emotion = clampEmotionToStyle(emotion, intensity, speaker, style);

  // Horror/Thriller: push sudden scare lines to fast pace.
  if (
    style?.fastScareLines &&
    (emotion === "surprise" || (emotion === "fear" && intensity >= 0.75) || /!/.test(segment.text))
  ) {
    pace = "fast";
  }

  let pauseAfterMs = item.pause_after_ms;
  if (segment.isSuspenseLead && pauseAfterMs < 1000) {
    pauseAfterMs = 1200;
  }
  if (style) {
    pauseAfterMs = Math.max(150, Math.round(pauseAfterMs * style.pauseMultiplier));
  }

  return {
    id,
    speaker,
    text: segment.text,
    emotion,
    intensity,
    pace,
    pause_after_ms: pauseAfterMs,
  };
}

function formatSubsetForPrompt(
  entries: Array<{ id: number; segment: PreSplitSegment }>,
): string {
  return entries
    .map(({ id, segment }) => {
      const type = segment.isTitleQuote
        ? "title_heading"
        : segment.isQuote
          ? "dialogue"
          : "narration";
      const parts = [`id:${id}`, type, `speaker:${segment.suggestedSpeaker}`];
      if (segment.hint) {
        const e = segment.hint.emotions.join("|");
        const p = segment.hint.pace ? `,${segment.hint.pace}` : "";
        parts.push(`hint:${e}${p}`);
      }
      if (segment.isSuspenseLead) {
        parts.push("pause:1000-1500");
      }
      parts.push(`text:${JSON.stringify(segment.text)}`);
      return `- ${parts.join(" | ")}`;
    })
    .join("\n");
}

function buildSubsetPrompt(
  entries: Array<{ id: number; segment: PreSplitSegment }>,
  chunkIndex: number,
  totalChunks: number,
  characters: CharacterEntry[],
  contextLines: NarrationLine[],
  isRetry: boolean,
  style: NarrationStylePreset | null,
): string {
  const parts: string[] = [
    `Chunk ${chunkIndex + 1}/${totalChunks}. Return ${entries.length} items with exact ids: ${entries.map((e) => e.id).join(", ")}.`,
  ];

  if (style) {
    parts.push(
      `Story style: ${style.label}. ${style.promptTone} Allowed emotions: ${style.allowedEmotions.join(", ")}.`,
    );
  }

  if (characters.length > 0) {
    parts.push(
      `Characters: ${characters.map((c) => `${c.name}(${c.gender})`).join(", ")}`,
    );
  }

  if (isRetry) {
    parts.push(
      "RETRY: Previous output did not match verbatim text. Copy every segment's text exactly.",
    );
  }

  if (contextLines.length > 0) {
    parts.push(
      "Prior context (do NOT output):",
      JSON.stringify(contextLines),
    );
  }

  parts.push("Segments:", formatSubsetForPrompt(entries));
  return parts.join("\n\n");
}

function matchesExpectedSubset(
  entries: Array<{ id: number; segment: PreSplitSegment }>,
  lines: NarrationLine[],
): boolean {
  if (lines.length !== entries.length) return false;
  const expected = normalizeForFidelity(entries.map((e) => e.segment.text).join(" "));
  const actual = normalizeForFidelity(lines.map((l) => l.text).join(" "));
  return expected === actual;
}

async function analyzeSingleChunk(
  chunk: PreSplitChunk,
  chunkIndex: number,
  totalChunks: number,
  characters: CharacterEntry[],
  contextLines: NarrationLine[],
  startingId: number,
  lastValidCharacter: { value: string | null },
  style: NarrationStylePreset | null,
  mood: StoryMood = "neutral",
): Promise<{ lines: NarrationLine[]; usedFallback: boolean; llmCount: number }> {
  const isLastChunk = chunkIndex === totalChunks - 1;

  // Partition easy neutral narration vs dialogue/emotional segments that need the LLM.
  const toAnalyze: Array<{ localIdx: number; id: number; segment: PreSplitSegment }> = [];
  const results = new Array<NarrationLine>(chunk.segments.length);
  let lastCtxEmotion: Emotion | undefined = contextLines[contextLines.length - 1]?.emotion;

  chunk.segments.forEach((segment, localIdx) => {
    const id = startingId + localIdx;
    if (needsLlmAnalysis(segment)) {
      toAnalyze.push({ localIdx, id, segment });
    } else {
      const line = buildNeutralLine(
        segment,
        id,
        localIdx === chunk.segments.length - 1,
        isLastChunk,
        style,
        lastCtxEmotion,
        mood,
      );
      if (line.emotion !== "neutral") lastCtxEmotion = line.emotion;
      results[localIdx] = line;
    }
  });

  if (toAnalyze.length === 0) {
    return { lines: results, usedFallback: false, llmCount: 0 };
  }

  let usedFallback = false;
  const firstPrompt = buildSubsetPrompt(
    toAnalyze,
    chunkIndex,
    totalChunks,
    characters,
    contextLines,
    false,
    style,
  );
  const firstResult = await requestOllamaChunk(firstPrompt);
  const firstCandidate = firstResult?.lines ?? null;
  let chunkScene: string | null = firstResult?.scene ?? null;
  let chunkAmbienceId: string | null = mapSceneToAmbienceId(chunkScene);

  if (firstCandidate && matchesExpectedSubset(toAnalyze, firstCandidate)) {
    toAnalyze.forEach((entry, i) => {
      results[entry.localIdx] = applySegmentRules(
        firstCandidate[i],
        entry.segment,
        characters,
        entry.id,
        lastValidCharacter,
        style,
      );
    });
  } else {
    // Retry once with smaller sub-chunks (3–4 sentences/segments each) before falling back.
    const subChunkSize = toAnalyze.length > 4 ? Math.ceil(toAnalyze.length / 2) : 3;
    const subGroups: Array<typeof toAnalyze> = [];
    for (let s = 0; s < toAnalyze.length; s += subChunkSize) {
      subGroups.push(toAnalyze.slice(s, s + subChunkSize));
    }

    let subContext = contextLines;
    for (const subGroup of subGroups) {
      const retryPrompt = buildSubsetPrompt(
        subGroup,
        chunkIndex,
        totalChunks,
        characters,
        subContext,
        true,
        style,
      );
      const retryResult = await requestOllamaChunk(retryPrompt);
      const retryCandidate = retryResult?.lines ?? null;
      if (!chunkScene && retryResult?.scene) {
        chunkScene = retryResult.scene;
        chunkAmbienceId = mapSceneToAmbienceId(chunkScene);
      }

      if (retryCandidate && matchesExpectedSubset(subGroup, retryCandidate)) {
        const applied: NarrationLine[] = [];
        subGroup.forEach((entry, i) => {
          const line = applySegmentRules(
            retryCandidate[i],
            entry.segment,
            characters,
            entry.id,
            lastValidCharacter,
            style,
          );
          results[entry.localIdx] = line;
          applied.push(line);
        });
        subContext = applied.slice(-LLM_CONFIG.contextLinesCount);
      } else {
        usedFallback = true;
        subGroup.forEach((entry) => {
          const fallbackParts = buildSizedFallbackForSegment(
            entry.segment,
            entry.id,
            style,
            subContext[subContext.length - 1]?.emotion,
            mood,
          );
          results[entry.localIdx] = fallbackParts[0];
          // Attach any extra split parts cleanly right after via final flattening below.
          if (fallbackParts.length > 1) {
            (results[entry.localIdx] as NarrationLine & { __extra?: NarrationLine[] }).__extra =
              fallbackParts.slice(1);
          }
        });
      }
    }
  }

  // Flatten any multi-part fallback lines & split any LLM line longer than 180 chars.
  const flattened: NarrationLine[] = [];
  for (const line of results) {
    if (!line) continue;
    const withExtra = line as NarrationLine & { __extra?: NarrationLine[] };
    const extras = withExtra.__extra;
    const cleanLine: NarrationLine = {
      id: line.id,
      speaker: line.speaker,
      text: line.text,
      emotion: line.emotion,
      intensity: line.intensity,
      pace: line.pace,
      pause_after_ms: line.pause_after_ms,
      ...(chunkScene ? { scene: chunkScene } : {}),
      ...(chunkAmbienceId ? { ambienceId: chunkAmbienceId } : {}),
    };
    flattened.push(cleanLine);
    if (extras && extras.length > 0) {
      flattened.push(...extras);
    }
  }

  const sizedFinal = splitOversizedNarrationLines(
    flattened,
    FALLBACK_MAX_LINE_CHARS,
  ).map((line, idx) => ({
    ...line,
    id: startingId + idx,
  }));

  return { lines: sizedFinal, usedFallback, llmCount: toAnalyze.length };
}

export async function POST(request: Request) {
  const totalStart = Date.now();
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

  const story =
    typeof body === "object" && body !== null && "story" in body
      ? (body as { story: unknown }).story
      : undefined;
  const wantStream =
    typeof body === "object" &&
    body !== null &&
    "stream" in body &&
    (body as { stream: unknown }).stream === true;
  const requestedStyle =
    typeof body === "object" && body !== null && "styleId" in body
      ? ((body as { styleId: unknown }).styleId as NarrationStyleSelection)
      : null;

  if (typeof story !== "string" || story.trim().length === 0) {
    return NextResponse.json(
      { error: "Please provide non-empty story text." },
      { status: 400 },
    );
  }

  // Keep null when user didn't pick a story type so ALL detected emotions stay alive
  // and each story chooses a fitting distinct narrator voice from its mood.
  const activeStyle: NarrationStylePreset | null = getNarrationStyle(requestedStyle);
  const resolvedStyleId = activeStyle?.id ?? null;
  const storyMood: StoryMood = detectStoryMood(story);
  const moodVoice = activeStyle?.narratorVoice ?? MOOD_TO_UI_VOICE[storyMood];

  const hasQuotes = /[“”"]/.test(story);

  // Only run LLM casting pass when there is dialogue to cast.
  let characters: CharacterEntry[] = [];
  if (hasQuotes) {
    const castStart = Date.now();
    try {
      characters = await extractCharacters(story);
      if (isDev) {
        console.log(
          `[perf:analyze] cast extraction took ${Date.now() - castStart}ms (${characters.length} characters)`,
        );
      }
    } catch (error) {
      if (error instanceof OllamaUnavailableError) {
        console.warn(
          "[/api/analyze] Ollama unavailable during cast extraction; continuing with code fallback:",
          error.message,
        );
      } else {
        console.error("[/api/analyze] Character extraction failed:", error);
      }
    }
  }

  const chunks = splitStoryIntoPreSplitChunks(
    story,
    LLM_CONFIG.minSentencesPerChunk,
    LLM_CONFIG.maxSentencesPerChunk,
    characters,
  );
  if (chunks.length === 0) {
    return NextResponse.json(
      { error: "Please provide non-empty story text." },
      { status: 400 },
    );
  }

  // Streaming NDJSON mode for progressive chunk-by-chunk playback.
  if (wantStream) {
    const encoder = new TextEncoder();
    const stream = new ReadableStream({
      async start(controller) {
        const emit = (payload: Record<string, unknown>) => {
          controller.enqueue(encoder.encode(`${JSON.stringify(payload)}\n`));
        };

        try {
          emit({
            type: "meta",
            totalChunks: chunks.length,
            styleId: resolvedStyleId,
            storyMood,
            moodVoice,
            characters: characters.map((c) => ({
              name: c.name,
              gender: c.gender,
            })),
          });

          const allLines: NarrationLine[] = [];
          const contextPool: NarrationLine[] = [];
          const lastValidCharacter = { value: null as string | null };
          let fallbackChunks = 0;
          let lastBreathLineIndex = -999;
          let lastBreathType: NonNullable<NarrationLine["breath_events"]>[number]["type"] | null = null;
          const recentBreathIndices: number[] = [];

          for (let i = 0; i < chunks.length; i++) {
            const chunkStart = Date.now();
            const contextLines = contextPool.slice(-LLM_CONFIG.contextLinesCount);
            const nextId = allLines.length + 1;

            let chunkResult: { lines: NarrationLine[]; usedFallback: boolean; llmCount: number };
            try {
              chunkResult = await analyzeSingleChunk(
                chunks[i],
                i,
                chunks.length,
                characters,
                contextLines,
                nextId,
                lastValidCharacter,
                activeStyle,
                storyMood,
              );
            } catch (chunkErr) {
              if (chunkErr instanceof OllamaUnavailableError) {
                console.warn(
                  `[/api/analyze] Ollama unavailable for chunk ${i + 1}/${chunks.length}; using code fallback`,
                );
                const fbLines: NarrationLine[] = [];
                let prevEm: Emotion | undefined = contextLines[contextLines.length - 1]?.emotion;
                for (const seg of chunks[i].segments) {
                  const parts = buildSizedFallbackForSegment(
                    seg,
                    nextId + fbLines.length,
                    activeStyle,
                    prevEm,
                    storyMood,
                  );
                  const last = parts[parts.length - 1];
                  if (last && last.emotion !== "neutral") prevEm = last.emotion;
                  fbLines.push(...parts);
                }
                chunkResult = {
                  lines: fbLines.map((l, idx) => ({ ...l, id: nextId + idx })),
                  usedFallback: true,
                  llmCount: 0,
                };
              } else {
                throw chunkErr;
              }
            }
            const { lines, usedFallback, llmCount } = chunkResult;

            if (usedFallback) fallbackChunks += 1;

            // Context-aware gasp & emotional breath detection across rolling history (never modifies text).
            const breathedLines: NarrationLine[] = lines.map((line, localIdx) => {
              const globalIdx = allLines.length + localIdx;
              const prevLines = [...allLines, ...lines.slice(0, localIdx)].slice(-2);
              const nextLine = localIdx + 1 < lines.length ? lines[localIdx + 1] : null;
              const events = detectBreathEventsForLine(line, {
                prevLines,
                nextLine,
                storyMood,
                lineIndex: globalIdx,
                lastBreathLineIndex,
                lastBreathType,
                recentBreathIndices,
              });
              if (events.length > 0) {
                lastBreathLineIndex = globalIdx;
                lastBreathType = events[0].type;
                recentBreathIndices.push(globalIdx);
                return { ...line, breath_events: events };
              }
              return line;
            });

            // Voice Director enrichment: micro-emotions, dialogue acting, cinematic pauses, scene atmosphere.
            const lookbehind = allLines.slice(-2);
            const directedWindow = directStoryPerformance(
              [...lookbehind, ...breathedLines],
              {
                characters,
                storyMood,
                stylePauseMultiplier: activeStyle
                  ? activeStyle.pauseMultiplier
                  : MOOD_DELIVERY_PROFILE[storyMood].pauseMultiplier,
              },
            );
            const enrichedLines = directedWindow.slice(lookbehind.length);

            for (const line of enrichedLines) {
              allLines.push(line);
              if (!usedFallback) contextPool.push(line);
            }

            const elapsedMs = Date.now() - chunkStart;
            if (isDev) {
              const breathsInChunk = enrichedLines.reduce(
                (acc, l) => acc + (l.breath_events?.length ?? 0),
                0,
              );
              console.log(
                `[perf:analyze] chunk ${i + 1}/${chunks.length} took ${elapsedMs}ms (llm=${llmCount}/${lines.length}, skipped=${lines.length - llmCount}, breaths=${breathsInChunk}, fallback=${usedFallback})`,
              );
            }

            emit({
              type: "chunk",
              index: i,
              totalChunks: chunks.length,
              lines: enrichedLines,
              fallbackUsed: usedFallback,
              elapsedMs,
            });
          }

          const textPreserved =
            normalizeForFidelity(allLines.map((l) => l.text).join(" ")) ===
            normalizeForFidelity(story);
          const totalElapsedMs = Date.now() - totalStart;

          if (isDev) {
            console.log(
              `[perf:analyze] total ${totalElapsedMs}ms (${chunks.length} chunks, ${allLines.length} lines)`,
            );
          }

          emit({
            type: "done",
            totalLines: allLines.length,
            textPreserved,
            fallbackChunks,
            elapsedMs: totalElapsedMs,
          });
        } catch (error) {
          console.error("[/api/analyze] Stream error:", error);
          const message =
            error instanceof OllamaUnavailableError
              ? error.message
              : "Unexpected error while preparing story.";
          emit({ type: "error", message });
        } finally {
          controller.close();
        }
      },
    });

    return new Response(stream, {
      headers: {
        "Content-Type": "application/x-ndjson; charset=utf-8",
        "Cache-Control": "no-cache, no-transform",
      },
    });
  }

  // Standard non-streaming mode (raw JSON array response).
  const allLines: NarrationLine[] = [];
  const contextPool: NarrationLine[] = [];
  const lastValidCharacter = { value: null as string | null };
  let fallbackChunks = 0;

  for (let i = 0; i < chunks.length; i++) {
    const chunkStart = Date.now();
    const contextLines = contextPool.slice(-LLM_CONFIG.contextLinesCount);
    const nextId = allLines.length + 1;

    try {
      const { lines, usedFallback, llmCount } = await analyzeSingleChunk(
        chunks[i],
        i,
        chunks.length,
        characters,
        contextLines,
        nextId,
        lastValidCharacter,
        activeStyle,
        storyMood,
      );

      if (usedFallback) fallbackChunks += 1;

      for (const line of lines) {
        allLines.push(line);
        if (!usedFallback) contextPool.push(line);
      }

      if (isDev) {
        console.log(
          `[perf:analyze] chunk ${i + 1}/${chunks.length} took ${Date.now() - chunkStart}ms (llm=${llmCount}/${lines.length}, skipped=${lines.length - llmCount}, fallback=${usedFallback})`,
        );
      }
    } catch (error) {
      if (error instanceof OllamaUnavailableError) {
        console.warn(
          `[/api/analyze] Ollama unavailable for chunk ${i + 1}/${chunks.length}; using code fallback`,
        );
        const fbLines: NarrationLine[] = [];
        let prevEm: Emotion | undefined = contextLines[contextLines.length - 1]?.emotion;
        for (const seg of chunks[i].segments) {
          const parts = buildSizedFallbackForSegment(
            seg,
            nextId + fbLines.length,
            activeStyle,
            prevEm,
            storyMood,
          );
          const last = parts[parts.length - 1];
          if (last && last.emotion !== "neutral") prevEm = last.emotion;
          fbLines.push(...parts);
        }
        fallbackChunks += 1;
        for (let k = 0; k < fbLines.length; k++) {
          allLines.push({ ...fbLines[k], id: nextId + k });
        }
        continue;
      }
      console.error("[/api/analyze] Unexpected chunk error:", error);
      return NextResponse.json(
        { error: "Unexpected error while preparing story." },
        { status: 502 },
      );
    }
  }

  // Context-aware gasp & emotional breath annotation + full Voice Director pass (never modifies text).
  const breathedLines = annotateLinesWithBreaths(allLines, { storyMood });
  const annotatedLines = directStoryPerformance(breathedLines, {
    characters,
    storyMood,
    stylePauseMultiplier: activeStyle
      ? activeStyle.pauseMultiplier
      : MOOD_DELIVERY_PROFILE[storyMood].pauseMultiplier,
  });
  const totalBreaths = annotatedLines.reduce(
    (sum, l) => sum + (l.breath_events?.length ?? 0),
    0,
  );

  const textPreserved =
    normalizeForFidelity(annotatedLines.map((line) => line.text).join(" ")) ===
    normalizeForFidelity(story);

  if (isDev) {
    console.log(
      `[perf:analyze] total ${Date.now() - totalStart}ms (${chunks.length} chunks, ${annotatedLines.length} lines, ${totalBreaths} breaths)`,
    );
  }

  const encodedCharacters = Buffer.from(
    JSON.stringify(
      characters.map((c) => ({ name: c.name, gender: c.gender })),
    ),
    "utf8",
  ).toString("base64");

  return NextResponse.json(annotatedLines, {
    headers: {
      "X-Text-Preserved": String(textPreserved),
      "X-Chunk-Count": String(chunks.length),
      "X-Fallback-Chunks": String(fallbackChunks),
      "X-Breath-Events": String(totalBreaths),
      "X-Model-Used": LLM_CONFIG.model,
      "X-Characters": encodedCharacters,
      "X-Story-Mood": storyMood,
      "X-Mood-Voice": moodVoice,
      ...(resolvedStyleId ? { "X-Narration-Style": resolvedStyleId } : {}),
    },
  });
}
