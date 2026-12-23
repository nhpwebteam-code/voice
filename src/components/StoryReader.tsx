"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import {
  BrandLogo,
  EMOTION_THEME,
  EmptyIllustration,
  MobileBottomNav,
  TopNavPills,
  WaveformIndicator,
  getSpeakerGradient,
} from "@/components/AppShellBits";
import { AuthControls } from "@/components/AuthControls";
import { PdfPageReader } from "@/components/PdfPageReader";
import {
  DEFAULT_AMBIENCE_VOLUME,
  type AmbienceTrack,
} from "@/lib/ambience-config";
import { AmbiencePlayer } from "@/lib/ambience-player";
import {
  deleteBookCompletely,
  loadBookForReader,
  savePlaybackProgress,
} from "@/lib/books-api";
import {
  alignLinesToPdfLayout,
  estimateWordTimings,
  findActiveWordIndex,
} from "@/lib/pdf-align";
import { loadCustomPronunciations } from "@/lib/pronunciation";
import {
  clearReaderSession,
  loadReaderSession,
  saveReaderSession,
  type ReaderChunkEntry,
  type ReaderSession,
} from "@/lib/reader-session";
import {
  EMOTIONS,
  FEEDBACK_ISSUES,
  FEEDBACK_ISSUE_LABELS,
  type Emotion,
  type FeedbackIssue,
  type SpeakResponse,
  type SpokenLine,
} from "@/types/narration";

const SPEEDS = [0.75, 1, 1.25, 1.5] as const;
type PlaybackSpeed = (typeof SPEEDS)[number];
const RESUME_STORAGE_KEY = "narria:reader-resume:v1";
const PAGE_TURN_PAUSE_MS = 400;

interface SavedResumeState {
  storyKey: string;
  page: number;
  lineId: number;
  timeMs: number;
  updatedAt: number;
}

function getStoryResumeKey(session: ReaderSession): string {
  return (
    session.bookId ||
    session.pdfLayout?.docId ||
    session.title ||
    session.audio_url
  );
}

function readSavedResume(storyKey: string): SavedResumeState | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.localStorage.getItem(RESUME_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as SavedResumeState;
    if (parsed && parsed.storyKey === storyKey && parsed.lineId > 0) {
      return parsed;
    }
    return null;
  } catch {
    return null;
  }
}

function writeSavedResume(state: SavedResumeState): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(RESUME_STORAGE_KEY, JSON.stringify(state));
  } catch {
    // Ignore storage quota errors.
  }
}

let cachedRawSession: string | null | undefined;
let cachedParsedSession: ReaderSession | null = null;

function subscribeToSession(callback: () => void): () => void {
  if (typeof window === "undefined") return () => {};
  const onUpdate = () => {
    cachedRawSession = undefined;
    callback();
  };
  window.addEventListener("storage", onUpdate);
  window.addEventListener("narria-session-updated", onUpdate);
  return () => {
    window.removeEventListener("storage", onUpdate);
    window.removeEventListener("narria-session-updated", onUpdate);
  };
}

function getClientSessionSnapshot(): ReaderSession | null {
  if (typeof window === "undefined") return null;
  let raw: string | null = null;
  try {
    raw = window.localStorage.getItem("narria:reader-session:v1");
  } catch {
    return null;
  }
  if (raw === cachedRawSession) {
    return cachedParsedSession;
  }
  cachedRawSession = raw;
  cachedParsedSession = loadReaderSession();
  return cachedParsedSession;
}

function getServerSessionSnapshot(): ReaderSession | null | undefined {
  return undefined;
}

function formatTime(ms: number): string {
  const safeSec = Math.max(0, Math.floor(ms / 1000));
  const mins = Math.floor(safeSec / 60);
  const secs = safeSec % 60;
  return `${mins}:${String(secs).padStart(2, "0")}`;
}

function findActiveLineId(
  lines: SpokenLine[],
  currentMs: number,
  hasStarted: boolean,
): number | null {
  if (lines.length === 0) return null;
  if (!hasStarted && currentMs <= 0) return null;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (currentMs >= line.start_time && currentMs < line.end_time) {
      return line.id;
    }
    const nextLine = lines[i + 1];
    // Hold highlight calmly across the pause gap after a spoken line.
    if (nextLine && currentMs >= line.end_time && currentMs < nextLine.start_time) {
      return line.id;
    }
  }

  const last = lines[lines.length - 1];
  if (currentMs >= last.end_time) return last.id;
  return lines[0].id;
}

function findChunkForTime(
  chunks: ReaderChunkEntry[],
  globalMs: number,
): { chunkIndex: number; localMs: number } {
  for (let i = 0; i < chunks.length; i++) {
    const c = chunks[i];
    const end = c.offset_ms + c.duration_ms;
    if (globalMs < end || i === chunks.length - 1) {
      return {
        chunkIndex: i,
        localMs: Math.max(0, Math.min(c.duration_ms, globalMs - c.offset_ms)),
      };
    }
  }
  return { chunkIndex: 0, localMs: 0 };
}

