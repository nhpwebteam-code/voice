"use client";

import type { User } from "@supabase/supabase-js";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
} from "react";
import {
  BrandLogo,
  EMOTION_THEME,
  MobileBottomNav,
  STORY_TYPE_THEME,
  SparkleIcon,
  TopNavPills,
  VOICE_AVATAR_GRADIENTS,
  WaveformIndicator,
  getSpeakerGradient,
} from "@/components/AppShellBits";
import { AuthControls } from "@/components/AuthControls";
import { FileUploadDropzone } from "@/components/FileUploadDropzone";
import { VoiceRecorderModal } from "@/components/VoiceRecorderModal";
import {
  DEFAULT_AMBIENCE_SETTINGS,
  type AmbienceSettings,
  type AmbienceTrack,
} from "@/lib/ambience-config";
import {
  defaultTitleFromStory,
  deleteBookCompletely,
  renameBook,
  saveBookToLibrary,
} from "@/lib/books-api";
import {
  getNarrationStyle,
  NARRATION_STYLE_LIST,
  VOICE_OPTIONS,
} from "@/lib/narration-styles";
import {
  DEFAULT_PRONUNCIATIONS,
  loadCustomPronunciations,
  saveCustomPronunciations,
} from "@/lib/pronunciation";
import {
  buildReaderSessionFromChunks,
  clearReaderSession,
  saveReaderSession,
} from "@/lib/reader-session";
import type {
  CharacterEntry,
  CustomVoiceScope,
  LocalTtsQuality,
  NarrationLine,
  NarrationStyleSelection,
  PdfDocumentLayout,
  SpeakResponse,
  SpokenLine,
} from "@/types/narration";

const PIPELINE_STEPS = [
  {
    id: 1,
    title: "Your Story, Word for Word",
    tag: "Faithful",
    detail:
      "Every sentence, pause, and piece of dialogue is kept just as you wrote it.",
  },
  {
    id: 2,
    title: "Distinct Character Voices",
    tag: "Voices",
    detail:
      "The narrator tells the tale while each character speaks in a voice of their own.",
  },
  {
    id: 3,
    title: "Real Emotion & Feeling",
    tag: "Feeling",
    detail:
      "Whispers, laughter, suspense, and tender moments flow naturally from line to line.",
  },
  {
    id: 4,
    title: "Calm, Natural Rhythm",
    tag: "Pacing",
    detail:
      "Thoughtful pauses between moments and scene changes make every story easy to listen to.",
  },
];

const PACE_LABELS: Record<NarrationLine["pace"], string> = {
  slow: "Slow",
  normal: "Normal",
  fast: "Fast",
};

const FRIENDLY_ANALYZE_ERROR =
  "Something went wrong while preparing your story. Please try again.";
const FRIENDLY_SPEAK_ERROR =
  "Something went wrong while recording the voices. Please try again.";

const VOICE_CONCURRENCY = 1;
const CUSTOM_VOICE_STORAGE_KEY = "narria_custom_voice_id_v1";

async function runVoiceCloneTestRequest(voiceId: string) {
  const t0 = performance.now();
  const resp = await fetch("/api/speak", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      customVoiceId: voiceId,
      customVoiceScope: "narrator",
      quality: "expressive",
      omitTrailingSilence: true,
      bypassCache: true,
      lines: [
        {
          id: 1,
          speaker: "Narrator",
          text: "Hello! This is a quick test of your saved voice for storytelling.",
          emotion: "happy",
          intensity: 0.7,
          pace: "normal",
          pause_after_ms: 0,
        },
      ],
    }),
  });
  const elapsed = Math.round(performance.now() - t0);
  const data = (await resp.json().catch(() => null)) as
    | (SpeakResponse & { error?: string; debugError?: string })
    | null;
  return { ok: resp.ok, status: resp.status, elapsed, data };
}

class SpeakLineError extends Error {
  readonly debugError: string;
  constructor(message: string, debugError: string) {
    super(message);
    this.debugError = debugError;
  }
}

interface FailedLineInfo {
  error: string;
  debugError: string;
}

interface TtsHealthResult {
  ok: boolean;
  provider: string;
  model: string;
  voice: string;
  status: number;
  audioBytes?: number;
  elapsedMs: number;
  error?: string;
  debugError?: string;
}

interface VoicedLineEntry {
  lineId: number;
  response: SpeakResponse;
  spoken: SpokenLine;
  audioUrl: string;
  durationMs: number;
  pauseMs: number;
}

