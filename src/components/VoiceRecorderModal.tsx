"use client";

import { useEffect, useRef, useState } from "react";
import {
  MAX_RECORD_SECONDS,
  MIN_RECORD_SECONDS,
  VOICE_CLONE_PROMPT_TEXT,
  analyzeAndEncodeWav24kMono,
} from "@/lib/audio-wav";

interface VoiceRecorderModalProps {
  open: boolean;
  existingVoiceId: string | null;
  onClose: () => void;
  onSaved: (voiceId: string, durationSec: number) => void;
  onDeleted: () => void;
}

function formatTimer(sec: number): string {
  const total = Math.max(0, Math.floor(sec));
  const mins = Math.floor(total / 60);
  const rem = total % 60;
  return `${mins}:${String(rem).padStart(2, "0")}`;
}

export function VoiceRecorderModal({
  open,
  existingVoiceId,
  onClose,
  onSaved,
  onDeleted,
}: VoiceRecorderModalProps) {
  const [consent, setConsent] = useState(false);
  const [isRecording, setIsRecording] = useState(false);
  const [isProcessing, setIsProcessing] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [isDeleting, setIsDeleting] = useState(false);

  const [elapsedSec, setElapsedSec] = useState(0);
  const [level, setLevel] = useState(0);
  const [error, setError] = useState<string | null>(null);

  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [wavBlob, setWavBlob] = useState<Blob | null>(null);
  const [durationSec, setDurationSec] = useState(0);
  const [isPreviewPlaying, setIsPreviewPlaying] = useState(false);

  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const timerRef = useRef<number | null>(null);
  const startedAtRef = useRef<number>(0);
  const rafRef = useRef<number | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const previewAudioRef = useRef<HTMLAudioElement>(null);

  const stopMeterAndStream = () => {
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    if (timerRef.current !== null) {
      window.clearInterval(timerRef.current);
      timerRef.current = null;
    }
    if (audioCtxRef.current) {
      void audioCtxRef.current.close().catch(() => {});
      audioCtxRef.current = null;
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
    setLevel(0);
  };

  useEffect(() => {
    return () => {
      stopMeterAndStream();
      if (previewUrl) URL.revokeObjectURL(previewUrl);
    };
  }, [previewUrl]);

  if (!open) return null;

  function resetRecordingState() {
    previewAudioRef.current?.pause();
    setIsPreviewPlaying(false);
    if (previewUrl) {
      URL.revokeObjectURL(previewUrl);
    }
    setPreviewUrl(null);
    setWavBlob(null);
    setDurationSec(0);
    setElapsedSec(0);
    setError(null);
  }

  function handleStopRecording() {
    if (
      mediaRecorderRef.current &&
      mediaRecorderRef.current.state !== "inactive"
    ) {
      mediaRecorderRef.current.stop();
    }
    setIsRecording(false);
    stopMeterAndStream();
  }

  async function handleStartRecording() {
    if (!consent || isRecording || isProcessing) return;
    resetRecordingState();
    setError(null);

    if (!navigator.mediaDevices?.getUserMedia) {
      setError("Microphone recording isn't supported in this browser.");
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: false,
        },
      });
      streamRef.current = stream;

      // Live volume meter via Web Audio AnalyserNode.
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext })
          .webkitAudioContext;
      const ctx = new AudioCtx();
      audioCtxRef.current = ctx;
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 512;
      const source = ctx.createMediaStreamSource(stream);
      source.connect(analyser);
      const data = new Uint8Array(analyser.frequencyBinCount);

      const tickMeter = () => {
        analyser.getByteTimeDomainData(data);
        let sumSq = 0;
        for (let i = 0; i < data.length; i++) {
          const v = (data[i] - 128) / 128;
          sumSq += v * v;
        }
        const rms = Math.sqrt(sumSq / data.length);
        setLevel(Math.min(1, rms * 4.5));
        rafRef.current = requestAnimationFrame(tickMeter);
      };
      rafRef.current = requestAnimationFrame(tickMeter);

      chunksRef.current = [];
      const recorder = new MediaRecorder(stream);
      mediaRecorderRef.current = recorder;

      recorder.ondataavailable = (ev) => {
        if (ev.data.size > 0) chunksRef.current.push(ev.data);
      };

      recorder.onstop = () => {
        const measuredSec = (Date.now() - startedAtRef.current) / 1000;
        const rawBlob = new Blob(chunksRef.current, {
          type: recorder.mimeType || "audio/webm",
        });
        setIsProcessing(true);
        void analyzeAndEncodeWav24kMono(rawBlob, measuredSec)
          .then((res) => {
            if (!res.ok || !res.wavBlob) {
              setError(res.message ?? "Please try again.");
              return;
            }
            const url = URL.createObjectURL(res.wavBlob);
            setWavBlob(res.wavBlob);
            setPreviewUrl(url);
            setDurationSec(res.durationSec);
          })
          .catch(() => {
            setError("Please try again — we couldn't process that recording.");
          })
          .finally(() => {
            setIsProcessing(false);
          });
      };

      startedAtRef.current = Date.now();
      recorder.start();
      setIsRecording(true);
      setElapsedSec(0);

      timerRef.current = window.setInterval(() => {
        const sec = (Date.now() - startedAtRef.current) / 1000;
        setElapsedSec(sec);
        if (sec >= MAX_RECORD_SECONDS) {
          handleStopRecording();
        }
      }, 200);
    } catch {
      stopMeterAndStream();
      setError(
        "Please allow microphone access in your browser and try again.",
      );
    }
  }

  function handleTogglePreview() {
    const audio = previewAudioRef.current;
    if (!audio || !previewUrl) return;
    if (isPreviewPlaying) {
      audio.pause();
      setIsPreviewPlaying(false);
    } else {
      audio.currentTime = 0;
      void audio
        .play()
        .then(() => setIsPreviewPlaying(true))
        .catch(() => setIsPreviewPlaying(false));
    }
  }

  async function handleSaveVoice() {
    if (!wavBlob || !consent || isSaving) return;
    setIsSaving(true);
    setError(null);
    try {
      const formData = new FormData();
      formData.append("audio", wavBlob, "voice.wav");
      formData.append("consent", "true");
      formData.append("durationSec", String(durationSec));
      formData.append("transcript", VOICE_CLONE_PROMPT_TEXT);
      if (existingVoiceId) {
        formData.append("voiceId", existingVoiceId);
      }

      const resp = await fetch("/api/voice", {
        method: "POST",
        body: formData,
      });
      const data = await resp.json().catch(() => null);
      if (!resp.ok || !data?.voiceId) {
        setError(
          typeof data?.error === "string"
            ? data.error
            : "Could not save your voice. Please try again.",
        );
        return;
      }

      onSaved(data.voiceId, data.durationSec ?? durationSec);
      onClose();
    } catch {
      setError("Could not save your voice. Please try again.");
    } finally {
      setIsSaving(false);
    }
  }

  async function handleDeleteVoice() {
    if (!existingVoiceId || isDeleting) return;
    const confirmed = window.confirm(
      "Delete your saved voice? This removes your recording and all cached narration made with it.",
    );
    if (!confirmed) return;

    setIsDeleting(true);
    setError(null);
    try {
      const resp = await fetch(
        `/api/voice?voiceId=${encodeURIComponent(existingVoiceId)}`,
        { method: "DELETE" },
      );
      if (!resp.ok) {
        setError("Could not delete your voice. Please try again.");
        return;
      }
      resetRecordingState();
      onDeleted();
      onClose();
    } catch {
      setError("Could not delete your voice. Please try again.");
    } finally {
      setIsDeleting(false);
    }
  }

  function handleSafeClose() {
    if (isRecording) handleStopRecording();
    previewAudioRef.current?.pause();
    setIsPreviewPlaying(false);
    onClose();
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="voice-recorder-title"
      className="fixed inset-0 z-50 flex items-center justify-center bg-[#090405]/70 p-4 backdrop-blur-md"
    >
      <div className="surface-card animate-fade-up relative w-full max-w-lg overflow-hidden text-[var(--color-ink)]">
        <audio
          ref={previewAudioRef}
          src={previewUrl ?? undefined}
          onEnded={() => setIsPreviewPlaying(false)}
          className="hidden"
        />

        {/* Vivid studio header */}
        <div
          className="relative flex items-start justify-between gap-3 overflow-hidden px-6 pb-5 pt-6 text-white"
          style={{ background: "var(--gradient-hero)" }}
        >
          <div
            aria-hidden="true"
            className="pointer-events-none absolute -right-8 -top-10 h-32 w-32 rounded-full bg-white/20 blur-xl"
          />
          <div className="relative z-10 flex items-center gap-3.5">
            <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-white/22 backdrop-blur-sm">
              <svg
                viewBox="0 0 24 24"
                fill="none"
                className="h-6 w-6 text-white"
                stroke="currentColor"
                strokeWidth="2.2"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <rect x="9" y="3" width="6" height="11" rx="3" />
                <path d="M5 11a7 7 0 0 0 14 0M12 18v3M8 21h8" />
              </svg>
            </span>
            <div>
              <h2
                id="voice-recorder-title"
                className="text-xl font-bold tracking-tight"
              >
                Your voice
              </h2>
              <p className="mt-0.5 text-sm text-white/90">
                Quiet room, mic close to you, speak naturally.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={handleSafeClose}
            aria-label="Close"
            className="relative z-10 flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-white/20 text-lg font-bold text-white transition-colors hover:bg-white/30"
          >
            ×
          </button>
        </div>

        <div className="p-6">
          {/* Paragraph to read aloud */}
          <div className="rounded-[18px] border-l-4 border-[#B80D28] bg-[#FDF0F2] p-4">
            <p className="mb-1.5 text-xs font-bold uppercase tracking-wider text-[#B80D28]">
              Read aloud ({MIN_RECORD_SECONDS}–{MAX_RECORD_SECONDS} seconds)
            </p>
            <p className="text-base leading-relaxed text-[#140D10]">
              {VOICE_CLONE_PROMPT_TEXT}
            </p>
          </div>

          {/* Required consent checkbox */}
          <label className="mt-4 flex cursor-pointer items-start gap-3 text-sm leading-relaxed text-[#140D10]">
            <input
              type="checkbox"
              checked={consent}
              disabled={isRecording}
              onChange={(e) => setConsent(e.target.checked)}
              className="mt-1 h-5 w-5 rounded border-[#D8CCD0] accent-[#B80D28]"
            />
            <span>
              This is my own voice, and I agree to use it only for my own
              narration.
            </span>
          </label>

          {/* Live rainbow level meter & timer */}
          <div className="mt-5 rounded-[22px] border border-[var(--color-border)] bg-[var(--color-surface-tint)] p-5">
            <div className="flex items-center justify-between text-sm font-bold text-[var(--color-ink)]">
              <span className="inline-flex items-center gap-2">
                {isRecording && (
                  <span className="h-2.5 w-2.5 rounded-full bg-[#E11D48] animate-pulse" />
                )}
                <span>
                  {isRecording
                    ? "Recording..."
                    : isProcessing
                      ? "Checking recording..."
                      : wavBlob
                        ? `Recorded ${Math.round(durationSec)}s`
                        : "Ready to record"}
                </span>
              </span>
              <span className="rounded-full bg-[var(--color-surface)] px-3 py-0.5 font-mono text-xs font-bold tabular-nums text-[var(--color-primary)] shadow-sm">
                {formatTimer(wavBlob ? durationSec : elapsedSec)} / 0:
                {MAX_RECORD_SECONDS}
              </span>
            </div>
            <div className="mt-3 h-3.5 w-full overflow-hidden rounded-full bg-[var(--color-surface-soft)] p-0.5">
              <div
                className="meter-brand h-full rounded-full transition-[width] duration-75"
                style={{
                  width: `${isRecording ? Math.max(5, Math.round(level * 100)) : 0}%`,
                }}
              />
            </div>

            <div className="mt-5 flex flex-wrap items-center justify-center gap-3">
              {!wavBlob ? (
                <button
                  type="button"
                  disabled={!consent || isProcessing}
                  onClick={
                    isRecording
                      ? handleStopRecording
                      : () => void handleStartRecording()
                  }
                  className={`inline-flex min-h-[52px] min-w-[186px] touch-manipulation items-center justify-center gap-2.5 rounded-full px-7 py-3 text-base font-bold text-white transition-all disabled:cursor-not-allowed disabled:opacity-45 ${
                    isRecording
                      ? "animate-record-pulse bg-[#B80D28] hover:bg-[#9C0A21]"
                      : "btn-brand"
                  }`}
                >
                  <span
                    aria-hidden="true"
                    className={`h-3 w-3 ${
                      isRecording
                        ? "rounded-sm bg-white"
                        : "rounded-full bg-white"
                    }`}
                  />
                  <span>{isRecording ? "Stop" : "Record"}</span>
                </button>
              ) : (
                <>
                  <button
                    type="button"
                    onClick={handleTogglePreview}
                    className="btn-secondary inline-flex min-h-[44px] items-center gap-1.5 px-5 py-2 text-sm"
                  >
                    <span>{isPreviewPlaying ? "Pause" : "Play"}</span>
                  </button>
                  <button
                    type="button"
                    disabled={isSaving}
                    onClick={resetRecordingState}
                    className="btn-secondary inline-flex min-h-[44px] items-center px-5 py-2 text-sm"
                  >
                    Re-record
                  </button>
                  <button
                    type="button"
                    disabled={isSaving || !consent}
                    onClick={() => void handleSaveVoice()}
                    className="btn-brand inline-flex min-h-[44px] items-center px-6 py-2 text-sm disabled:opacity-60"
                  >
                    {isSaving ? "Saving..." : "Save my voice"}
                  </button>
                </>
              )}
            </div>
          </div>

          {error && (
            <p
              role="alert"
              className="mt-3 rounded-[16px] border border-[var(--color-danger)]/35 bg-[var(--color-danger)]/10 px-4 py-3 text-sm font-bold text-[var(--color-danger)]"
            >
              {error}
            </p>
          )}

          <div className="mt-4 flex flex-wrap items-center justify-between gap-2 text-xs text-[var(--color-muted)]">
            <span>Live recording only. Saved privately for your narration.</span>
            {existingVoiceId && (
              <button
                type="button"
                disabled={isDeleting}
                onClick={() => void handleDeleteVoice()}
                className="font-bold text-[var(--color-danger)] hover:opacity-80 disabled:opacity-50"
              >
                {isDeleting ? "Deleting..." : "Delete my voice"}
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