function ReaderPlayer({ session }: { session: ReaderSession }) {
  const router = useRouter();
  const audioRef = useRef<HTMLAudioElement>(null);
  const lineRefs = useRef<Map<number, HTMLButtonElement>>(new Map());
  const rafRef = useRef<number | null>(null);
  const isSeekingRef = useRef(false);
  const pendingSeekLocalMsRef = useRef<number | null>(null);
  const pendingAutoPlayRef = useRef(false);
  const currentTimeMsRef = useRef(0);
  const didResumeSeekRef = useRef(false);

  const chunks: ReaderChunkEntry[] = useMemo(() => {
    if (session.chunks && session.chunks.length > 0) {
      return session.chunks;
    }
    return [
      {
        index: 0,
        audio_url: session.audio_url,
        duration_ms: session.total_duration_ms,
        offset_ms: 0,
        lines: session.lines,
      },
    ];
  }, [session.audio_url, session.chunks, session.lines, session.total_duration_ms]);

  const storyResumeKey = useMemo(() => getStoryResumeKey(session), [session]);
  const savedLocalResume = useMemo(
    () => readSavedResume(storyResumeKey),
    [storyResumeKey],
  );
  const initialResumeMs =
    session.resumePositionMs && session.resumePositionMs > 1000
      ? Math.min(
          session.resumePositionMs,
          Math.max(0, (session.total_duration_ms || 0) - 1000),
        )
      : savedLocalResume && savedLocalResume.timeMs > 500
        ? Math.min(
            savedLocalResume.timeMs,
            Math.max(0, (session.total_duration_ms || 0) - 500),
          )
        : 0;
  const initialResumePage = savedLocalResume?.page ?? 1;

  const initialChunkInfo = useMemo(
    () =>
      initialResumeMs > 0
        ? findChunkForTime(chunks, initialResumeMs)
        : { chunkIndex: 0, localMs: 0 },
    [chunks, initialResumeMs],
  );

  const [chunkIndex, setChunkIndex] = useState(initialChunkInfo.chunkIndex);
  const [waitingForNext, setWaitingForNext] = useState(false);
  const [isPlaying, setIsPlaying] = useState(false);
  const [hasStarted, setHasStarted] = useState(initialResumeMs > 0);
  const [showResumeBanner, setShowResumeBanner] = useState(initialResumeMs > 0);
  const [currentTimeMs, setCurrentTimeMs] = useState(initialResumeMs);
  const [speed, setSpeed] = useState<PlaybackSpeed>(1);
  const [autoScroll, setAutoScroll] = useState(true);
  const [showBackToReading, setShowBackToReading] = useState(false);
  const [returnSignal, setReturnSignal] = useState(0);
  const [turningPageNumber, setTurningPageNumber] = useState<number | null>(null);
  const programmaticScrollUntilRef = useRef(0);
  const pageTurnTimerRef = useRef<number | null>(null);
  const turnAnimTimerRef = useRef<number | null>(null);
  const prevActivePageRef = useRef<number | null>(null);
  const ambiencePlayerRef = useRef<AmbiencePlayer | null>(null);
  const [availableAmbience, setAvailableAmbience] = useState<AmbienceTrack[]>([]);
  const [audioError, setAudioError] = useState<string | null>(null);
  const hasPdfPages = Boolean(
    session.pdfLayout && session.pdfLayout.pages.length > 0,
  );
  const [viewMode, setViewMode] = useState<"page" | "text">(
    hasPdfPages ? "page" : "text",
  );
  const [visiblePage, setVisiblePage] = useState(1);
  const [displayLines, setDisplayLines] = useState<SpokenLine[]>(session.lines);
  const [editableLayout, setEditableLayout] = useState(session.pdfLayout ?? null);
  const alignedLines = useMemo(
    () =>
      editableLayout
        ? alignLinesToPdfLayout(displayLines, editableLayout)
        : displayLines,
    [displayLines, editableLayout],
  );

  function handleSavePageText(pageNum: number, editedText: string) {
    const trimmed = editedText.trim();
    if (!trimmed) return;
    // Update stored page text so reopening/editing retains the user's fix.
    const nextLayout = editableLayout
      ? {
          ...editableLayout,
          pages: editableLayout.pages.map((p) =>
            p.page === pageNum ? { ...p, text: trimmed } : p,
          ),
        }
      : null;
    if (nextLayout) setEditableLayout(nextLayout);

    // Replace narration text on that page with edited text while falling back highlight to paragraph area.
    const pageAsset = nextLayout?.pages.find((p) => p.page === pageNum);
    const paraFallback = pageAsset?.paragraphs?.[0] ?? {
      x: 8,
      y: 10,
      w: 84,
      h: 80,
    };
    const nextLines = alignedLines.map((line, idx) => {
      const isFirstOnPage =
        line.page === pageNum &&
        alignedLines.findIndex((l) => l.page === pageNum) === idx;
      if (isFirstOnPage) {
        return {
          ...line,
          text: trimmed,
          highlight: [
            { page: pageNum, boxes: [paraFallback], union: paraFallback },
          ],
        };
      }
      return line;
    });
    setDisplayLines(nextLines);
    saveReaderSession(
      { ...session, lines: nextLines, pdfLayout: nextLayout },
      session.title,
    );
  }
  const [feedbackLineId, setFeedbackLineId] = useState<number | null>(null);
  const [feedbackIssue, setFeedbackIssue] = useState<FeedbackIssue>("wrong_emotion");
  const [feedbackNote, setFeedbackNote] = useState("");
  const [feedbackStatus, setFeedbackStatus] = useState<string | null>(null);
  const [fixEmotion, setFixEmotion] = useState<Emotion>("neutral");
  const [isFixingLine, setIsFixingLine] = useState(false);
  const fixAudioRef = useRef<HTMLAudioElement>(null);

  async function handleSubmitFeedback(line: SpokenLine) {
    setFeedbackStatus(null);
    try {
      const resp = await fetch("/api/feedback", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          book_id: session.bookId ?? null,
          line_id: line.id,
          issue: feedbackIssue,
          note: feedbackNote,
          line_text: line.text,
          speaker: line.speaker,
          emotion: line.emotion,
        }),
      });
      if (!resp.ok) {
        setFeedbackStatus("Could not send feedback. Please try again.");
        return;
      }
      setFeedbackNote("");
      setFeedbackStatus("Thanks — feedback saved.");
    } catch {
      setFeedbackStatus("Could not send feedback. Please try again.");
    }
  }

  async function handleFixLine(line: SpokenLine) {
    if (isFixingLine) return;
    setIsFixingLine(true);
    setFeedbackStatus(null);

    try {
      const resp = await fetch("/api/speak", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          bypassCache: true,
          takeSeed: `fix-${line.id}-${Date.now()}`,
          pronunciations: loadCustomPronunciations(),
          lines: [
            {
              id: line.id,
              speaker: line.speaker,
              text: line.text,
              emotion: fixEmotion,
              intensity: Math.max(0.65, line.intensity),
              pace: line.pace,
              pause_after_ms: line.pause_after_ms,
            },
          ],
        }),
      });
      const data = (await resp.json().catch(() => null)) as SpeakResponse | null;
      if (!resp.ok || !data?.audio_url) {
        setFeedbackStatus("Could not regenerate this line. Please try again.");
        return;
      }

      const updatedLines = displayLines.map((l) =>
        l.id === line.id ? { ...l, emotion: fixEmotion } : l,
      );
      setDisplayLines(updatedLines);
      saveReaderSession({ ...session, lines: updatedLines }, session.title);

      if (fixAudioRef.current) {
        audioRef.current?.pause();
        fixAudioRef.current.src = data.audio_url;
        await fixAudioRef.current.play().catch(() => {});
      }
      setFeedbackStatus(`Updated to "${fixEmotion}" — playing new take.`);
    } catch {
      setFeedbackStatus("Could not regenerate this line. Please try again.");
    } finally {
      setIsFixingLine(false);
    }
  }

  useEffect(() => {
    currentTimeMsRef.current = currentTimeMs;
  }, [currentTimeMs]);

  // Save playback position every 5 seconds while listening (and on pause/unload).
  useEffect(() => {
    if (!session.bookId || !isPlaying) return;
    const bookId = session.bookId;

    const intervalId = window.setInterval(() => {
      void savePlaybackProgress(bookId, currentTimeMsRef.current);
    }, 5000);

    return () => {
      window.clearInterval(intervalId);
      void savePlaybackProgress(bookId, currentTimeMsRef.current);
    };
  }, [isPlaying, session.bookId]);

  useEffect(() => {
    if (!session.bookId) return;
    const bookId = session.bookId;
    const onVisibility = () => {
      if (document.visibilityState === "hidden") {
        void savePlaybackProgress(bookId, currentTimeMsRef.current);
      }
    };
    document.addEventListener("visibilitychange", onVisibility);
    return () => document.removeEventListener("visibilitychange", onVisibility);
  }, [session.bookId]);

  const waitingForNextRef = useRef(false);
  const safeChunkIndexRef = useRef(0);

  const safeChunkIndex = Math.min(chunkIndex, Math.max(0, chunks.length - 1));
  const activeChunk = chunks[safeChunkIndex];
  const isComplete = session.isComplete !== false;

  useEffect(() => {
    waitingForNextRef.current = waitingForNext;
    safeChunkIndexRef.current = safeChunkIndex;
  }, [waitingForNext, safeChunkIndex]);

  // Auto-resume playback via session update event when the next chunk finishes voicing.
  useEffect(() => {
    const onSessionUpdate = () => {
      if (!waitingForNextRef.current) return;
      const latest = loadReaderSession();
      const latestCount = latest?.chunks?.length ?? 1;
      if (safeChunkIndexRef.current + 1 < latestCount) {
        pendingAutoPlayRef.current = true;
        pendingSeekLocalMsRef.current = 0;
        waitingForNextRef.current = false;
        setWaitingForNext(false);
        setChunkIndex(safeChunkIndexRef.current + 1);
      } else if (latest?.isComplete !== false) {
        waitingForNextRef.current = false;
        setWaitingForNext(false);
      }
    };
    window.addEventListener("storage", onSessionUpdate);
    window.addEventListener("narria-session-updated", onSessionUpdate);
    return () => {
      window.removeEventListener("storage", onSessionUpdate);
      window.removeEventListener("narria-session-updated", onSessionUpdate);
    };
  }, []);

  const effectiveDurationMs = Math.max(
    chunks.reduce((sum, c) => sum + c.duration_ms, 0),
    session.total_duration_ms,
    1,
  );

  const activeLineId = useMemo(
    () => findActiveLineId(session.lines, currentTimeMs, hasStarted),
    [session.lines, currentTimeMs, hasStarted],
  );

  const scrollToLine = useCallback((lineId: number, instant = false) => {
    const el = lineRefs.current.get(lineId);
    if (!el) return;
    const prefersReduced =
      typeof window !== "undefined" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    programmaticScrollUntilRef.current = Date.now() + 750;
    el.scrollIntoView({
      behavior: instant || prefersReduced ? "auto" : "smooth",
      block: "center",
    });
  }, []);

  const markProgrammaticScroll = useCallback(() => {
    programmaticScrollUntilRef.current = Date.now() + 750;
  }, []);

  // Clean up timers & Web Audio ambience on unmount.
  useEffect(() => {
    ambiencePlayerRef.current = new AmbiencePlayer();
    let active = true;
    void fetch("/api/ambience")
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (active && Array.isArray(d?.tracks)) {
          setAvailableAmbience(d.tracks as AmbienceTrack[]);
        }
      })
      .catch(() => {});

    return () => {
      active = false;
      ambiencePlayerRef.current?.dispose();
      ambiencePlayerRef.current = null;
      if (pageTurnTimerRef.current !== null) {
        window.clearTimeout(pageTurnTimerRef.current);
      }
      if (turnAnimTimerRef.current !== null) {
        window.clearTimeout(turnAnimTimerRef.current);
      }
    };
  }, []);

  // Detect manual user scroll -> pause auto-follow and reveal "Back to reading".
  useEffect(() => {
    const onManualScroll = () => {
      if (Date.now() < programmaticScrollUntilRef.current) return;
      if (autoScroll && hasStarted) {
        setAutoScroll(false);
        setShowBackToReading(true);
      }
    };
    window.addEventListener("wheel", onManualScroll, { passive: true });
    window.addEventListener("touchmove", onManualScroll, { passive: true });
    return () => {
      window.removeEventListener("wheel", onManualScroll);
      window.removeEventListener("touchmove", onManualScroll);
    };
  }, [autoScroll, hasStarted]);

  const activeLinePage = useMemo(() => {
    if (activeLineId === null) return null;
    return alignedLines.find((l) => l.id === activeLineId)?.page ?? null;
  }, [activeLineId, alignedLines]);
  const currentPageNum = activeLinePage ?? visiblePage;

  // Trigger subtle page-turn entrance animation when active page advances.
  useEffect(() => {
    if (activeLinePage === null) return;
    if (
      prevActivePageRef.current !== null &&
      prevActivePageRef.current !== activeLinePage
    ) {
      if (turnAnimTimerRef.current !== null) {
        window.clearTimeout(turnAnimTimerRef.current);
      }
      const nextP = activeLinePage;
      void Promise.resolve().then(() => setTurningPageNumber(nextP));
      turnAnimTimerRef.current = window.setTimeout(() => {
        setTurningPageNumber(null);
      }, 520);
    }
    prevActivePageRef.current = activeLinePage;
  }, [activeLinePage]);

  // Persist last read page + line locally so reopening offers "Continue from page x".
  useEffect(() => {
    if (activeLineId === null || !hasStarted) return;
    writeSavedResume({
      storyKey: storyResumeKey,
      page: activeLinePage ?? visiblePage ?? 1,
      lineId: activeLineId,
      timeMs: currentTimeMsRef.current,
      updatedAt: Date.now(),
    });
  }, [activeLineId, activeLinePage, hasStarted, storyResumeKey, visiblePage]);

  // Keep playbackRate synchronized with selected speed.
  useEffect(() => {
    const audio = audioRef.current;
    if (!audio) return;
    audio.playbackRate = speed;
  }, [speed, activeChunk.audio_url]);

  // Smooth frame-accurate sync while playing.
  useEffect(() => {
    if (!isPlaying) {
      if (rafRef.current !== null) {
        cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
      return;
    }

    const tick = () => {
      const audio = audioRef.current;
      if (audio && !isSeekingRef.current) {
        setCurrentTimeMs(activeChunk.offset_ms + audio.currentTime * 1000);
      }
      rafRef.current = requestAnimationFrame(tick);
    };

    rafRef.current = requestAnimationFrame(tick);
    return () => {
      if (rafRef.current !== null) {
        cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
    };
  }, [activeChunk.offset_ms, isPlaying]);

  // Auto-scroll active line into the vertical center of the screen.
  useEffect(() => {
    if (!autoScroll || activeLineId === null) return;
    scrollToLine(activeLineId);
  }, [activeLineId, autoScroll, scrollToLine]);

  const seekGlobalMs = useCallback(
    (globalMs: number, autoPlay: boolean) => {
      const audio = audioRef.current;
      if (!audio || audioError) return;

      const clamped = Math.max(0, Math.min(effectiveDurationMs, globalMs));
      const target = findChunkForTime(chunks, clamped);
      setCurrentTimeMs(clamped);
      setHasStarted(true);
      setWaitingForNext(false);

      if (target.chunkIndex !== safeChunkIndex) {
        pendingSeekLocalMsRef.current = target.localMs;
        pendingAutoPlayRef.current = autoPlay;
        setChunkIndex(target.chunkIndex);
      } else {
        audio.currentTime = target.localMs / 1000;
        audio.playbackRate = speed;
        if (autoPlay) {
          audio.play().catch(() => setIsPlaying(false));
        }
      }
    },
    [audioError, chunks, effectiveDurationMs, safeChunkIndex, speed],
  );

  const togglePlayPause = useCallback(() => {
    const audio = audioRef.current;
    if (!audio || audioError) return;

    if (audio.paused || audio.ended) {
      if (audio.ended && safeChunkIndex === chunks.length - 1 && isComplete) {
        seekGlobalMs(0, true);
        return;
      }
      audio.playbackRate = speed;
      setHasStarted(true);
      audio.play().catch(() => setIsPlaying(false));
    } else {
      audio.pause();
    }
  }, [audioError, chunks.length, isComplete, safeChunkIndex, seekGlobalMs, speed]);

  const jumpToLine = useCallback(
    (line: SpokenLine) => {
      setAutoScroll(true);
      setShowBackToReading(false);
      scrollToLine(line.id);
      seekGlobalMs(line.start_time, true);
    },
    [scrollToLine, seekGlobalMs],
  );

  const stepLine = useCallback(
    (delta: number) => {
      if (alignedLines.length === 0) return;
      const curIdx = alignedLines.findIndex((l) => l.id === activeLineId);
      const targetIdx =
        curIdx === -1
          ? delta > 0
            ? 0
            : alignedLines.length - 1
          : Math.min(alignedLines.length - 1, Math.max(0, curIdx + delta));
      jumpToLine(alignedLines[targetIdx]);
    },
    [activeLineId, alignedLines, jumpToLine],
  );

  const stepPage = useCallback(
    (delta: number) => {
      if (!editableLayout) return;
      const targetPage = Math.min(
        editableLayout.pageCount,
        Math.max(1, currentPageNum + delta),
      );
      const firstLineOnPage = alignedLines.find((l) => l.page === targetPage);
      setVisiblePage(targetPage);
      if (firstLineOnPage) {
        jumpToLine(firstLineOnPage);
      }
    },
    [alignedLines, currentPageNum, editableLayout, jumpToLine],
  );

  // Keyboard shortcuts: Space = play/pause, Left/Right arrows = previous/next line.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      const tag = target?.tagName.toLowerCase();
      if (tag === "input" || tag === "textarea" || tag === "select") return;

      if (event.code === "Space" && tag !== "button" && tag !== "a") {
        event.preventDefault();
        togglePlayPause();
        return;
      }

      if (event.code === "ArrowRight" || event.code === "ArrowDown") {
        event.preventDefault();
        stepLine(1);
        return;
      }

      if (event.code === "ArrowLeft" || event.code === "ArrowUp") {
        event.preventDefault();
        stepLine(-1);
      }
    };

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [stepLine, togglePlayPause]);

  function handleAudioEnded() {
    if (safeChunkIndex + 1 < chunks.length) {
      const curPage = chunks[safeChunkIndex]?.lines?.[0]?.page ?? activeLinePage;
      const nextChunkPage = chunks[safeChunkIndex + 1]?.lines?.[0]?.page ?? null;
      const isPageChange =
        hasPdfPages && curPage && nextChunkPage && curPage !== nextChunkPage;

      const advance = () => {
        pendingSeekLocalMsRef.current = 0;
        pendingAutoPlayRef.current = true;
        setWaitingForNext(false);
        setChunkIndex(safeChunkIndex + 1);
      };

      if (isPageChange) {
        setTurningPageNumber(nextChunkPage);
        if (pageTurnTimerRef.current !== null) {
          window.clearTimeout(pageTurnTimerRef.current);
        }
        // Calm ~400ms pause when turning to the next page.
        pageTurnTimerRef.current = window.setTimeout(advance, PAGE_TURN_PAUSE_MS);
      } else {
        advance();
      }
    } else if (!isComplete) {
      setIsPlaying(false);
      setWaitingForNext(true);
    } else {
      setIsPlaying(false);
      setCurrentTimeMs(effectiveDurationMs);
      ambiencePlayerRef.current?.fadeOutAndStop(1.2);
    }
  }

  function handleSeekStart() {
    isSeekingRef.current = true;
  }

  function handleSeekChange(valueMs: number) {
    setCurrentTimeMs(valueMs);
    setHasStarted(true);
  }

  function handleSeekCommit(valueMs: number) {
    isSeekingRef.current = false;
    seekGlobalMs(valueMs, isPlaying);
  }

  const progressPct = Math.min(
    100,
    Math.max(0, (currentTimeMs / effectiveDurationMs) * 100),
  );

  const activeAmbienceTrack = useMemo(() => {
    if (!session.ambience?.enabled || availableAmbience.length === 0) return null;
    const manualId = session.ambience.trackId;
    if (manualId) {
      return availableAmbience.find((t) => t.id === manualId) ?? null;
    }
    const lineAmbienceId =
      activeLineId !== null
        ? alignedLines.find((l) => l.id === activeLineId)?.ambienceId ?? null
        : null;
    if (!lineAmbienceId) return null;
    return availableAmbience.find((t) => t.id === lineAmbienceId) ?? null;
  }, [activeLineId, alignedLines, availableAmbience, session.ambience]);

  const isLineCurrentlySpeaking = useMemo(() => {
    if (!isPlaying || activeLineId === null) return false;
    const active = alignedLines.find((l) => l.id === activeLineId);
    if (!active) return false;
    return currentTimeMs >= active.start_time && currentTimeMs < active.end_time;
  }, [activeLineId, alignedLines, currentTimeMs, isPlaying]);

  // Sync ambience engine with play/pause/track/volume/ducking (autoplay-safe).
  useEffect(() => {
    const player = ambiencePlayerRef.current;
    if (!player) return;
    player.setVolume(session.ambience?.volume ?? DEFAULT_AMBIENCE_VOLUME);
    player.setSpeaking(isLineCurrentlySpeaking);

    if (!session.ambience?.enabled || !activeAmbienceTrack) {
      player.fadeOutAndStop(1.2);
      return;
    }
    if (isPlaying) {
      void player.playTrack(activeAmbienceTrack.id, activeAmbienceTrack.filePath);
    } else {
      player.pause();
    }
  }, [
    activeAmbienceTrack,
    isLineCurrentlySpeaking,
    isPlaying,
    session.ambience?.enabled,
    session.ambience?.volume,
  ]);

  const speakersCount = useMemo(
    () => new Set(session.lines.map((l) => l.speaker)).size,
    [session.lines],
  );

  return (
    <div className="app-backdrop min-h-dvh text-[var(--color-ink)]">
      <audio ref={fixAudioRef} preload="none" className="hidden" />
      <audio
        ref={audioRef}
        src={activeChunk.audio_url}
        preload="auto"
        onLoadedMetadata={(e) => {
          const audio = e.currentTarget;
          audio.playbackRate = speed;
          if (!didResumeSeekRef.current && initialResumeMs > 0) {
            didResumeSeekRef.current = true;
            audio.currentTime = initialChunkInfo.localMs / 1000;
          }
          if (pendingSeekLocalMsRef.current !== null) {
            audio.currentTime = pendingSeekLocalMsRef.current / 1000;
            pendingSeekLocalMsRef.current = null;
          }
          if (pendingAutoPlayRef.current) {
            pendingAutoPlayRef.current = false;
            audio.play().catch(() => setIsPlaying(false));
          }
        }}
        onPlay={() => {
          setIsPlaying(true);
          setHasStarted(true);
          setWaitingForNext(false);
          setShowResumeBanner(false);
        }}
        onPause={() => {
          setIsPlaying(false);
          if (session.bookId) {
            void savePlaybackProgress(session.bookId, currentTimeMsRef.current);
          }
        }}
        onEnded={handleAudioEnded}
        onTimeUpdate={(e) => {
          if (!isSeekingRef.current) {
            setCurrentTimeMs(
              activeChunk.offset_ms + e.currentTarget.currentTime * 1000,
            );
          }
        }}
        onError={() => {
          setIsPlaying(false);
          setAudioError(
            "Something went wrong while playing this story. Please go back and create it again.",
          );
        }}
      />

      {/* Full-width Obsidian Top Bar */}
      <header className="obsidian-header sticky top-0 z-30 w-full">
        <div className="mx-auto flex max-w-[1200px] items-center justify-between gap-3 px-4 py-3 sm:px-8">
          <div className="flex items-center gap-2">
            <BrandLogo dark />
          </div>

          <TopNavPills active="listen" />

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => {
                const next = !autoScroll;
                setAutoScroll(next);
                if (next && activeLineId !== null) {
                  scrollToLine(activeLineId);
                }
              }}
              aria-pressed={autoScroll}
              className={`inline-flex min-h-[40px] shrink-0 touch-manipulation items-center gap-1.5 rounded-full border px-3.5 py-1.5 text-xs font-bold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E11D38]/50 ${
                autoScroll
                  ? "border-[#E11D38]/60 bg-[#B80D28]/25 text-white"
                  : "border-white/15 bg-white/5 text-white/75 hover:border-white/35"
              }`}
            >
              <span
                className={`h-2 w-2 rounded-full ${
                  autoScroll ? "bg-[#E11D38]" : "bg-white/40"
                }`}
              />
              <span className="hidden sm:inline">Auto-scroll</span>
              <span className="sm:hidden">Follow</span>
            </button>
            <AuthControls />
          </div>
        </div>
      </header>

      {/* Centered white page reading column */}
      <main
        className={`mx-auto px-4 pb-56 pt-8 sm:px-6 sm:pb-48 sm:pt-12 ${
          viewMode === "page" && hasPdfPages ? "max-w-[960px]" : "max-w-[780px]"
        }`}
      >
        {/* Story meta header */}
        <div className="animate-fade-up mb-8 text-center sm:mb-10">
          <div className="inline-flex flex-wrap items-center justify-center gap-2 rounded-full border border-[var(--color-border)] bg-[var(--color-surface)] px-4 py-1.5 text-xs font-bold text-[var(--color-muted)] shadow-sm">
            {isPlaying && <WaveformIndicator active />}
            <span>
              {session.lines.length} {session.lines.length === 1 ? "line" : "lines"} ·{" "}
              {speakersCount} {speakersCount === 1 ? "voice" : "voices"} ·{" "}
              {formatTime(effectiveDurationMs)}
            </span>
          </div>
          <h1 className="mt-4 text-3xl font-bold leading-tight tracking-[-0.03em] text-[var(--color-ink)] sm:text-[2.6rem]">
            {session.title || "Your Story"}
          </h1>
          <p className="mt-2.5 text-base text-[var(--color-muted)]">
            Tap any line to jump straight to that moment.
          </p>
          {showResumeBanner && (
            <div className="mt-4 inline-flex flex-wrap items-center justify-center gap-2.5 rounded-full border border-[var(--color-primary)]/30 bg-[var(--color-surface-soft)] px-4 py-2 text-xs font-bold text-[var(--color-primary)]">
              <button
                type="button"
                onClick={() => {
                  setShowResumeBanner(false);
                  setAutoScroll(true);
                  setShowBackToReading(false);
                  setReturnSignal((n) => n + 1);
                  seekGlobalMs(initialResumeMs, true);
                }}
                className="hover:opacity-80"
              >
                {hasPdfPages
                  ? `Continue from page ${initialResumePage}`
                  : `Continue from where you left off (${formatTime(initialResumeMs)})`}
              </button>
              <span aria-hidden="true" className="opacity-40">
                ·
              </span>
              <button
                type="button"
                onClick={() => {
                  setShowResumeBanner(false);
                  seekGlobalMs(0, true);
                }}
                className="underline underline-offset-2 hover:opacity-80"
              >
                Start over
              </button>
            </div>
          )}
          <div className="mt-5 flex flex-wrap items-center justify-center gap-3">
            {hasPdfPages && session.pdfLayout && (
              <>
                <div
                  role="tablist"
                  aria-label="Reading view"
                  className="inline-flex rounded-full border border-[var(--color-border)] bg-[var(--color-surface)] p-1 text-xs shadow-sm"
                >
                  <button
                    type="button"
                    role="tab"
                    aria-selected={viewMode === "page"}
                    onClick={() => setViewMode("page")}
                    className={`min-h-[36px] rounded-full px-4 font-bold transition-all ${
                      viewMode === "page"
                        ? "btn-brand"
                        : "text-[var(--color-muted)] hover:text-[var(--color-ink)]"
                    }`}
                  >
                    Page view
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={viewMode === "text"}
                    onClick={() => setViewMode("text")}
                    className={`min-h-[36px] rounded-full px-4 font-bold transition-all ${
                      viewMode === "text"
                        ? "btn-brand"
                        : "text-[var(--color-muted)] hover:text-[var(--color-ink)]"
                    }`}
                  >
                    Text view
                  </button>
                </div>
                <span className="rounded-full border border-[var(--color-border)] bg-[var(--color-surface)] px-3.5 py-1.5 font-mono text-xs font-bold tabular-nums text-[var(--color-muted)] shadow-sm">
                  Page {Math.min(session.pdfLayout.pageCount, Math.max(1, currentPageNum))} of{" "}
                  {session.pdfLayout.pageCount}
                </span>
              </>
            )}
            <button
              type="button"
              onClick={async () => {
                const ok = window.confirm(
                  "Delete this story? This removes the story text, lines, and audio permanently.",
                );
                if (!ok) return;
                try {
                  if (session.bookId) {
                    await deleteBookCompletely(session.bookId);
                  }
                  clearReaderSession();
                  router.push(session.bookId ? "/library" : "/");
                } catch (err) {
                  console.error("[reader] delete error:", err);
                  setAudioError("Could not delete this story. Please try again.");
                }
              }}
              className="min-h-[36px] rounded-full px-3 text-xs font-bold text-[var(--color-danger)] transition-colors hover:bg-[var(--color-danger)]/10"
            >
              Delete my story
            </button>
          </div>
        </div>

        {audioError && (
          <div
            role="alert"
            className="mb-8 rounded-[20px] border border-[var(--color-danger)]/30 bg-[var(--color-danger)]/10 px-5 py-3.5 text-sm font-bold text-[var(--color-danger)]"
          >
            {audioError}{" "}
            <Link href="/" className="underline underline-offset-2">
              Back to Create
            </Link>
          </div>
        )}

        {viewMode === "page" && editableLayout ? (
          <PdfPageReader
            layout={editableLayout}
            lines={alignedLines}
            activeLineId={activeLineId}
            currentTimeMs={currentTimeMs}
            autoScroll={autoScroll}
            returnSignal={returnSignal}
            turningPageNumber={turningPageNumber}
            preparingPageNumber={
              waitingForNext
                ? Math.min(
                    editableLayout.pageCount,
                    (activeLinePage ?? 0) + 1,
                  )
                : null
            }
            onJumpToLine={jumpToLine}
            onVisiblePageChange={setVisiblePage}
            onSavePageText={handleSavePageText}
            onProgrammaticScroll={markProgrammaticScroll}
          />
        ) : (
        <div className="surface-card overflow-hidden">
          <div className="h-1 w-full bg-[var(--gradient-brand)]" />
          <div className="p-4 sm:p-8">
          <article
            aria-label="Story lines"
            className="flex flex-col gap-2.5 sm:gap-3.5"
          >
            {alignedLines.map((line, lineIdx) => {
              const activeIdx =
                activeLineId === null
                  ? -1
                  : alignedLines.findIndex((l) => l.id === activeLineId);
              const isActive = line.id === activeLineId;
              const isAlreadyRead = activeIdx !== -1 && lineIdx < activeIdx;
              const isFeedbackOpen = feedbackLineId === line.id;
              const emotionStyle = EMOTION_THEME[line.emotion] ?? EMOTION_THEME.neutral;
              const speakerBg = getSpeakerGradient(line.speaker);
              const wordTimings = isActive
                ? estimateWordTimings(line.text, line.start_time, line.end_time)
                : null;
              const activeWordIdx = wordTimings
                ? findActiveWordIndex(wordTimings, currentTimeMs)
                : -1;

              return (
                <div
                  key={line.id}
                  className={`group relative rounded-[22px] px-4 py-4 transition-all duration-300 sm:px-6 sm:py-5 ${
                    isActive
                      ? "playing-line-glow"
                      : isAlreadyRead
                        ? "border-l-[5px] border-transparent opacity-55 hover:bg-[var(--color-surface-tint)] hover:opacity-90"
                        : "border-l-[5px] border-transparent hover:bg-[var(--color-surface-tint)]"
                  }`}
                >
                  <button
                    type="button"
                    ref={(node) => {
                      if (node) {
                        lineRefs.current.set(line.id, node);
                      } else {
                        lineRefs.current.delete(line.id);
                      }
                    }}
                    onClick={() => jumpToLine(line)}
                    aria-current={isActive ? "true" : undefined}
                    className="w-full touch-manipulation text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-primary)]/50 focus-visible:ring-offset-2 focus-visible:ring-offset-[var(--color-surface)]"
                  >
                    <div className="mb-2.5 flex flex-wrap items-center gap-2">
                      <span
                        style={{ background: speakerBg }}
                        className="inline-flex items-center gap-1.5 rounded-full px-3.5 py-1 text-[11px] font-bold uppercase tracking-[0.06em] text-white shadow-sm"
                      >
                        {line.speaker}
                      </span>
                      <span
                        style={{
                          backgroundColor: emotionStyle.bg,
                          color: emotionStyle.text,
                        }}
                        className="inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-[11px] font-bold capitalize"
                      >
                        <span
                          aria-hidden="true"
                          style={{ backgroundColor: emotionStyle.dot }}
                          className="h-2 w-2 rounded-full"
                        />
                        {line.emotion}
                      </span>
                      {isActive && (
                        <span className="ml-auto inline-flex items-center gap-2 font-mono text-xs font-bold tabular-nums text-[var(--color-secondary)]">
                          {isPlaying && <WaveformIndicator active />}
                          {formatTime(line.start_time)}
                        </span>
                      )}
                    </div>

                    <p
                      className={`text-[1.1rem] leading-[1.8] transition-colors duration-300 sm:text-[1.2rem] ${
                        isActive
                          ? "font-bold text-[var(--color-ink)]"
                          : "font-normal text-[var(--color-ink)]/90 group-hover:text-[var(--color-ink)]"
                      }`}
                    >
                      {wordTimings && wordTimings.length > 0
                        ? wordTimings.map((wt, wi) => {
                            const isWordNow = wi === activeWordIdx;
                            return (
                              <span key={`${line.id}-w-${wi}`}>
                                <span
                                  className={`rounded-[4px] px-[2px] transition-all duration-150 ease-out motion-reduce:transition-none ${
                                    isWordNow
                                      ? "border-b-2 border-[var(--color-secondary)] bg-[var(--color-primary)]/16 shadow-[0_0_10px_rgba(255,61,154,0.28)]"
                                      : wi < activeWordIdx
                                        ? "opacity-80"
                                        : ""
                                  }`}
                                >
                                  {wt.word}
                                </span>
                                {wi < wordTimings.length - 1 ? " " : ""}
                              </span>
                            );
                          })
                        : line.text}
                    </p>
                  </button>

                  <div className="mt-2 flex items-center justify-end">
                    <button
                      type="button"
                      onClick={() => {
                        if (isFeedbackOpen) {
                          setFeedbackLineId(null);
                        } else {
                          setFeedbackLineId(line.id);
                          setFixEmotion(line.emotion);
                          setFeedbackStatus(null);
                        }
                      }}
                      className="text-xs font-bold text-[var(--color-muted)] opacity-75 transition-opacity hover:text-[var(--color-primary)] hover:opacity-100"
                    >
                      {isFeedbackOpen ? "Close" : "sounds wrong"}
                    </button>
                  </div>

                  {isFeedbackOpen && (
                    <div className="mt-3 flex flex-col gap-3 rounded-[18px] border border-[var(--color-border)] bg-[var(--color-surface-tint)] p-4 text-xs text-[var(--color-ink)]">
                      <div className="flex flex-wrap gap-1.5">
                        {FEEDBACK_ISSUES.map((issue) => (
                          <button
                            key={issue}
                            type="button"
                            onClick={() => setFeedbackIssue(issue)}
                            className={`min-h-[34px] rounded-full border px-3 py-1 text-xs font-bold transition-colors ${
                              feedbackIssue === issue
                                ? "border-[var(--color-primary)] bg-[var(--color-primary)] text-white"
                                : "border-[var(--color-border-strong)] bg-[var(--color-surface)] text-[var(--color-muted)] hover:border-[var(--color-primary)]"
                            }`}
                          >
                            {FEEDBACK_ISSUE_LABELS[issue]}
                          </button>
                        ))}
                      </div>

                      <div className="flex flex-wrap items-center gap-2">
                        <input
                          type="text"
                          value={feedbackNote}
                          onChange={(e) => setFeedbackNote(e.target.value)}
                          placeholder="Optional note..."
                          className="min-h-[40px] min-w-[160px] flex-1 rounded-full border border-[var(--color-border-strong)] bg-[var(--color-surface)] px-4 py-1.5 text-xs text-[var(--color-ink)] placeholder:text-[var(--color-muted)] focus:border-[var(--color-primary)] focus:outline-none"
                        />
                        <button
                          type="button"
                          onClick={() => void handleSubmitFeedback(line)}
                          className="btn-secondary min-h-[40px] px-4 py-1.5 text-xs"
                        >
                          Send feedback
                        </button>
                      </div>

                      {/* One-click Fix this line */}
                      <div className="flex flex-wrap items-center gap-2 border-t border-[var(--color-border)] pt-3">
                        <span className="text-xs font-bold text-[var(--color-muted)]">
                          Fix emotion:
                        </span>
                        <select
                          value={fixEmotion}
                          onChange={(e) => setFixEmotion(e.target.value as Emotion)}
                          className="min-h-[38px] rounded-full border border-[var(--color-border-strong)] bg-[var(--color-surface)] px-3 py-1 text-xs font-bold capitalize text-[var(--color-ink)]"
                        >
                          {EMOTIONS.map((em) => (
                            <option key={em} value={em}>
                              {em}
                            </option>
                          ))}
                        </select>
                        <button
                          type="button"
                          disabled={isFixingLine}
                          onClick={() => void handleFixLine(line)}
                          className="btn-brand min-h-[38px] px-4 py-1 text-xs disabled:opacity-60"
                        >
                          {isFixingLine ? "Fixing..." : "Fix this line"}
                        </button>
                      </div>

                      {feedbackStatus && (
                        <p className="text-xs font-bold text-[var(--color-primary)]">
                          {feedbackStatus}
                        </p>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </article>
          </div>
        </div>
        )}
      </main>

      {/* Floating "Back to reading" pill when user scrolls manually */}
      {showBackToReading && !autoScroll && activeLineId !== null && (
        <div className="pointer-events-none fixed inset-x-0 bottom-[148px] z-30 flex justify-center px-4 sm:bottom-[138px]">
          <button
            type="button"
            onClick={() => {
              setAutoScroll(true);
              setShowBackToReading(false);
              setReturnSignal((n) => n + 1);
              if (viewMode === "text") {
                scrollToLine(activeLineId);
              }
            }}
            className="btn-brand pointer-events-auto inline-flex min-h-[44px] touch-manipulation items-center gap-1.5 px-5 py-2 text-xs"
          >
            <span>Back to reading</span>
          </button>
        </div>
      )}

      {/* Floating white control bar fixed at the bottom */}
      <footer
        aria-label="Audio controls"
        className="pointer-events-none fixed inset-x-0 bottom-[max(0.75rem,env(safe-area-inset-bottom))] z-30 px-3 sm:bottom-5 sm:px-6"
      >
        <div className="floating-control-bar pointer-events-auto mx-auto max-w-[820px] overflow-hidden rounded-[26px]">
          {/* Thin signature gradient progress bar */}
          <div className="h-[4px] w-full bg-[var(--color-surface-soft)]">
            <div
              className="progress-brand h-full transition-[width] duration-200 ease-out motion-reduce:transition-none"
              style={{ width: `${Math.round(progressPct)}%` }}
            />
          </div>

          <div className="flex flex-col gap-3 px-4 py-3 sm:px-6 sm:py-3.5">
            <div className="flex items-center gap-3">
              <span className="w-10 shrink-0 font-mono text-xs font-bold tabular-nums text-[var(--color-muted)]">
                {formatTime(currentTimeMs)}
              </span>
              <input
                type="range"
                aria-label="Seek audio position"
                min={0}
                max={effectiveDurationMs}
                step={50}
                value={Math.min(currentTimeMs, effectiveDurationMs)}
                onPointerDown={handleSeekStart}
                onMouseDown={handleSeekStart}
                onTouchStart={handleSeekStart}
                onChange={(e) => handleSeekChange(Number(e.target.value))}
                onPointerUp={(e) =>
                  handleSeekCommit(Number(e.currentTarget.value))
                }
                onMouseUp={(e) =>
                  handleSeekCommit(Number(e.currentTarget.value))
                }
                onTouchEnd={(e) =>
                  handleSeekCommit(Number(e.currentTarget.value))
                }
                onKeyUp={(e) =>
                  handleSeekCommit(Number(e.currentTarget.value))
                }
                className="reader-seek w-full"
                style={{
                  background: `linear-gradient(to right, #9E0B22 0%, #E11D38 ${progressPct}%, #EFEAEB ${progressPct}%, #EFEAEB 100%)`,
                }}
              />
              <span className="shrink-0 text-right font-mono text-xs font-bold tabular-nums text-[var(--color-muted)]">
                {hasPdfPages && editableLayout
                  ? `Page ${Math.min(editableLayout.pageCount, Math.max(1, currentPageNum))} of ${editableLayout.pageCount} · ${Math.round(progressPct)}%`
                  : `${Math.round(progressPct)}%`}
              </span>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2.5">
              <div className="flex items-center gap-1.5 sm:gap-2">
                {hasPdfPages && (
                  <button
                    type="button"
                    onClick={() => stepPage(-1)}
                    disabled={currentPageNum <= 1}
                    aria-label="Previous page"
                    className="flex h-11 min-w-[40px] touch-manipulation items-center justify-center rounded-full border border-[var(--color-border-strong)] bg-[var(--color-surface)] px-2.5 text-sm font-bold text-[var(--color-ink)] transition-colors hover:border-[var(--color-primary)] hover:text-[var(--color-primary)] disabled:opacity-40"
                  >
                    «
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => stepLine(-1)}
                  aria-label="Previous line"
                  className="flex h-11 w-11 touch-manipulation items-center justify-center rounded-full border border-[var(--color-border-strong)] bg-[var(--color-surface)] text-base font-bold text-[var(--color-ink)] transition-colors hover:border-[var(--color-primary)] hover:text-[var(--color-primary)]"
                >
                  ‹
                </button>
                <button
                  type="button"
                  onClick={togglePlayPause}
                  disabled={Boolean(audioError)}
                  aria-label={isPlaying ? "Pause narration" : "Play narration"}
                  className="btn-brand flex h-12 w-12 shrink-0 touch-manipulation items-center justify-center focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-primary)]/50 focus-visible:ring-offset-2 focus-visible:ring-offset-[var(--color-surface)] disabled:cursor-not-allowed disabled:opacity-50"
                >
                  {isPlaying ? (
                    <WaveformIndicator active light />
                  ) : (
                    <svg
                      viewBox="0 0 24 24"
                      fill="currentColor"
                      className="ml-0.5 h-5 w-5"
                      aria-hidden="true"
                    >
                      <path d="M7 5.2v13.6c0 .8.9 1.3 1.6.9l11-6.8c.7-.4.7-1.4 0-1.8l-11-6.8c-.7-.4-1.6.1-1.6.9Z" />
                    </svg>
                  )}
                </button>
                <button
                  type="button"
                  onClick={() => stepLine(1)}
                  aria-label="Next line"
                  className="flex h-11 w-11 touch-manipulation items-center justify-center rounded-full border border-[var(--color-border-strong)] bg-[var(--color-surface)] text-base font-bold text-[var(--color-ink)] transition-colors hover:border-[var(--color-primary)] hover:text-[var(--color-primary)]"
                >
                  ›
                </button>
                {hasPdfPages && (
                  <button
                    type="button"
                    onClick={() => stepPage(1)}
                    disabled={
                      Boolean(
                        editableLayout && currentPageNum >= editableLayout.pageCount,
                      )
                    }
                    aria-label="Next page"
                    className="flex h-11 min-w-[40px] touch-manipulation items-center justify-center rounded-full border border-[var(--color-border-strong)] bg-[var(--color-surface)] px-2.5 text-sm font-bold text-[var(--color-ink)] transition-colors hover:border-[var(--color-primary)] hover:text-[var(--color-primary)] disabled:opacity-40"
                  >
                    »
                  </button>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <div
                  role="group"
                  aria-label="Playback speed"
                  className="inline-flex items-center gap-0.5 rounded-full border border-[var(--color-border)] bg-[var(--color-surface-soft)] p-1"
                >
                  {SPEEDS.map((option) => {
                    const selected = option === speed;
                    return (
                      <button
                        key={option}
                        type="button"
                        onClick={() => setSpeed(option)}
                        aria-pressed={selected}
                        className={`min-h-[36px] min-w-[44px] touch-manipulation rounded-full px-2.5 text-xs font-bold tabular-nums transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-primary)]/40 sm:min-w-[48px] ${
                          selected
                            ? "bg-[var(--color-primary)] text-white shadow-sm"
                            : "text-[var(--color-muted)] hover:text-[var(--color-ink)]"
                        }`}
                      >
                        {option}x
                      </button>
                    );
                  })}
                </div>
                {activeAmbienceTrack && isPlaying && (
                  <span className="inline-flex items-center rounded-full border border-[var(--color-border)] bg-[var(--color-surface)] px-3 py-1 text-xs font-bold text-[var(--color-primary)] shadow-sm">
                    ♪ {activeAmbienceTrack.name}
                  </span>
                )}
              </div>
            </div>
          </div>
        </div>
      </footer>
    </div>
  );
}

export function StoryReader() {
  const searchParams = useSearchParams();
  const bookId = searchParams.get("book");

  const localSession = useSyncExternalStore(
    subscribeToSession,
    getClientSessionSnapshot,
    getServerSessionSnapshot,
  );

  const [cloudSession, setCloudSession] = useState<ReaderSession | null | undefined>(
    undefined,
  );
  const [cloudError, setCloudError] = useState<string | null>(null);

  useEffect(() => {
    if (!bookId) return;
    let active = true;

    loadBookForReader(bookId)
      .then((loaded) => {
        if (!active) return;
        setCloudSession(loaded);
      })
      .catch((err) => {
        console.error("[reader] load book error:", err);
        if (!active) return;
        setCloudError("Could not load this saved story. Please sign in and try again.");
        setCloudSession(null);
      });

    return () => {
      active = false;
    };
  }, [bookId]);

  if (bookId) {
    if (cloudSession === undefined) {
      return (
        <div className="flex min-h-dvh flex-col items-center justify-center bg-[var(--color-bg)] px-6 text-[var(--color-muted)]">
          <WaveformIndicator active />
          <p className="mt-4 text-base font-bold">Opening your story…</p>
        </div>
      );
    }

    if (cloudSession === null) {
      return (
        <div className="flex min-h-dvh flex-col items-center justify-center bg-[var(--color-bg)] px-6 pb-24 text-center text-[var(--color-ink)]">
          <div className="surface-card animate-fade-up max-w-md px-8 py-10">
            <EmptyIllustration variant="headphones" />
            <h1 className="mt-4 text-2xl font-bold tracking-tight">
              Story unavailable
            </h1>
            <p className="mt-2 text-base leading-relaxed text-[var(--color-muted)]">
              {cloudError ?? "We couldn't find this story in your library."}
            </p>
            <Link
              href="/library"
              className="btn-brand mt-7 inline-flex min-h-[48px] touch-manipulation items-center gap-2 px-7 py-3 text-sm"
            >
              <span aria-hidden="true">←</span>
              <span>Back to Library</span>
            </Link>
          </div>
          <MobileBottomNav active="listen" />
        </div>
      );
    }

    return <ReaderPlayer key={`cloud-${cloudSession.bookId}`} session={cloudSession} />;
  }

  if (localSession === undefined) {
    return (
      <div className="flex min-h-dvh flex-col items-center justify-center bg-[var(--color-bg)] px-6 text-[var(--color-muted)]">
        <WaveformIndicator active />
        <p className="mt-4 text-base font-bold">Opening your story…</p>
      </div>
    );
  }

  if (localSession === null) {
    return (
      <div className="flex min-h-dvh flex-col items-center justify-center bg-[var(--color-bg)] px-6 pb-24 text-center text-[var(--color-ink)]">
        <div className="surface-card animate-fade-up max-w-md px-8 py-10">
          <EmptyIllustration variant="headphones" />
          <h1 className="mt-4 text-2xl font-bold tracking-tight">
            No story ready to play yet
          </h1>
          <p className="mt-2 text-base leading-relaxed text-[var(--color-muted)]">
            Paste a short story and create its narration first, then come back
            here to listen and read along.
          </p>
          <Link
            href="/"
            className="btn-brand mt-7 inline-flex min-h-[48px] touch-manipulation items-center gap-2 px-7 py-3 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-primary)]/50"
          >
            <span aria-hidden="true">←</span>
            <span>Create Narration</span>
          </Link>
        </div>
        <MobileBottomNav active="listen" />
      </div>
    );
  }

  return <ReaderPlayer key={localSession.audio_url} session={localSession} />;
}