export function StoryForm() {
  const router = useRouter();
  const searchParams = useSearchParams();
  // Dev info is shown ONLY when ?dev=1 is present in the URL.
  const isDev = searchParams.get("dev") === "1";

  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const playerAudioRef = useRef<HTMLAudioElement>(null);
  const sampleAudioRef = useRef<HTMLAudioElement>(null);
  const preloadedRef = useRef<Map<string, HTMLAudioElement>>(new Map());
  const pauseTimerRef = useRef<number | null>(null);
  const runIdRef = useRef(0);

  // Refs for progressive line-by-line player callbacks.
  const linesRef = useRef<NarrationLine[]>([]);
  const voicedMapRef = useRef<Map<number, VoicedLineEntry>>(new Map());
  const failedMapRef = useRef<Map<number, FailedLineInfo>>(new Map());
  const playingIndexRef = useRef<number>(-1);
  const isPlayingRef = useRef(false);
  const waitingForLineRef = useRef<number | null>(null);
  const autoStartedRef = useRef(false);
  const isPipelineRunningRef = useRef(false);
  const playLineAtIndexRef = useRef<(index: number) => void>(() => {});

  const [user, setUser] = useState<User | null>(null);
  const [story, setStory] = useState("");
  const [storyTitle, setStoryTitle] = useState("");
  const [pdfLayout, setPdfLayout] = useState<PdfDocumentLayout | null>(null);
  const [showOcrCheckHint, setShowOcrCheckHint] = useState(false);
  const progressivePageTextsRef = useRef<Map<number, string>>(new Map());

  const [isCustomizeOpen, setIsCustomizeOpen] = useState(false);
  const [styleSelection, setStyleSelection] =
    useState<NarrationStyleSelection>(null);
  const [narratorVoice, setNarratorVoice] = useState<string | null>(null);
  const [localQuality, setLocalQuality] = useState<LocalTtsQuality>("fast");
  const [availableAmbience, setAvailableAmbience] = useState<AmbienceTrack[]>([]);
  const [ambienceSettings, setAmbienceSettings] = useState<AmbienceSettings>(
    DEFAULT_AMBIENCE_SETTINGS,
  );
  const [customVoiceId, setCustomVoiceId] = useState<string | null>(null);
  const [customVoiceScope, setCustomVoiceScope] =
    useState<CustomVoiceScope>("narrator");
  const [isRecorderOpen, setIsRecorderOpen] = useState(false);
  const [cloneFallbackNotice, setCloneFallbackNotice] = useState<string | null>(
    null,
  );
  const [cloneEmotionNote, setCloneEmotionNote] = useState<string | null>(null);
  const [isTestingClone, setIsTestingClone] = useState(false);
  const [cloneTestStatus, setCloneTestStatus] = useState<string | null>(null);
  const [playingSampleVoice, setPlayingSampleVoice] = useState<string | null>(
    null,
  );
  const [voiceOverrides, setVoiceOverrides] = useState<Record<string, string>>(
    {},
  );
  const [customPronunciations, setCustomPronunciations] = useState<
    Record<string, string>
  >({});
  const [pronWord, setPronWord] = useState("");
  const [pronRespelling, setPronRespelling] = useState("");
  const [showPronunciations, setShowPronunciations] = useState(false);

  const [savedBookId, setSavedBookId] = useState<string | null>(null);
  const detectedMoodRef = useRef<string | null>(null);
  const detectedMoodVoiceRef = useRef<string | null>(null);
  const [saveStatus, setSaveStatus] = useState<
    "idle" | "saving" | "saved" | "error"
  >("idle");

  const [isPipelineRunning, setIsPipelineRunning] = useState(false);
  const [isAnalyzeDone, setIsAnalyzeDone] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [speakError, setSpeakError] = useState<string | null>(null);
  const [debugSpeakError, setDebugSpeakError] = useState<string | null>(null);
  const [isTestingVoice, setIsTestingVoice] = useState(false);
  const [ttsHealth, setTtsHealth] = useState<TtsHealthResult | null>(null);

  const [result, setResult] = useState<NarrationLine[] | null>(null);
  const [characters, setCharacters] = useState<CharacterEntry[]>([]);
  const [voicedEntries, setVoicedEntries] = useState<
    Record<number, VoicedLineEntry>
  >({});
  const [failedLines, setFailedLines] = useState<Record<number, FailedLineInfo>>(
    {},
  );
  const [retryingLineIds, setRetryingLineIds] = useState<Record<number, boolean>>(
    {},
  );
  const [voicedCount, setVoicedCount] = useState(0);

  const [isPlaying, setIsPlaying] = useState(false);
  const [playingLineId, setPlayingLineId] = useState<number | null>(null);
  const [waitingForNextPart, setWaitingForNextPart] = useState(false);

  const [textPreserved, setTextPreserved] = useState<boolean | null>(null);
  const [fallbackChunks, setFallbackChunks] = useState<number>(0);
  const [selectedRowId, setSelectedRowId] = useState<number>(1);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    let active = true;
    void Promise.resolve().then(async () => {
      if (!active) return;
      setCustomPronunciations(loadCustomPronunciations());
      try {
        const ambResp = await fetch("/api/ambience");
        const ambData = await ambResp.json().catch(() => null);
        if (active && ambResp.ok && Array.isArray(ambData?.tracks)) {
          setAvailableAmbience(ambData.tracks as AmbienceTrack[]);
        }
      } catch {
        // Silently hide ambience controls if unavailable.
      }
      try {
        const storedId = window.localStorage.getItem(CUSTOM_VOICE_STORAGE_KEY);
        if (storedId) {
          const resp = await fetch(
            `/api/voice?voiceId=${encodeURIComponent(storedId)}`,
          );
          const data = await resp.json().catch(() => null);
          if (active && resp.ok && data?.exists && data.voiceId) {
            setCustomVoiceId(data.voiceId);
          } else if (active) {
            window.localStorage.removeItem(CUSTOM_VOICE_STORAGE_KEY);
          }
        }
      } catch {
        // Ignore hydration lookup failures
      }
    });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    return () => {
      if (pauseTimerRef.current !== null) {
        window.clearTimeout(pauseTimerRef.current);
      }
    };
  }, []);

  const clearPauseTimer = useCallback(() => {
    if (pauseTimerRef.current !== null) {
      window.clearTimeout(pauseTimerRef.current);
      pauseTimerRef.current = null;
    }
  }, []);

  // Preload the next 2 voiced line audio files so transitions feel seamless.
  const preloadUpcoming = useCallback((currentIdx: number) => {
    const allLines = linesRef.current;
    for (let offset = 1; offset <= 2; offset++) {
      const nextLine = allLines[currentIdx + offset];
      if (!nextLine) continue;
      const entry = voicedMapRef.current.get(nextLine.id);
      if (!entry || entry.spoken.skipped || !entry.audioUrl) continue;
      if (!preloadedRef.current.has(entry.audioUrl)) {
        const audio = new Audio(entry.audioUrl);
        audio.preload = "auto";
        preloadedRef.current.set(entry.audioUrl, audio);
      }
    }
  }, []);

  const playLineAtIndex = useCallback(
    (index: number) => {
      clearPauseTimer();
      const allLines = linesRef.current;
      if (index < 0 || index >= allLines.length) {
        isPlayingRef.current = false;
        setIsPlaying(false);
        setPlayingLineId(null);
        setWaitingForNextPart(false);
        waitingForLineRef.current = null;
        return;
      }

      const targetLine = allLines[index];
      const entry = voicedMapRef.current.get(targetLine.id);

      if (!entry) {
        if (failedMapRef.current.has(targetLine.id)) {
          // Skip failed lines cleanly so playback never stalls on them.
          playLineAtIndexRef.current(index + 1);
          return;
        }
        if (isPipelineRunningRef.current) {
          waitingForLineRef.current = targetLine.id;
          playingIndexRef.current = index;
          setPlayingLineId(targetLine.id);
          setWaitingForNextPart(true);
        } else {
          isPlayingRef.current = false;
          setIsPlaying(false);
          setWaitingForNextPart(false);
          waitingForLineRef.current = null;
        }
        return;
      }

      waitingForLineRef.current = null;
      setWaitingForNextPart(false);
      playingIndexRef.current = index;
      setPlayingLineId(targetLine.id);
      setSelectedRowId(targetLine.id);
      isPlayingRef.current = true;
      setIsPlaying(true);
      preloadUpcoming(index);

      // If line became empty after symbol/emoji stripping, just honor its pause.
      if (entry.spoken.skipped || !entry.audioUrl) {
        pauseTimerRef.current = window.setTimeout(() => {
          if (isPlayingRef.current) {
            playLineAtIndexRef.current(index + 1);
          }
        }, Math.max(50, entry.pauseMs));
        return;
      }

      const audio = playerAudioRef.current;
      if (!audio) return;
      audio.src = entry.audioUrl;
      audio.currentTime = 0;
      audio.play().catch(() => {
        isPlayingRef.current = false;
        setIsPlaying(false);
      });
    },
    [clearPauseTimer, preloadUpcoming, setSelectedRowId],
  );

  useEffect(() => {
    playLineAtIndexRef.current = playLineAtIndex;
  }, [playLineAtIndex]);

  const handlePlayerEnded = useCallback(() => {
    const currentIdx = playingIndexRef.current;
    const currentLine = linesRef.current[currentIdx];
    const entry = currentLine
      ? voicedMapRef.current.get(currentLine.id)
      : undefined;
    const waitMs = Math.max(0, entry?.pauseMs ?? currentLine?.pause_after_ms ?? 300);

    if (!isPlayingRef.current) return;
    if (currentIdx + 1 >= linesRef.current.length && !isPipelineRunningRef.current) {
      isPlayingRef.current = false;
      setIsPlaying(false);
      setWaitingForNextPart(false);
      return;
    }

    pauseTimerRef.current = window.setTimeout(() => {
      if (isPlayingRef.current) {
        playLineAtIndex(currentIdx + 1);
      }
    }, waitMs);
  }, [playLineAtIndex]);

  const stopPlayback = useCallback(() => {
    clearPauseTimer();
    isPlayingRef.current = false;
    waitingForLineRef.current = null;
    setIsPlaying(false);
    setWaitingForNextPart(false);
    playerAudioRef.current?.pause();
  }, [clearPauseTimer]);

  const togglePlayPause = useCallback(() => {
    if (Object.keys(voicedEntries).length === 0) return;

    if (isPlayingRef.current) {
      stopPlayback();
      return;
    }

    const startIdx =
      playingIndexRef.current >= 0 &&
      playingIndexRef.current < linesRef.current.length
        ? playingIndexRef.current
        : 0;
    playLineAtIndex(startIdx);
  }, [playLineAtIndex, stopPlayback, voicedEntries]);

  const orderedSpeakResponses = useMemo(() => {
    if (!result) return [];
    const list: SpeakResponse[] = [];
    for (const line of result) {
      const entry = voicedEntries[line.id];
      if (entry) list.push(entry.response);
    }
    return list;
  }, [result, voicedEntries]);

  const totalDurationMs = useMemo(
    () =>
      orderedSpeakResponses.reduce(
        (sum, r) => sum + r.total_duration_ms,
        0,
      ),
    [orderedSpeakResponses],
  );

  const stats = useMemo(() => {
    if (!result || result.length === 0) {
      return {
        lines: "—",
        voices: "—",
        duration: "—",
        words: story.trim() ? String(story.trim().split(/\s+/).length) : "—",
      };
    }
    const speakers = new Set(result.map((line) => line.speaker)).size;
    const totalWords = result
      .map((l) => l.text)
      .join(" ")
      .trim()
      .split(/\s+/)
      .filter(Boolean).length;

    return {
      lines: String(result.length),
      voices: String(speakers),
      duration:
        totalDurationMs > 0 ? `${(totalDurationMs / 1000).toFixed(1)}s` : "—",
      words: String(totalWords),
    };
  }, [result, totalDurationMs, story]);

  const handleAuthChange = useCallback((nextUser: User | null) => {
    setUser(nextUser);
  }, []);

  function focusComposer() {
    textareaRef.current?.scrollIntoView({
      behavior: "smooth",
      block: "center",
    });
    textareaRef.current?.focus();
  }

  async function handleSaveTitleBlur() {
    const trimmed = storyTitle.trim();
    if (!savedBookId || !trimmed) return;
    try {
      await renameBook(savedBookId, trimmed);
    } catch (err) {
      console.error("[narria:rename]", err);
    }
  }

  async function handleDeleteCurrentStory() {
    const ok = window.confirm(
      "Delete this story? This removes the story text, lines, and audio permanently.",
    );
    if (!ok) return;

    stopPlayback();
    try {
      if (savedBookId) {
        await deleteBookCompletely(savedBookId);
      }
      clearReaderSession();
      linesRef.current = [];
      voicedMapRef.current.clear();
      failedMapRef.current.clear();
      preloadedRef.current.clear();
      setStory("");
      setStoryTitle("");
      setPdfLayout(null);
      setShowOcrCheckHint(false);
      setSavedBookId(null);
      setSaveStatus("idle");
      setResult(null);
      setCharacters([]);
      setVoicedEntries({});
      setFailedLines({});
      setRetryingLineIds({});
      setVoicedCount(0);
      setPlayingLineId(null);
      setError(null);
      setSpeakError(null);
      setDebugSpeakError(null);
    } catch (err) {
      console.error("[narria:delete]", err);
      setError("Could not delete this story. Please try again.");
    }
  }

  async function handlePlayVoiceSample(voiceId: string) {
    const option = VOICE_OPTIONS.find((v) => v.id === voiceId);
    if (!option) return;
    setPlayingSampleVoice(voiceId);
    try {
      const resp = await fetch("/api/speak", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          narratorVoice: voiceId,
          quality: localQuality,
          omitTrailingSilence: true,
          lines: [
            {
              id: 1,
              speaker: "Narrator",
              text: option.sampleLine,
              emotion: "neutral",
              intensity: 0.5,
              pace: "normal",
              pause_after_ms: 0,
            },
          ],
        }),
      });
      const data = await resp.json().catch(() => null);
      if (resp.ok && data?.audio_url && sampleAudioRef.current) {
        sampleAudioRef.current.src = data.audio_url;
        await sampleAudioRef.current.play().catch(() => {});
      }
    } catch (err) {
      console.error("[narria:sample]", err);
    } finally {
      setPlayingSampleVoice(null);
    }
  }

  function handleAddPronunciation(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const w = pronWord.trim();
    const r = pronRespelling.trim();
    if (!w || !r) return;
    const next = { ...customPronunciations, [w]: r };
    setCustomPronunciations(next);
    saveCustomPronunciations(next);
    setPronWord("");
    setPronRespelling("");
  }

  function handleRemovePronunciation(word: string) {
    const next = { ...customPronunciations };
    delete next[word];
    setCustomPronunciations(next);
    saveCustomPronunciations(next);
  }

  async function voiceSingleLine(
    line: NarrationLine,
    cast: CharacterEntry[],
    effectiveStyleId: NarrationStyleSelection,
    overrides: Record<string, string>,
    pronMap: Record<string, string>,
  ): Promise<VoicedLineEntry> {
    const usingCustomVoice =
      narratorVoice === "custom" && Boolean(customVoiceId);
    const effectiveNarratorVoice = !usingCustomVoice
      ? narratorVoice ??
        (effectiveStyleId
          ? getNarrationStyle(effectiveStyleId)?.narratorVoice ?? null
          : detectedMoodVoiceRef.current)
      : undefined;
    const response = await fetch("/api/speak", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        lines: [line],
        characters: cast,
        styleId: effectiveStyleId ?? null,
        storyMood: detectedMoodRef.current,
        ...(effectiveNarratorVoice ? { narratorVoice: effectiveNarratorVoice } : {}),
        quality: usingCustomVoice ? "expressive" : localQuality,
        ...(usingCustomVoice && customVoiceId
          ? { customVoiceId, customVoiceScope }
          : {}),
        voiceOverrides: overrides,
        pronunciations: pronMap,
        omitTrailingSilence: true,
      }),
    });

    const data = (await response.json().catch(() => null)) as
      | (SpeakResponse & { error?: string; debugError?: string })
      | null;
    if (!response.ok || !data || !data.lines?.[0]) {
      const serverError = data?.error || `Voice request failed (${response.status}).`;
      const serverDebug =
        data?.debugError || `HTTP ${response.status}: ${serverError}`;
      console.error("[narria:speak]", response.status, serverDebug);
      throw new SpeakLineError(serverError, serverDebug);
    }

    if (data.cloneFallbackNotice) {
      setCloneFallbackNotice(data.cloneFallbackNotice);
    }
    if (data.cloneEmotionNote) {
      setCloneEmotionNote(data.cloneEmotionNote);
    }

    const spoken = data.lines[0];
    return {
      lineId: line.id,
      response: {
        ...data,
        total_duration_ms: data.total_duration_ms + Math.max(0, line.pause_after_ms),
      },
      spoken,
      audioUrl: data.audio_url,
      durationMs: data.total_duration_ms,
      pauseMs: Math.max(0, line.pause_after_ms),
    };
  }

  async function runLineVoicePipeline(
    linesToVoice: NarrationLine[],
    cast: CharacterEntry[],
    effectiveStyleId: NarrationStyleSelection,
    overrides: Record<string, string>,
    pronMap: Record<string, string>,
    activeRunId: number,
    title: string,
    autoPlayAtTwo: boolean,
  ): Promise<void> {
    const queue: NarrationLine[] = [...linesToVoice];
    let nextIdx = 0;
    let finishedCount = 0;

    const worker = async () => {
      while (runIdRef.current === activeRunId) {
        const idx = nextIdx++;
        if (idx >= queue.length) break;
        const line = queue[idx];

        try {
          const entry = await voiceSingleLine(
            line,
            cast,
            effectiveStyleId,
            overrides,
            pronMap,
          );
          if (runIdRef.current !== activeRunId) return;

          failedMapRef.current.delete(line.id);
          voicedMapRef.current.set(line.id, entry);
          finishedCount += 1;

          setFailedLines((prev) => {
            if (!(line.id in prev)) return prev;
            const next = { ...prev };
            delete next[line.id];
            return next;
          });
          setVoicedEntries((prev) => ({ ...prev, [line.id]: entry }));
          setVoicedCount(voicedMapRef.current.size);

          // Preload if near current playing position.
          if (
            playingIndexRef.current >= 0 &&
            idx > playingIndexRef.current &&
            idx <= playingIndexRef.current + 2
          ) {
            preloadUpcoming(playingIndexRef.current);
          }

          // Auto-start playback as soon as the first 2 lines are voiced (or all if story has 1 line).
          if (
            autoPlayAtTwo &&
            !autoStartedRef.current &&
            (voicedMapRef.current.size >= 2 ||
              (linesRef.current.length === 1 && voicedMapRef.current.size >= 1))
          ) {
            const firstLine = linesRef.current[0];
            if (firstLine && voicedMapRef.current.has(firstLine.id)) {
              autoStartedRef.current = true;
              playLineAtIndex(0);
            }
          }

          // If playback caught up and was waiting on THIS line, resume immediately!
          if (waitingForLineRef.current === line.id) {
            const waitIdx = linesRef.current.findIndex((l) => l.id === line.id);
            if (waitIdx !== -1) {
              playLineAtIndex(waitIdx);
            }
          }

          // Persist rolling ReaderSession so Listen & Read stays up to date.
          const currentOrdered: SpeakResponse[] = [];
          for (const item of linesRef.current) {
            const v = voicedMapRef.current.get(item.id);
            if (v) currentOrdered.push(v.response);
          }
          if (currentOrdered.length > 0) {
            const session = buildReaderSessionFromChunks(currentOrdered, {
              title,
              totalChunks: linesRef.current.length,
              isComplete: false,
              pdfLayout,
              ambience: ambienceSettings,
            });
            if (session) saveReaderSession(session, title);
          }
        } catch (err) {
          const debugErr =
            err instanceof SpeakLineError
              ? err.debugError
              : err instanceof Error
                ? err.message
                : String(err);
          const friendlyErr =
            err instanceof SpeakLineError ? err.message : FRIENDLY_SPEAK_ERROR;
          console.error("[narria:speak] line failed:", line.id, debugErr);
          if (runIdRef.current === activeRunId) {
            failedMapRef.current.set(line.id, {
              error: friendlyErr,
              debugError: debugErr,
            });
            setFailedLines((prev) => ({
              ...prev,
              [line.id]: { error: friendlyErr, debugError: debugErr },
            }));
            setSpeakError(FRIENDLY_SPEAK_ERROR);
            setDebugSpeakError(debugErr);
            if (waitingForLineRef.current === line.id) {
              const waitIdx = linesRef.current.findIndex((l) => l.id === line.id);
              if (waitIdx !== -1) playLineAtIndex(waitIdx + 1);
            }
          }
        }
      }
    };

    const runners = Array.from(
      { length: Math.min(VOICE_CONCURRENCY, queue.length) },
      () => worker(),
    );
    await Promise.all(runners);
    void finishedCount;
  }

  async function handleTestVoiceHealth() {
    setIsTestingVoice(true);
    setTtsHealth(null);
    try {
      const resp = await fetch("/api/tts-health");
      const data = (await resp.json()) as TtsHealthResult;
      setTtsHealth(data);
    } catch (err) {
      setTtsHealth({
        ok: false,
        provider: "unknown",
        model: "unknown",
        voice: "unknown",
        status: 0,
        elapsedMs: 0,
        error: "Could not reach /api/tts-health.",
        debugError: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setIsTestingVoice(false);
    }
  }

  async function handleVoiceCloneTest() {
    if (!customVoiceId) {
      setCloneTestStatus("Save a voice first in Customize narration → Your voice.");
      return;
    }
    setIsTestingClone(true);
    setCloneTestStatus(null);
    try {
      const { ok, status, elapsed, data } =
        await runVoiceCloneTestRequest(customVoiceId);
      if (!ok || !data?.audio_url) {
        setCloneTestStatus(
          `FAIL (${elapsed}ms): ${data?.debugError ?? data?.error ?? `HTTP ${status}`}`,
        );
        return;
      }
      if (sampleAudioRef.current) {
        sampleAudioRef.current.src = data.audio_url;
        await sampleAudioRef.current.play().catch(() => {});
      }
      const note = data.cloneEmotionNote ? ` · ${data.cloneEmotionNote}` : "";
      const fallback = data.cloneFallbackNotice
        ? ` · FALLBACK: ${data.cloneFallbackNotice}`
        : "";
      setCloneTestStatus(`OK in ${elapsed}ms${fallback}${note}`);
    } catch (err) {
      setCloneTestStatus(
        `ERROR: ${err instanceof Error ? err.message : String(err)}`,
      );
    } finally {
      setIsTestingClone(false);
    }
  }

  async function handleRetryLine(line: NarrationLine) {
    if (retryingLineIds[line.id]) return;
    setRetryingLineIds((prev) => ({ ...prev, [line.id]: true }));
    try {
      const entry = await voiceSingleLine(
        line,
        characters,
        styleSelection,
        voiceOverrides,
        customPronunciations,
      );
      failedMapRef.current.delete(line.id);
      voicedMapRef.current.set(line.id, entry);
      setFailedLines((prev) => {
        const next = { ...prev };
        delete next[line.id];
        return next;
      });
      setVoicedEntries((prev) => ({ ...prev, [line.id]: entry }));
      setVoicedCount(voicedMapRef.current.size);
      if (failedMapRef.current.size === 0) {
        setSpeakError(null);
        setDebugSpeakError(null);
      }
    } catch (err) {
      const debugErr =
        err instanceof SpeakLineError
          ? err.debugError
          : err instanceof Error
            ? err.message
            : String(err);
      const friendlyErr =
        err instanceof SpeakLineError ? err.message : FRIENDLY_SPEAK_ERROR;
      console.error("[narria:speak] retry failed:", line.id, debugErr);
      failedMapRef.current.set(line.id, {
        error: friendlyErr,
        debugError: debugErr,
      });
      setFailedLines((prev) => ({
        ...prev,
        [line.id]: { error: friendlyErr, debugError: debugErr },
      }));
      setDebugSpeakError(debugErr);
    } finally {
      setRetryingLineIds((prev) => {
        const next = { ...prev };
        delete next[line.id];
        return next;
      });
    }
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!story.trim() || isPipelineRunning) return;

    stopPlayback();
    const activeRunId = ++runIdRef.current;
    const storySnapshot = story;
    const title = storyTitle.trim() || defaultTitleFromStory(storySnapshot);
    const pipelineStart = performance.now();

    linesRef.current = [];
    voicedMapRef.current.clear();
    failedMapRef.current.clear();
    preloadedRef.current.clear();
    playingIndexRef.current = -1;
    autoStartedRef.current = false;
    isPipelineRunningRef.current = true;

    setStoryTitle(title);
    setSavedBookId(null);
    setSaveStatus("idle");
    setIsPipelineRunning(true);
    setIsAnalyzeDone(false);
    setError(null);
    setSpeakError(null);
    setDebugSpeakError(null);
    setResult(null);
    setCharacters([]);
    setVoicedEntries({});
    setFailedLines({});
    setRetryingLineIds({});
    setVoicedCount(0);
    setPlayingLineId(null);
    setWaitingForNextPart(false);
    setTextPreserved(null);
    setFallbackChunks(0);
    setCopied(false);

    let cast: CharacterEntry[] = [];
    const pendingLinesQueue: NarrationLine[] = [];
    let analyzeFinished = false;
    let voiceWorkerActive = false;
    let activeWorkers = 0;

    let resolveAllVoices: () => void = () => {};
    const allVoicesDone = new Promise<void>((resolve) => {
      resolveAllVoices = resolve;
    });

    const pumpVoiceQueue = () => {
      while (
        activeWorkers < VOICE_CONCURRENCY &&
        pendingLinesQueue.length > 0 &&
        runIdRef.current === activeRunId
      ) {
        const line = pendingLinesQueue.shift()!;
        activeWorkers += 1;
        voiceWorkerActive = true;

        void voiceSingleLine(
          line,
          cast,
          styleSelection,
          voiceOverrides,
          customPronunciations,
        )
          .then((entry) => {
            if (runIdRef.current !== activeRunId) return;
            failedMapRef.current.delete(line.id);
            voicedMapRef.current.set(line.id, entry);
            setFailedLines((prev) => {
              if (!(line.id in prev)) return prev;
              const next = { ...prev };
              delete next[line.id];
              return next;
            });
            setVoicedEntries((prev) => ({ ...prev, [line.id]: entry }));
            setVoicedCount(voicedMapRef.current.size);

            const lineIdx = linesRef.current.findIndex((l) => l.id === line.id);
            if (
              playingIndexRef.current >= 0 &&
              lineIdx > playingIndexRef.current &&
              lineIdx <= playingIndexRef.current + 2
            ) {
              preloadUpcoming(playingIndexRef.current);
            }

            // Start playing immediately once the first 2 lines are voiced (or 1 if story ends at 1 line).
            if (
              !autoStartedRef.current &&
              (voicedMapRef.current.size >= 2 ||
                (analyzeFinished &&
                  linesRef.current.length === 1 &&
                  voicedMapRef.current.size >= 1))
            ) {
              const firstLine = linesRef.current[0];
              if (firstLine && voicedMapRef.current.has(firstLine.id)) {
                autoStartedRef.current = true;
                playLineAtIndex(0);
              }
            }

            if (waitingForLineRef.current === line.id && lineIdx !== -1) {
              playLineAtIndex(lineIdx);
            }
          })
          .catch((err) => {
            const debugErr =
              err instanceof SpeakLineError
                ? err.debugError
                : err instanceof Error
                  ? err.message
                  : String(err);
            const friendlyErr =
              err instanceof SpeakLineError ? err.message : FRIENDLY_SPEAK_ERROR;
            console.error("[narria:speak] line failed:", line.id, debugErr);
            if (runIdRef.current === activeRunId) {
              failedMapRef.current.set(line.id, {
                error: friendlyErr,
                debugError: debugErr,
              });
              setFailedLines((prev) => ({
                ...prev,
                [line.id]: { error: friendlyErr, debugError: debugErr },
              }));
              setSpeakError(FRIENDLY_SPEAK_ERROR);
              setDebugSpeakError(debugErr);
              if (waitingForLineRef.current === line.id) {
                const waitIdx = linesRef.current.findIndex(
                  (l) => l.id === line.id,
                );
                if (waitIdx !== -1) playLineAtIndex(waitIdx + 1);
              }
            }
          })
          .finally(() => {
            activeWorkers -= 1;
            if (runIdRef.current !== activeRunId) {
              resolveAllVoices();
              return;
            }
            if (pendingLinesQueue.length > 0) {
              pumpVoiceQueue();
            } else if (activeWorkers === 0 && analyzeFinished) {
              voiceWorkerActive = false;
              resolveAllVoices();
            }
          });
      }

      if (
        !voiceWorkerActive &&
        activeWorkers === 0 &&
        analyzeFinished &&
        pendingLinesQueue.length === 0
      ) {
        resolveAllVoices();
      }
    };

    try {
      const response = await fetch("/api/analyze", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          story: storySnapshot,
          stream: true,
          styleId: styleSelection,
        }),
      });

      const contentType = response.headers.get("content-type") ?? "";
      if (!response.ok || !contentType.includes("application/x-ndjson")) {
        const data = await response.json().catch(() => null);
        console.error("[narria:analyze]", response.status, data);
        setError(FRIENDLY_ANALYZE_ERROR);
        analyzeFinished = true;
        resolveAllVoices();
        return;
      }

      const reader = response.body?.getReader();
      if (!reader) {
        setError(FRIENDLY_ANALYZE_ERROR);
        analyzeFinished = true;
        resolveAllVoices();
        return;
      }

      const decoder = new TextDecoder();
      let buffer = "";

      const handleEvent = (eventLine: string) => {
        if (!eventLine.trim() || runIdRef.current !== activeRunId) return;
        let payload: Record<string, unknown>;
        try {
          payload = JSON.parse(eventLine) as Record<string, unknown>;
        } catch {
          return;
        }

        if (payload.type === "meta") {
          cast = Array.isArray(payload.characters)
            ? (payload.characters as CharacterEntry[])
            : [];
          detectedMoodRef.current =
            typeof payload.storyMood === "string" ? payload.storyMood : null;
          detectedMoodVoiceRef.current =
            typeof payload.moodVoice === "string" ? payload.moodVoice : null;
          setCharacters(cast);
        } else if (payload.type === "chunk") {
          const chunkLines = Array.isArray(payload.lines)
            ? (payload.lines as NarrationLine[])
            : [];
          if (payload.fallbackUsed) {
            setFallbackChunks((prev) => prev + 1);
          }

          // Re-index sequentially across chunks so line IDs are always 1..N.
          const startId = linesRef.current.length + 1;
          const normalizedChunkLines = chunkLines.map((l, idx) => ({
            ...l,
            id: startId + idx,
          }));

          linesRef.current = [...linesRef.current, ...normalizedChunkLines];
          setResult([...linesRef.current]);
          if (startId === 1 && normalizedChunkLines.length > 0) {
            setSelectedRowId(1);
          }

          pendingLinesQueue.push(...normalizedChunkLines);
          pumpVoiceQueue();

          if (isDev) {
            console.log(
              `[perf] analyze chunk: ${payload.elapsedMs ?? "?"}ms (${normalizedChunkLines.length} lines)`,
            );
          }
        } else if (payload.type === "done") {
          setTextPreserved(
            typeof payload.textPreserved === "boolean"
              ? payload.textPreserved
              : null,
          );
          if (typeof payload.fallbackChunks === "number") {
            setFallbackChunks(payload.fallbackChunks);
          }
        } else if (payload.type === "error") {
          console.error("[narria:analyze]", payload.message);
          setError(FRIENDLY_ANALYZE_ERROR);
        }
      };

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split("\n");
        buffer = lines.pop() ?? "";
        for (const line of lines) handleEvent(line);
      }
      if (buffer.trim()) handleEvent(buffer);

      analyzeFinished = true;
      setIsAnalyzeDone(true);
      pumpVoiceQueue();

      await allVoicesDone;

      if (runIdRef.current === activeRunId && failedMapRef.current.size === 0) {
        const finalResponses: SpeakResponse[] = [];
        for (const l of linesRef.current) {
          const entry = voicedMapRef.current.get(l.id);
          if (entry) finalResponses.push(entry.response);
        }

        const finalSession = buildReaderSessionFromChunks(finalResponses, {
          title,
          totalChunks: finalResponses.length,
          isComplete: true,
          pdfLayout,
          ambience: ambienceSettings,
        });

        if (finalSession) {
          saveReaderSession(finalSession, title);

          if (user) {
            setSaveStatus("saving");
            try {
              const saved = await saveBookToLibrary({
                title,
                language: "en",
                audioChunks: finalResponses,
                lines: finalSession.lines,
              });
              if (runIdRef.current === activeRunId) {
                setSavedBookId(saved.bookId);
                setSaveStatus("saved");
                saveReaderSession(
                  { ...finalSession, bookId: saved.bookId },
                  title,
                );
              }
            } catch (saveErr) {
              console.error("[narria:save]", saveErr);
              if (runIdRef.current === activeRunId) {
                setSaveStatus("error");
              }
            }
          }
        }

        if (isDev) {
          console.log(
            `[perf] total progressive pipeline: ${Math.round(performance.now() - pipelineStart)}ms (${linesRef.current.length} lines)`,
          );
        }
      }
    } catch (err) {
      console.error("[narria:analyze]", err);
      setError(FRIENDLY_ANALYZE_ERROR);
    } finally {
      if (runIdRef.current === activeRunId) {
        isPipelineRunningRef.current = false;
        setIsPipelineRunning(false);
        setIsAnalyzeDone(true);
        setWaitingForNextPart(false);
      }
    }
  }

  async function handleRegenerateWithCurrentVoices(
    nextOverrides: Record<string, string> = voiceOverrides,
    nextPronunciations: Record<string, string> = customPronunciations,
  ) {
    if (!result || result.length === 0 || isPipelineRunning) return;
    stopPlayback();
    const activeRunId = ++runIdRef.current;
    const title = storyTitle.trim() || defaultTitleFromStory(story);

    voicedMapRef.current.clear();
    failedMapRef.current.clear();
    preloadedRef.current.clear();
    autoStartedRef.current = false;
    isPipelineRunningRef.current = true;
    setVoicedEntries({});
    setFailedLines({});
    setRetryingLineIds({});
    setVoicedCount(0);
    setSpeakError(null);
    setDebugSpeakError(null);
    setIsPipelineRunning(true);
    setIsAnalyzeDone(true);

    try {
      await runLineVoicePipeline(
        result,
        characters,
        styleSelection,
        nextOverrides,
        nextPronunciations,
        activeRunId,
        title,
        true,
      );
      const finalResponses: SpeakResponse[] = [];
      for (const l of linesRef.current) {
        const entry = voicedMapRef.current.get(l.id);
        if (entry) finalResponses.push(entry.response);
      }
      const session = buildReaderSessionFromChunks(finalResponses, {
        title,
        totalChunks: finalResponses.length,
        isComplete: true,
        pdfLayout,
        ambience: ambienceSettings,
      });
      if (session) saveReaderSession(session, title);
    } finally {
      if (runIdRef.current === activeRunId) {
        isPipelineRunningRef.current = false;
        setIsPipelineRunning(false);
      }
    }
  }

  function handleOpenReader() {
    if (orderedSpeakResponses.length === 0) return;
    if (savedBookId) {
      router.push(`/reader?book=${encodeURIComponent(savedBookId)}`);
      return;
    }
    const title = storyTitle.trim() || defaultTitleFromStory(story);
    const session = buildReaderSessionFromChunks(orderedSpeakResponses, {
      title,
      totalChunks: result?.length ?? orderedSpeakResponses.length,
      isComplete: !isPipelineRunning,
      pdfLayout,
      ambience: ambienceSettings,
    });
    if (session) {
      saveReaderSession(session, title);
    }
    router.push("/reader");
  }

  async function handleCopyJson() {
    if (!result) return;
    const title = storyTitle.trim() || defaultTitleFromStory(story);
    const payload =
      orderedSpeakResponses.length > 0
        ? buildReaderSessionFromChunks(orderedSpeakResponses, {
            title,
            totalChunks: result.length,
            isComplete: !isPipelineRunning,
          })
        : result;
    try {
      await navigator.clipboard.writeText(JSON.stringify(payload, null, 2));
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      setCopied(false);
    }
  }

  const totalLinesCount = result?.length ?? 0;
  const progressPct =
    totalLinesCount > 0
      ? Math.round((voicedCount / totalLinesCount) * 100)
      : isPipelineRunning
        ? 8
        : 0;
  const isPlayReady =
    voicedCount >= 2 || (isAnalyzeDone && totalLinesCount > 0 && voicedCount >= 1);

  const activeSpokenEntry = voicedEntries[selectedRowId] ?? null;
  const activeLine = result?.find((line) => line.id === selectedRowId) ?? null;
  const displayedJson =
    orderedSpeakResponses.length > 0
      ? buildReaderSessionFromChunks(orderedSpeakResponses, {
          totalChunks: totalLinesCount,
          isComplete: !isPipelineRunning,
        })
      : result;

  return (
    <div className="app-backdrop relative min-h-dvh overflow-x-clip text-[var(--color-ink)]">
      {/* Hidden sequential line audio player */}
      <audio
        ref={playerAudioRef}
        preload="auto"
        onEnded={handlePlayerEnded}
        className="hidden"
      />
      <audio ref={sampleAudioRef} preload="none" className="hidden" />
      <VoiceRecorderModal
        open={isRecorderOpen}
        existingVoiceId={customVoiceId}
        onClose={() => setIsRecorderOpen(false)}
        onSaved={(newVoiceId) => {
          setCustomVoiceId(newVoiceId);
          setNarratorVoice("custom");
          setCloneFallbackNotice(null);
          try {
            window.localStorage.setItem(CUSTOM_VOICE_STORAGE_KEY, newVoiceId);
          } catch {
            // Ignore storage quota errors
          }
        }}
        onDeleted={() => {
          setCustomVoiceId(null);
          if (narratorVoice === "custom") setNarratorVoice(null);
          setCloneFallbackNotice(null);
          setCloneEmotionNote(null);
          try {
            window.localStorage.removeItem(CUSTOM_VOICE_STORAGE_KEY);
          } catch {
            // Ignore
          }
        }}
      />

      {/* Full-width Obsidian Top Bar */}
      <header className="obsidian-header relative z-20 w-full">
        <div className="mx-auto flex max-w-[1200px] items-center justify-between gap-3 px-4 py-3.5 sm:px-8">
          <BrandLogo href="#top" dark />
          <TopNavPills active="create" isDev={isDev} />
          <div className="flex items-center gap-2.5">
            <AuthControls onAuthChange={handleAuthChange} />
          </div>
        </div>
      </header>

      {/* Subtle decorative crimson corner wave at bottom-left */}
      <svg
        viewBox="0 0 360 180"
        fill="none"
        aria-hidden="true"
        className="pointer-events-none fixed bottom-0 left-0 z-0 hidden w-72 opacity-90 sm:block"
      >
        <path
          d="M0 70 C90 70 110 140 240 165 L280 180 L0 180 Z"
          fill="#9E0B22"
          opacity="0.22"
        />
        <path
          d="M0 105 C75 110 105 155 190 180 L0 180 Z"
          fill="#B80D28"
        />
      </svg>

      <main
        id="top"
        className="relative z-10 mx-auto max-w-[1160px] px-4 pb-28 pt-6 sm:px-8 sm:pb-20 sm:pt-8"
      >
        {/* Dramatic Obsidian & Crimson Hero Banner with Custom Artwork */}
        <section className="hero-banner animate-fade-up relative overflow-hidden px-6 py-12 text-center text-white sm:px-12 sm:py-16 lg:py-[4.75rem]">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src="/hero-narria.jpg"
            alt=""
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 h-full w-full object-cover object-center"
          />
          {/* Subtle center darkening scrim for razor-sharp text legibility on all viewports */}
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_55%_80%_at_50%_50%,rgba(9,4,5,0.72)_0%,rgba(9,4,5,0.34)_75%,rgba(9,4,5,0.18)_100%)] sm:bg-[radial-gradient(ellipse_48%_78%_at_50%_50%,rgba(9,4,5,0.68)_0%,rgba(9,4,5,0.16)_72%,transparent_100%)]"
          />

          <div className="relative z-10 mx-auto flex max-w-2xl flex-col items-center">
            <span className="inline-flex items-center gap-2.5 rounded-full border border-[#E11D38]/35 bg-[#120608]/80 px-4 py-1.5 text-xs font-bold text-white/95 shadow-sm backdrop-blur-sm">
              <WaveformIndicator active />
              <span>Stories that speak back</span>
              <span
                aria-hidden="true"
                className="h-2 w-2 rounded-full bg-[#E11D38] shadow-[0_0_8px_#E11D38]"
              />
            </span>

            <h1 className="mt-5 font-serif text-[2.35rem] font-bold leading-[1.06] tracking-[-0.02em] text-white sm:text-[3.2rem] lg:text-[3.85rem]">
              Turn every story
              <br />
              <span className="text-[#EE1E3B]">into directed narration</span>
            </h1>

            <p className="mt-4 max-w-md text-sm leading-relaxed text-white/85 sm:mt-5 sm:text-base">
              Paste a short story and hear it come alive, with every character
              voiced and every emotion felt.
            </p>

            <button
              type="button"
              onClick={focusComposer}
              className="btn-brand mt-7 inline-flex min-h-[50px] touch-manipulation items-center gap-2.5 px-8 py-3 text-sm sm:text-base"
            >
              <SparkleIcon className="h-4 w-4" />
              <span>Create Narration</span>
              <span aria-hidden="true">→</span>
            </button>
          </div>
        </section>

        {/* Clean Pure-White Create Card */}
        <section id="create" className="relative mt-6 scroll-mt-24 sm:mt-7">
          <form
            onSubmit={handleSubmit}
            className="surface-card animate-fade-up overflow-hidden"
          >
            <div className="p-5 sm:p-7">
            {/* Upload area + language selector */}
            <FileUploadDropzone
              isDev={isDev}
              disabled={isPipelineRunning}
              onPageReady={(pageNum, pageCount, pageText, partialLayout) => {
                if (pageText.trim()) {
                  progressivePageTextsRef.current.set(pageNum, pageText);
                }
                const ordered = Array.from(
                  progressivePageTextsRef.current.entries(),
                )
                  .sort((a, b) => a[0] - b[0])
                  .map(([, txt]) => txt)
                  .join("\n\n");
                setPdfLayout(partialLayout);
                if (ordered.trim()) {
                  setStory(ordered);
                  if (pageNum === 1 && !storyTitle) {
                    setStoryTitle(defaultTitleFromStory(ordered));
                  }
                }
                if (!partialLayout.isDigital) {
                  setShowOcrCheckHint(true);
                }
                if (isDev && pageNum === 1 && pageCount > 1) {
                  console.log(
                    `[perf:page] Page 1 ready — remaining ${pageCount - 1} page(s) processing in background`,
                  );
                }
              }}
              onExtractedText={(text, _filename, ocrUsed, nextPdfLayout) => {
                progressivePageTextsRef.current.clear();
                setStory(text);
                setStoryTitle(defaultTitleFromStory(text));
                setPdfLayout(nextPdfLayout ?? null);
                setShowOcrCheckHint(ocrUsed);
                setError(null);
                setSpeakError(null);
              }}
              onClearFile={() => {
                progressivePageTextsRef.current.clear();
                setStory("");
                setStoryTitle("");
                setPdfLayout(null);
                setShowOcrCheckHint(false);
              }}
            />

            {showOcrCheckHint && (
              <p className="mb-3 rounded-[16px] bg-[var(--color-surface-soft)] px-4 py-2 text-sm font-bold text-[var(--color-primary)]">
                Check the text
              </p>
            )}

            <div className="relative">
              <textarea
                ref={textareaRef}
                id="story"
                name="story"
                rows={7}
                value={story}
                onChange={(e) => setStory(e.target.value)}
                placeholder="Paste your story here..."
                className="min-h-[175px] w-full resize-y rounded-[16px] border border-[#E4DCDF] bg-white px-4 pb-10 pt-4 text-base leading-relaxed text-[#140D10] placeholder:text-[#8E8488] transition-colors focus:border-[#B80D28] focus:outline-none focus:ring-4 focus:ring-[#B80D28]/10 sm:min-h-[205px] sm:px-5 sm:pt-4"
              />
              <div
                aria-hidden="true"
                className="pointer-events-none absolute bottom-3.5 right-4 flex items-center gap-2 font-mono text-xs text-[#7C7175]"
              >
                <span className="tabular-nums">{story.length} / 10000</span>
                <svg
                  viewBox="0 0 24 24"
                  fill="none"
                  className="h-4 w-4 text-[#B80D28]"
                  stroke="currentColor"
                  strokeWidth="1.9"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                >
                  <path d="M20.24 12.24a6 6 0 0 0-8.49-8.49L5 10.5V19h8.5l6.74-6.76Z" />
                  <path d="M16 8 2 22M17.5 15H9" />
                </svg>
              </div>
            </div>

            {/* Secondary toggle for optional Story type & Narrator voice */}
            <div className="mt-5">
              <div className="flex flex-wrap items-center gap-3">
                <button
                  type="button"
                  aria-expanded={isCustomizeOpen}
                  aria-controls="customize-narration-panel"
                  onClick={() => setIsCustomizeOpen((open) => !open)}
                  className="btn-secondary inline-flex min-h-[44px] touch-manipulation items-center gap-2 px-5 py-2 text-sm"
                >
                  <span>Customize narration</span>
                  <span
                    aria-hidden="true"
                    className={`text-xs transition-transform ${
                      isCustomizeOpen ? "rotate-180" : ""
                    }`}
                  >
                    ▾
                  </span>
                </button>
                {!isCustomizeOpen &&
                  (styleSelection !== null ||
                    narratorVoice !== null ||
                    localQuality !== "fast" ||
                    ambienceSettings.enabled) && (
                    <span className="rounded-full bg-[var(--color-surface-soft)] px-3.5 py-1.5 text-xs font-bold text-[var(--color-primary)]">
                      Customized
                    </span>
                  )}
              </div>

              {isCustomizeOpen && (
                <div
                  id="customize-narration-panel"
                  className="mt-4 rounded-[22px] border border-[var(--color-border)] bg-[var(--color-surface-tint)] p-5"
                >
                  {/* Quality toggle: Fast vs Expressive */}
                  <div className="mb-5">
                    <span className="mb-2.5 block text-sm font-bold text-[var(--color-ink)]">
                      Quality
                    </span>
                    <div
                      role="radiogroup"
                      aria-label="Voice quality"
                      className="inline-flex rounded-full border border-[var(--color-border)] bg-[var(--color-surface)] p-1 shadow-sm"
                    >
                      <button
                        type="button"
                        role="radio"
                        aria-checked={localQuality === "fast"}
                        disabled={isPipelineRunning}
                        onClick={() => setLocalQuality("fast")}
                        className={`min-h-[40px] rounded-full px-5 text-sm font-bold transition-colors ${
                          localQuality === "fast"
                            ? "bg-[var(--color-primary)] text-white shadow-sm"
                            : "text-[var(--color-muted)] hover:text-[var(--color-ink)]"
                        }`}
                      >
                        Fast
                      </button>
                      <button
                        type="button"
                        role="radio"
                        aria-checked={localQuality === "expressive"}
                        disabled={isPipelineRunning}
                        onClick={() => setLocalQuality("expressive")}
                        className={`min-h-[40px] rounded-full px-5 text-sm font-bold transition-colors ${
                          localQuality === "expressive"
                            ? "bg-[var(--color-primary)] text-white shadow-sm"
                            : "text-[var(--color-muted)] hover:text-[var(--color-ink)]"
                        }`}
                      >
                        Expressive
                      </button>
                    </div>
                  </div>

                  {/* Story type selector cards (bright per-type color; none pre-selected) */}
                  <div>
                    <span className="mb-2.5 block text-sm font-bold text-[var(--color-ink)]">
                      Story type
                    </span>
                    <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
                      {NARRATION_STYLE_LIST.map((preset) => {
                        const active = styleSelection === preset.id;
                        const theme = STORY_TYPE_THEME[preset.id];
                        return (
                          <button
                            key={preset.id}
                            type="button"
                            aria-pressed={active}
                            disabled={isPipelineRunning}
                            onClick={() => {
                              setStyleSelection((prev) =>
                                prev === preset.id ? null : preset.id,
                              );
                            }}
                            style={
                              active
                                ? {
                                    borderColor: theme.border,
                                    backgroundColor: theme.bg,
                                    color: theme.text,
                                    boxShadow: `0 12px 28px -12px ${theme.glow}`,
                                  }
                                : undefined
                            }
                            className={`flex min-h-[56px] touch-manipulation items-center gap-2.5 rounded-[18px] border-2 px-3 py-2.5 text-left transition-all hover:-translate-y-0.5 ${
                              active
                                ? ""
                                : "border-[var(--color-border)] bg-[var(--color-surface)] text-[var(--color-ink)] hover:border-[var(--color-border-strong)]"
                            }`}
                          >
                            <span
                              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl text-base shadow-sm"
                              style={{ background: theme.iconBg }}
                              aria-hidden="true"
                            >
                              {preset.icon}
                            </span>
                            <span className="text-sm font-bold leading-tight">
                              {preset.label}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  {/* Narrator voice picker with Play sample (none pre-selected) */}
                  <div className="mt-5">
                    <span className="mb-2.5 block text-sm font-bold text-[var(--color-ink)]">
                      Narrator voice
                    </span>
                    <div className="flex flex-wrap gap-2.5">
                      {VOICE_OPTIONS.map((voice) => {
                        const selected = narratorVoice === voice.id;
                        const avatarBg =
                          VOICE_AVATAR_GRADIENTS[voice.id] ??
                          "linear-gradient(135deg, #6226FF 0%, #EC1B8B 100%)";
                        return (
                          <div
                            key={voice.id}
                            className={`flex min-h-[46px] items-center gap-2 rounded-full border-2 py-1 pl-1.5 pr-1.5 text-sm transition-all ${
                              selected
                                ? "border-[#B80D28] bg-[#FDF0F2] text-[#881337] shadow-sm"
                                : "border-[var(--color-border)] bg-white text-[var(--color-ink)] hover:border-[#F4CBD2]"
                            }`}
                          >
                            <span
                              aria-hidden="true"
                              style={{ background: avatarBg }}
                              className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-xs font-bold text-white shadow-sm"
                            >
                              {voice.label[0]}
                            </span>
                            <button
                              type="button"
                              aria-pressed={selected}
                              disabled={isPipelineRunning}
                              onClick={() =>
                                setNarratorVoice((prev) =>
                                  prev === voice.id ? null : voice.id,
                                )
                              }
                              className="font-bold"
                            >
                              {voice.label}
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                void handlePlayVoiceSample(voice.id)
                              }
                              aria-label={`Play ${voice.label} sample`}
                              style={{
                                background:
                                  playingSampleVoice === voice.id
                                    ? "var(--gradient-brand-button)"
                                    : undefined,
                              }}
                              className={`flex h-8 w-8 items-center justify-center rounded-full text-xs font-bold transition-all ${
                                playingSampleVoice === voice.id
                                  ? "text-white shadow-sm"
                                  : "bg-[#FDF0F2] text-[#B80D28] hover:bg-[#B80D28] hover:text-white"
                              }`}
                            >
                              {playingSampleVoice === voice.id ? "…" : "▶"}
                            </button>
                          </div>
                        );
                      })}
                      <button
                        type="button"
                        aria-pressed={narratorVoice === "custom"}
                        disabled={isPipelineRunning}
                        onClick={() => {
                          if (!customVoiceId) {
                            setIsRecorderOpen(true);
                          } else {
                            setNarratorVoice((prev) =>
                              prev === "custom" ? null : "custom",
                            );
                          }
                        }}
                        className={`inline-flex min-h-[46px] items-center gap-2 rounded-full border-2 py-1 pl-1.5 pr-4 text-sm font-bold transition-all ${
                          narratorVoice === "custom"
                            ? "border-[#B80D28] bg-[#FDF0F2] text-[#881337] shadow-sm"
                            : "border-[var(--color-border)] bg-white text-[var(--color-ink)] hover:border-[#B80D28]"
                        }`}
                      >
                        <span
                          aria-hidden="true"
                          style={{ background: "var(--gradient-brand)" }}
                          className="flex h-7 w-7 items-center justify-center rounded-full text-white shadow-sm"
                        >
                          <svg
                            viewBox="0 0 24 24"
                            fill="none"
                            className="h-3.5 w-3.5"
                            stroke="currentColor"
                            strokeWidth="2.4"
                            strokeLinecap="round"
                            strokeLinejoin="round"
                          >
                            <rect x="9" y="3" width="6" height="11" rx="3" />
                            <path d="M5 11a7 7 0 0 0 14 0M12 18v3" />
                          </svg>
                        </span>
                        <span>Your voice</span>
                        {customVoiceId && (
                          <span className="h-2 w-2 rounded-full bg-[var(--color-success)]" />
                        )}
                      </button>
                      {customVoiceId && (
                        <button
                          type="button"
                          onClick={() => setIsRecorderOpen(true)}
                          className="inline-flex min-h-[44px] items-center rounded-full px-3 text-xs font-bold text-[var(--color-primary)] hover:bg-[var(--color-surface-soft)]"
                        >
                          Manage
                        </button>
                      )}
                    </div>

                    {narratorVoice === "custom" && customVoiceId && (
                      <div className="mt-3 flex flex-wrap items-center gap-2 text-xs text-[var(--color-muted)]">
                        <span className="font-bold">Use my voice for:</span>
                        <button
                          type="button"
                          onClick={() => setCustomVoiceScope("narrator")}
                          className={`min-h-[36px] rounded-full border px-3.5 py-1 font-bold transition-colors ${
                            customVoiceScope === "narrator"
                              ? "border-[var(--color-primary)] bg-[var(--color-surface-soft)] text-[var(--color-primary)]"
                              : "border-[var(--color-border-strong)] bg-[var(--color-surface)]"
                          }`}
                        >
                          Narrator only
                        </button>
                        <button
                          type="button"
                          onClick={() => setCustomVoiceScope("all")}
                          className={`min-h-[36px] rounded-full border px-3.5 py-1 font-bold transition-colors ${
                            customVoiceScope === "all"
                              ? "border-[var(--color-primary)] bg-[var(--color-surface-soft)] text-[var(--color-primary)]"
                              : "border-[var(--color-border-strong)] bg-[var(--color-surface)]"
                          }`}
                        >
                          Everything
                        </button>
                      </div>
                    )}
                  </div>

                  {/* Background ambience controls (hidden until audio files exist in /public/ambience) */}
                  {availableAmbience.length > 0 && (
                    <div className="mt-5 border-t border-[var(--color-border)] pt-5">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="text-sm font-bold text-[var(--color-ink)]">
                          Ambience
                        </span>
                        <button
                          type="button"
                          role="switch"
                          aria-checked={ambienceSettings.enabled}
                          onClick={() =>
                            setAmbienceSettings((prev) => ({
                              ...prev,
                              enabled: !prev.enabled,
                            }))
                          }
                          className={`inline-flex min-h-[38px] items-center gap-1.5 rounded-full border px-4 py-1 text-xs font-bold transition-colors ${
                            ambienceSettings.enabled
                              ? "border-[var(--color-primary)] bg-[var(--color-primary)] text-white"
                              : "border-[var(--color-border-strong)] bg-[var(--color-surface)] text-[var(--color-muted)]"
                          }`}
                        >
                          {ambienceSettings.enabled ? "On" : "Off"}
                        </button>
                      </div>

                      {ambienceSettings.enabled && (
                        <div className="mt-3 flex flex-col gap-3 sm:flex-row sm:items-center">
                          <label className="flex flex-1 items-center gap-2.5 text-xs font-bold text-[var(--color-muted)]">
                            <span className="shrink-0">Volume</span>
                            <input
                              type="range"
                              min={0}
                              max={40}
                              step={1}
                              value={Math.round(ambienceSettings.volume * 100)}
                              onChange={(e) =>
                                setAmbienceSettings((prev) => ({
                                  ...prev,
                                  volume: Number(e.target.value) / 100,
                                }))
                              }
                              className="w-full accent-[var(--color-primary)]"
                            />
                            <span className="w-9 text-right font-mono tabular-nums text-[var(--color-ink)]">
                              {Math.round(ambienceSettings.volume * 100)}%
                            </span>
                          </label>
                          <select
                            aria-label="Ambience sound"
                            value={ambienceSettings.trackId ?? ""}
                            onChange={(e) =>
                              setAmbienceSettings((prev) => ({
                                ...prev,
                                trackId: e.target.value || null,
                              }))
                            }
                            className="min-h-[42px] rounded-full border border-[var(--color-border-strong)] bg-[var(--color-surface)] px-4 py-1.5 text-xs font-bold text-[var(--color-ink)]"
                          >
                            <option value="">Auto from scene</option>
                            {availableAmbience.map((track) => (
                              <option key={track.id} value={track.id}>
                                {track.name}
                              </option>
                            ))}
                          </select>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              )}
            </div>

            {cloneFallbackNotice && (
              <p className="mt-4 rounded-[16px] border border-[#FF8A3D]/40 bg-[#FF8A3D]/15 px-4 py-2.5 text-sm font-bold text-[#FDBA74]">
                {cloneFallbackNotice}
              </p>
            )}

            {isDev && cloneEmotionNote && (
              <p className="mt-2 rounded-[16px] border border-[var(--color-border)] bg-[var(--color-surface-soft)] px-4 py-2 font-mono text-xs text-[var(--color-muted)]">
                cloneEmotionNote: {cloneEmotionNote}
              </p>
            )}

            {/* Smooth friendly progress state */}
            {isPipelineRunning && (
              <div className="mt-5 flex flex-col gap-2.5 rounded-[20px] bg-[var(--color-surface-soft)] px-5 py-4">
                <div className="flex flex-wrap items-center justify-between gap-2 text-sm font-bold text-[var(--color-ink)]">
                  <span className="inline-flex items-center gap-2.5">
                    <WaveformIndicator active />
                    <span>
                      {totalLinesCount > 0
                        ? `Recording the voices... (${voicedCount} of ${totalLinesCount} lines voiced)`
                        : "Reading your story... Finding the emotions... Recording the voices..."}
                    </span>
                  </span>
                  <span className="font-mono text-xs tabular-nums text-[var(--color-primary)]">
                    {progressPct}%
                  </span>
                </div>
                <div className="h-2.5 w-full overflow-hidden rounded-full bg-[var(--color-surface)]">
                  <div
                    className="progress-brand h-full rounded-full transition-all duration-300"
                    style={{ width: `${progressPct}%` }}
                  />
                </div>
              </div>
            )}

            {error && (
              <div
                role="alert"
                className="mt-4 break-words rounded-[18px] border border-[var(--color-danger)]/30 bg-[var(--color-danger)]/10 px-4 py-3 text-sm font-bold text-[var(--color-danger)]"
              >
                {error}
              </div>
            )}

            {isDev && (
              <div className="mt-4 flex flex-col gap-2 rounded-[18px] border border-[var(--color-border)] bg-[var(--color-surface-tint)] px-4 py-3 text-xs">
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    disabled={isTestingVoice}
                    onClick={() => void handleTestVoiceHealth()}
                    className="btn-secondary min-h-[38px] px-4 py-1 text-xs disabled:opacity-60"
                  >
                    {isTestingVoice ? "Testing voice..." : "Test voice"}
                  </button>
                  <button
                    type="button"
                    disabled={isTestingClone}
                    onClick={() => void handleVoiceCloneTest()}
                    className="btn-secondary min-h-[38px] px-4 py-1 text-xs disabled:opacity-60"
                  >
                    {isTestingClone
                      ? "Testing clone..."
                      : "Voice clone test"}
                  </button>
                  <Link
                    href="/emotion-test?dev=1"
                    className="btn-secondary inline-flex min-h-[38px] items-center px-4 py-1 text-xs"
                  >
                    Emotion test
                  </Link>
                </div>
                {ttsHealth && (
                  <span
                    className={`break-all font-mono text-xs ${
                      ttsHealth.ok
                        ? "text-[var(--color-success-ink)]"
                        : "text-[var(--color-danger)]"
                    }`}
                  >
                    {ttsHealth.ok
                      ? `OK (${ttsHealth.provider} / ${ttsHealth.model} / ${ttsHealth.voice}, ${ttsHealth.audioBytes} bytes, ${ttsHealth.elapsedMs}ms)`
                      : `FAIL (${ttsHealth.provider}, HTTP ${ttsHealth.status}): ${ttsHealth.debugError ?? ttsHealth.error}`}
                  </span>
                )}
                {cloneTestStatus && (
                  <span className="break-all font-mono text-xs text-[var(--color-muted)]">
                    {cloneTestStatus}
                  </span>
                )}
              </div>
            )}

            <div className="mt-6 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <p className="text-sm text-[var(--color-muted)]">
                Every word is kept just as you wrote it.
              </p>

              <button
                type="submit"
                disabled={!story.trim() || isPipelineRunning}
                className="btn-brand inline-flex min-h-[52px] w-full shrink-0 touch-manipulation items-center justify-center gap-2 px-8 py-3 text-base disabled:cursor-not-allowed disabled:opacity-55 sm:w-auto"
              >
                {isPipelineRunning ? (
                  <>
                    <WaveformIndicator active light />
                    <span>
                      {totalLinesCount > 0
                        ? `${voicedCount} of ${totalLinesCount} lines voiced`
                        : "Reading your story..."}
                    </span>
                  </>
                ) : (
                  <>
                    <span>Create Narration</span>
                    <span aria-hidden="true">→</span>
                  </>
                )}
              </button>
            </div>
            </div>
          </form>
        </section>

        {/* Clean White Script & Progressive Player Card */}
        <section
          id="script"
          className="surface-card relative mt-8 scroll-mt-24 overflow-hidden sm:mt-10"
        >
          <div className="h-1 w-full bg-[var(--gradient-brand)]" />
          <div className="p-5 sm:p-8">
          {result && result.length > 0 ? (
            <div className="flex flex-col">
              <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
                <span className="rounded-full bg-[var(--color-surface-soft)] px-4 py-1.5 text-sm font-bold text-[var(--color-primary)]">
                  Your story · {result.length}{" "}
                  {result.length === 1 ? "line" : "lines"}
                </span>
                <div className="flex flex-wrap items-center gap-2.5">
                  <button
                    type="button"
                    onClick={togglePlayPause}
                    disabled={!isPlayReady}
                    className="btn-brand inline-flex min-h-[44px] touch-manipulation items-center gap-2 px-6 py-2 text-sm disabled:cursor-not-allowed disabled:opacity-55"
                  >
                    {!isPlayReady ? (
                      <>
                        <WaveformIndicator active light />
                        <span>Recording the voices...</span>
                      </>
                    ) : isPlaying ? (
                      <>
                        <WaveformIndicator active light />
                        <span>Pause</span>
                      </>
                    ) : (
                      <>
                        <span aria-hidden="true">▶</span>
                        <span>Play Narration</span>
                      </>
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={handleOpenReader}
                    disabled={!isPlayReady}
                    className="btn-secondary inline-flex min-h-[44px] touch-manipulation items-center gap-1.5 px-5 py-2 text-sm disabled:cursor-not-allowed disabled:opacity-55"
                  >
                    <span>Listen &amp; Read</span>
                  </button>
                  {isDev && fallbackChunks > 0 && (
                    <span className="rounded-full bg-[#FFF7ED] px-3 py-1 text-xs font-bold text-[#9A3412]">
                      {fallbackChunks}{" "}
                      {fallbackChunks === 1 ? "chunk" : "chunks"} used fallback
                    </span>
                  )}
                  {isDev && textPreserved !== null && (
                    <span
                      className={`rounded-full px-3 py-1 text-xs font-bold ${
                        textPreserved
                          ? "bg-[#ECFDF5] text-[#065F46]"
                          : "bg-[#FFF7ED] text-[#9A3412]"
                      }`}
                    >
                      {textPreserved
                        ? "Exact text preserved"
                        : "Text slightly differs from original"}
                    </span>
                  )}
                </div>
              </div>

              {speakError && (
                <div
                  role="alert"
                  className="mb-4 break-words rounded-[18px] border border-[var(--color-danger)]/30 bg-[var(--color-danger)]/10 px-4 py-3 text-sm font-bold text-[var(--color-danger)]"
                >
                  <p>{speakError}</p>
                  {isDev && debugSpeakError && (
                    <p className="mt-1.5 break-all font-mono text-xs opacity-85">
                      debugError: {debugSpeakError}
                    </p>
                  )}
                </div>
              )}

              {/* Title, save status & live progressive playback bar */}
              <div className="mb-5 flex flex-col gap-3 rounded-[20px] border border-[var(--color-border)] bg-[var(--color-surface-tint)] p-4">
                <div className="flex flex-wrap items-center justify-between gap-2 text-sm text-[var(--color-muted)]">
                  <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2.5">
                    <input
                      type="text"
                      aria-label="Story title"
                      value={storyTitle}
                      onChange={(e) => setStoryTitle(e.target.value)}
                      onBlur={() => void handleSaveTitleBlur()}
                      maxLength={120}
                      placeholder="Untitled Story"
                      className="min-h-[40px] min-w-0 max-w-xs flex-1 rounded-full border border-[var(--color-border-strong)] bg-[var(--color-surface)] px-4 py-1 text-sm font-bold text-[var(--color-ink)] placeholder:text-[var(--color-muted)] focus:border-[var(--color-primary)] focus:outline-none"
                    />
                    {waitingForNextPart && (
                      <span className="shrink-0 text-xs font-bold text-[var(--color-primary)]">
                        Preparing the next part...
                      </span>
                    )}
                    {saveStatus === "saving" && (
                      <span className="shrink-0 text-xs font-bold text-[var(--color-muted)]">
                        Saving...
                      </span>
                    )}
                    {saveStatus === "saved" && (
                      <span className="shrink-0 text-xs font-bold text-[var(--color-success-ink)]">
                        Saved to Library
                      </span>
                    )}
                    {!user && (
                      <span className="hidden shrink-0 text-xs text-[var(--color-muted)] sm:inline">
                        Log in to save to Library
                      </span>
                    )}
                  </div>
                  <div className="flex flex-wrap items-center gap-3">
                    <span className="font-mono text-xs font-bold text-[var(--color-muted)]">
                      {voicedCount} of {result.length} lines voiced
                    </span>
                    <button
                      type="button"
                      onClick={() => void handleDeleteCurrentStory()}
                      className="text-xs font-bold text-[var(--color-danger)] transition-opacity hover:opacity-75"
                    >
                      Delete my story
                    </button>
                  </div>
                </div>
                <div className="h-2 w-full overflow-hidden rounded-full bg-[var(--color-surface)]">
                  <div
                    className="progress-brand h-full rounded-full transition-all duration-300"
                    style={{ width: `${progressPct}%` }}
                  />
                </div>
              </div>

              {/* Character voices & custom pronunciations */}
              {(() => {
                const uniqueCast = Array.from(
                  new Set(
                    result
                      .map((l) => l.speaker)
                      .filter((s) => s.toLowerCase() !== "narrator"),
                  ),
                );
                return (
                  <div className="mb-5 flex flex-col gap-3 rounded-[20px] border border-[var(--color-border)] bg-[var(--color-surface-tint)] p-4">
                    {uniqueCast.length > 0 && (
                      <div className="flex flex-wrap items-center gap-2.5 text-sm">
                        <span className="font-bold text-[var(--color-ink)]">
                          Character voices:
                        </span>
                        {uniqueCast.map((speaker) => {
                          const key = speaker.toLowerCase();
                          const firstLine = result.find(
                            (l) => l.speaker === speaker,
                          );
                          const currentVoice =
                            voiceOverrides[key] ??
                            (firstLine
                              ? voicedEntries[firstLine.id]?.spoken.voice
                              : undefined) ??
                            "";
                          return (
                            <label
                              key={speaker}
                              className="inline-flex min-h-[40px] items-center gap-2 rounded-full border border-[var(--color-border-strong)] bg-[var(--color-surface)] py-1 pl-3.5 pr-1.5 font-bold text-[var(--color-ink)]"
                            >
                              <span className="text-xs">{speaker}</span>
                              <select
                                value={currentVoice}
                                onChange={(e) => {
                                  setVoiceOverrides((prev) => ({
                                    ...prev,
                                    [key]: e.target.value,
                                  }));
                                }}
                                className="rounded-full bg-[var(--color-surface-soft)] px-2.5 py-1 text-xs font-bold text-[var(--color-primary)] focus:outline-none"
                              >
                                {VOICE_OPTIONS.map((v) => (
                                  <option key={v.id} value={v.id}>
                                    {v.label}
                                  </option>
                                ))}
                              </select>
                            </label>
                          );
                        })}
                        <button
                          type="button"
                          disabled={isPipelineRunning}
                          onClick={() =>
                            void handleRegenerateWithCurrentVoices()
                          }
                          className="btn-secondary min-h-[40px] px-4 py-1 text-xs disabled:opacity-50"
                        >
                          Apply voices
                        </button>
                      </div>
                    )}

                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                      <button
                        type="button"
                        onClick={() => setShowPronunciations((prev) => !prev)}
                        className="font-bold text-[var(--color-primary)] underline underline-offset-2 hover:opacity-80"
                      >
                        {showPronunciations
                          ? "Hide pronunciations"
                          : "Custom pronunciations"}
                      </button>
                      <span className="text-[var(--color-muted)]">
                        Adjust how names sound without changing story text
                      </span>
                    </div>

                    {showPronunciations && (
                      <div className="flex flex-col gap-3 border-t border-[var(--color-border)] pt-3">
                        <form
                          onSubmit={handleAddPronunciation}
                          className="flex flex-wrap items-center gap-2"
                        >
                          <input
                            type="text"
                            value={pronWord}
                            onChange={(e) => setPronWord(e.target.value)}
                            placeholder="Name (e.g. Ammu)"
                            className="min-h-[40px] min-w-[140px] flex-1 rounded-full border border-[var(--color-border-strong)] bg-[var(--color-surface)] px-4 py-1.5 text-xs text-[var(--color-ink)] placeholder:text-[var(--color-muted)]"
                          />
                          <input
                            type="text"
                            value={pronRespelling}
                            onChange={(e) => setPronRespelling(e.target.value)}
                            placeholder="Sounds like (e.g. Ah-moo)"
                            className="min-h-[40px] min-w-[160px] flex-1 rounded-full border border-[var(--color-border-strong)] bg-[var(--color-surface)] px-4 py-1.5 text-xs text-[var(--color-ink)] placeholder:text-[var(--color-muted)]"
                          />
                          <button
                            type="submit"
                            className="btn-brand min-h-[40px] px-5 py-1.5 text-xs"
                          >
                            Add
                          </button>
                        </form>
                        <div className="flex flex-wrap gap-1.5 text-xs">
                          {Object.entries({
                            ...DEFAULT_PRONUNCIATIONS,
                            ...customPronunciations,
                          }).map(([word, respelling]) => {
                            const isCustom = word in customPronunciations;
                            return (
                              <span
                                key={word}
                                className="inline-flex items-center gap-1.5 rounded-full border border-[var(--color-border)] bg-[var(--color-surface)] px-3 py-1 font-bold text-[var(--color-ink)]"
                              >
                                <span>
                                  {word} → {respelling}
                                </span>
                                {isCustom && (
                                  <button
                                    type="button"
                                    onClick={() =>
                                      handleRemovePronunciation(word)
                                    }
                                    aria-label={`Remove ${word}`}
                                    className="text-[var(--color-muted)] hover:text-[var(--color-danger)]"
                                  >
                                    ×
                                  </button>
                                )}
                              </span>
                            );
                          })}
                        </div>
                      </div>
                    )}
                  </div>
                );
              })()}

              <ul className="flex flex-col gap-2.5">
                {result.map((line, idx) => {
                  const isActive = line.id === selectedRowId;
                  const isCurrentlyPlaying = line.id === playingLineId;
                  const isVoiced = Boolean(voicedEntries[line.id]);
                  const failure = failedLines[line.id];
                  const isRetrying = Boolean(retryingLineIds[line.id]);

                  return (
                    <li
                      key={line.id}
                      className={`rounded-[20px] px-4 py-4 transition-all sm:px-5 ${
                        isCurrentlyPlaying || isActive
                          ? "playing-line-glow"
                          : "border border-[var(--color-border)] bg-[var(--color-surface)] hover:border-[var(--color-border-strong)]"
                      }`}
                    >
                      <div className="group flex w-full items-start justify-between gap-3 sm:gap-4">
                        <button
                          type="button"
                          onClick={() => {
                            setSelectedRowId(line.id);
                            if (isVoiced) {
                              playLineAtIndex(idx);
                            }
                          }}
                          className="min-w-0 flex-1 touch-manipulation rounded-lg text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-primary)]/50"
                        >
                          <div className="flex flex-wrap items-center gap-2">
                            <span
                              style={{ background: getSpeakerGradient(line.speaker) }}
                              className="inline-flex items-center rounded-full px-3.5 py-1 text-xs font-bold uppercase tracking-[0.05em] text-white shadow-sm"
                            >
                              {line.speaker}
                            </span>
                            {(() => {
                              const em =
                                EMOTION_THEME[line.emotion] ?? EMOTION_THEME.neutral;
                              return (
                                <span
                                  style={{
                                    backgroundColor: em.bg,
                                    color: em.text,
                                  }}
                                  className="inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-bold capitalize"
                                >
                                  <span
                                    aria-hidden="true"
                                    style={{ backgroundColor: em.dot }}
                                    className="h-2 w-2 rounded-full"
                                  />
                                  {line.emotion}
                                </span>
                              );
                            })()}
                            <span
                              className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-bold ${
                                isVoiced
                                  ? "bg-[#ECFDF5] text-[#065F46]"
                                  : failure
                                    ? "bg-[#FEE2E2] text-[#991B1B]"
                                    : "bg-[#F4F0F1] text-[#665B5F]"
                              }`}
                            >
                              <span
                                className={`h-2 w-2 rounded-full ${
                                  isVoiced
                                    ? "bg-[var(--color-success)]"
                                    : failure
                                      ? "bg-[var(--color-danger)]"
                                      : "bg-[var(--color-muted)]/40"
                                }`}
                              />
                              {isVoiced
                                ? "voiced"
                                : failure
                                  ? "failed"
                                  : isRetrying
                                    ? "retrying..."
                                    : "waiting"}
                            </span>
                            {isDev && (
                              <span className="font-mono text-xs text-[var(--color-muted)]">
                                #{String(line.id).padStart(2, "0")} ·{" "}
                                {PACE_LABELS[line.pace]} ·{" "}
                                {line.pause_after_ms}ms
                              </span>
                            )}
                          </div>
                          <p className="mt-2 text-base leading-relaxed text-[var(--color-ink)]">
                            {line.text}
                          </p>
                          {isDev && failure && (
                            <p className="mt-1.5 break-all font-mono text-xs text-[var(--color-danger)]">
                              debugError: {failure.debugError}
                            </p>
                          )}
                          {isDev && isActive && (
                            <div className="mt-3 flex flex-wrap items-center gap-4 text-xs text-[var(--color-muted)]">
                              <div className="flex items-center gap-2">
                                <span className="font-bold">Intensity</span>
                                <div className="h-2 w-24 overflow-hidden rounded-full bg-[var(--color-surface-soft)]">
                                  <div
                                    className="progress-brand h-full rounded-full"
                                    style={{
                                      width: `${Math.round(
                                        line.intensity * 100,
                                      )}%`,
                                    }}
                                  />
                                </div>
                                <span className="font-mono font-bold text-[var(--color-ink)]">
                                  {line.intensity.toFixed(2)}
                                </span>
                              </div>
                              <span className="font-mono">
                                pause_after_ms: {line.pause_after_ms}
                              </span>
                              {line.breath_events && line.breath_events.length > 0 && (
                                <span className="rounded-full bg-[#FDF0F2] px-2.5 py-0.5 font-mono text-[#881337]">
                                  breath:{" "}
                                  {line.breath_events
                                    .map((b) => `${b.type} (${b.position}, ${b.duration_ms}ms, conf=${b.confidence})`)
                                    .join(", ")}
                                </span>
                              )}
                              {activeSpokenEntry && (
                                <span className="font-mono">
                                  {activeSpokenEntry.spoken.voice}
                                  {activeSpokenEntry.spoken.provider === "local"
                                    ? ` · ${activeSpokenEntry.spoken.engine ?? activeSpokenEntry.spoken.quality ?? "expressive"}${activeSpokenEntry.spoken.exaggeration !== undefined ? ` · exag=${activeSpokenEntry.spoken.exaggeration}` : ""} · ${activeSpokenEntry.spoken.instruct ?? "calm"}`
                                    : activeSpokenEntry.spoken.provider ===
                                        "groq-orpheus"
                                      ? ` · ${activeSpokenEntry.spoken.direction ?? "neutral"}`
                                      : ` · ${activeSpokenEntry.spoken.rate} / ${activeSpokenEntry.spoken.pitch}`}
                                </span>
                              )}
                            </div>
                          )}
                        </button>

                        <div className="flex shrink-0 items-center gap-2 pt-1">
                          {failure && (
                            <button
                              type="button"
                              disabled={isRetrying}
                              onClick={() => void handleRetryLine(line)}
                              className="btn-secondary min-h-[38px] touch-manipulation px-3.5 py-1 text-xs disabled:opacity-60"
                            >
                              {isRetrying ? "Retrying..." : "Retry"}
                            </button>
                          )}
                          <button
                            type="button"
                            aria-label={
                              isCurrentlyPlaying && isPlaying
                                ? `Playing ${line.speaker}`
                                : `Select ${line.speaker}`
                            }
                            onClick={() => {
                              setSelectedRowId(line.id);
                              if (isVoiced) {
                                playLineAtIndex(idx);
                              }
                            }}
                            className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-full transition-all ${
                              isCurrentlyPlaying && isPlaying
                                ? "btn-brand"
                                : isActive
                                  ? "bg-[var(--color-primary)] text-white"
                                  : "border border-[var(--color-border-strong)] bg-[var(--color-surface)] text-[var(--color-primary)] hover:border-[var(--color-primary)]"
                            }`}
                          >
                            {isCurrentlyPlaying && isPlaying ? (
                              <WaveformIndicator active light />
                            ) : (
                              "›"
                            )}
                          </button>
                        </div>
                      </div>
                    </li>
                  );
                })}
              </ul>
            </div>
          ) : (
            <ul className="divide-y divide-[var(--color-border)]">
              {PIPELINE_STEPS.map((step, sIdx) => {
                const isActive = step.id === selectedRowId;
                const stepGradients = [
                  "linear-gradient(135deg, #0B0507 0%, #3A0A14 100%)",
                  "linear-gradient(135deg, #7F0A1B 0%, #B80D28 100%)",
                  "linear-gradient(135deg, #9E0B22 0%, #E11D38 100%)",
                  "linear-gradient(135deg, #1F1215 0%, #8A0B20 100%)",
                ];
                return (
                  <li key={step.id}>
                    <button
                      type="button"
                      onClick={() => setSelectedRowId(step.id)}
                      className="group flex w-full touch-manipulation items-center justify-between gap-4 rounded-2xl py-5 text-left transition-colors sm:py-6"
                    >
                      <div className="flex min-w-0 flex-1 items-start gap-4">
                        <span
                          aria-hidden="true"
                          style={{ background: stepGradients[sIdx % stepGradients.length] }}
                          className="mt-0.5 flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl text-sm font-bold text-white shadow-md"
                        >
                          {sIdx + 1}
                        </span>
                        <div className="min-w-0 flex-1">
                          <span
                            className={`text-xl font-bold tracking-tight transition-colors sm:text-2xl ${
                              isActive
                                ? "text-[var(--color-primary)]"
                                : "text-[var(--color-ink)]"
                            }`}
                          >
                            {step.title}
                          </span>
                          {isActive && (
                            <p className="mt-2 max-w-xl text-base leading-relaxed text-[var(--color-muted)]">
                              {step.detail}
                            </p>
                          )}
                        </div>
                      </div>

                      <div className="flex shrink-0 items-center gap-3">
                        {isActive && (
                          <span
                            style={{ background: stepGradients[sIdx % stepGradients.length] }}
                            className="hidden rounded-full px-4 py-1.5 text-xs font-bold text-white shadow-sm sm:inline-flex"
                          >
                            {step.tag}
                          </span>
                        )}
                        <span
                          aria-hidden="true"
                          className={`flex h-10 w-10 items-center justify-center rounded-full text-lg font-bold transition-all ${
                            isActive
                              ? "btn-brand"
                              : "border-2 border-[var(--color-border-strong)] bg-[var(--color-surface)] text-[var(--color-primary)] group-hover:border-[#EC1B8B] group-hover:text-[#EC1B8B]"
                          }`}
                        >
                          ›
                        </span>
                      </div>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
          </div>
        </section>

        {/* Lower Editorial Section: Debug output (?dev=1 only) or calm summary */}
        {isDev ? (
          <section
            id="debug"
            className="surface-card mt-8 grid scroll-mt-24 gap-6 p-6 sm:mt-10 sm:p-8 md:grid-cols-12"
          >
            <div className="min-w-0 md:col-span-4">
              <div className="inline-flex items-center gap-2 rounded-full bg-[var(--color-surface-soft)] px-3 py-1 text-xs font-bold text-[var(--color-primary)]">
                <span className="h-2 w-2 rounded-full bg-[var(--color-primary)]" />
                <span>Debug</span>
              </div>
              {result && (
                <div className="mt-4 flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={handleCopyJson}
                    className="btn-secondary min-h-[40px] touch-manipulation px-4 py-1.5 text-xs"
                  >
                    {copied ? "Copied" : "Copy"}
                  </button>
                  {activeLine && (
                    <span className="text-xs text-[var(--color-muted)]">
                      Selected: #{activeLine.id} ({activeLine.speaker})
                    </span>
                  )}
                </div>
              )}
            </div>

            <div className="min-w-0 md:col-span-8">
              {result ? (
                <div className="flex min-w-0 flex-col gap-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="text-lg font-bold tracking-tight text-[var(--color-ink)]">
                      Script output
                    </p>
                    {textPreserved === false && (
                      <span className="rounded-full bg-[#FFF7ED] px-3 py-1 text-xs font-bold text-[#9A3412]">
                        Warning: output text differs slightly
                      </span>
                    )}
                  </div>
                  {characters.length > 0 && (
                    <p className="text-xs text-[var(--color-muted)]">
                      Cast:{" "}
                      {characters
                        .map((c) => `${c.name} (${c.gender})`)
                        .join(", ")}
                    </p>
                  )}
                  <pre className="max-h-[26rem] w-full max-w-full overflow-auto rounded-[20px] border border-[var(--color-border)] bg-[var(--color-surface-tint)] p-4 font-mono text-xs leading-relaxed text-[var(--color-ink)] sm:max-h-[30rem] sm:p-5">
                    <code>{JSON.stringify(displayedJson, null, 2)}</code>
                  </pre>
                </div>
              ) : (
                <p className="max-w-xl text-xl font-bold leading-snug tracking-[-0.02em] text-[var(--color-ink)]">
                  Raw script and timing data appears here when ?dev=1 is enabled.
                </p>
              )}
            </div>
          </section>
        ) : (
          <section className="surface-card mt-8 overflow-hidden sm:mt-10">
            <div className="grid md:grid-cols-12">
              <div
                className="flex flex-col justify-center gap-3 p-6 text-white sm:p-8 md:col-span-4"
                style={{
                  background: "linear-gradient(135deg, #0B0507 0%, #6E0718 65%, #B80D28 100%)",
                }}
              >
                <span className="inline-flex w-fit items-center gap-2 rounded-full border border-white/20 bg-white/10 px-3.5 py-1 text-xs font-bold text-white">
                  <span className="h-2 w-2 rounded-full bg-[#E11D38]" />
                  <span>About</span>
                </span>
                <h2 className="font-serif text-2xl font-bold leading-tight tracking-tight">
                  Built for stories that come alive
                </h2>
              </div>
              <div className="flex flex-col justify-center gap-5 p-6 sm:p-8 md:col-span-8">
                <p className="max-w-xl text-lg font-bold leading-snug tracking-[-0.015em] text-[var(--color-ink)] sm:text-xl">
                  Every character speaks in their own voice, every scene moves at
                  a calm natural pace, and every word of your story stays true to
                  the page.
                </p>
                <div className="flex flex-wrap gap-2">
                  <span className="rounded-full bg-[#FDF0F2] px-3.5 py-1.5 text-xs font-bold text-[#881337]">
                    Multi-voice cast
                  </span>
                  <span className="rounded-full bg-[#F4F0F1] px-3.5 py-1.5 text-xs font-bold text-[#140D10]">
                    Emotion-led pacing
                  </span>
                  <span className="rounded-full bg-[#FDF0F2] px-3.5 py-1.5 text-xs font-bold text-[#9E0B22]">
                    Page-faithful reading
                  </span>
                </div>
              </div>
            </div>
          </section>
        )}

        {/* Bottom 4 Metrics Row (Obsidian + Crimson Studio Cards) */}
        <section className="mt-8 grid grid-cols-2 gap-4 sm:mt-10 sm:grid-cols-4 sm:gap-5">
          <div className="rounded-[20px] bg-[#0D0608] p-6 text-center text-white shadow-lg">
            <p className="font-serif text-3xl font-bold tracking-tight sm:text-4xl">
              {stats.lines}
            </p>
            <p className="mt-1 text-sm font-bold text-white/75">Story Lines</p>
          </div>
          <div
            style={{ background: "linear-gradient(135deg, #9E0B22 0%, #D91433 100%)" }}
            className="rounded-[20px] p-6 text-center text-white shadow-lg"
          >
            <p className="font-serif text-3xl font-bold tracking-tight sm:text-4xl">
              {stats.voices}
            </p>
            <p className="mt-1 text-sm font-bold text-white/90">Voices</p>
          </div>
          <div className="surface-card p-6 text-center">
            <p className="font-serif text-3xl font-bold tracking-tight text-[#140D10] sm:text-4xl">
              {stats.words}
            </p>
            <p className="mt-1 text-sm font-bold text-[#665B5F]">Words</p>
          </div>
          <div className="surface-card p-6 text-center">
            <p className="font-serif text-3xl font-bold tracking-tight text-[#B80D28] sm:text-4xl">
              {stats.duration}
            </p>
            <p className="mt-1 text-sm font-bold text-[#665B5F]">Length</p>
          </div>
        </section>
      </main>

      <MobileBottomNav active="create" />
    </div>
  );
}
