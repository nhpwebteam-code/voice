"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";
import { NARRATION_STYLE_LIST, getNarrationStyle } from "@/lib/narration-styles";
import {
  EMOTION_PERFORMANCE_SPECS,
  VOICE_PROFILES,
  computeSentencePerformance,
  getVoiceProfile,
  type VoiceDspOverrides,
} from "@/lib/voice-profiles";
import {
  EMOTIONS,
  type CharacterFingerprint,
  type Emotion,
  type LinePerformanceMeta,
  type MasteringPreset,
  type NarrationLine,
  type NarrationStyleSelection,
  type SpeakResponse,
  type SpokenLine,
} from "@/types/narration";

const INTENSITY_LEVELS = [0.3, 0.65, 1.0] as const;
const ALL_PRESETS = [...EMOTIONS, "confident"] as const;
const MASTERING_OPTIONS: readonly MasteringPreset[] = [
  "audiobook",
  "cinema",
  "intimate",
  "broadcast",
];
type StudioPreset = Emotion | "confident";
const SAVED_PRESETS_KEY = "narria_voice_director_presets_v1";

interface SavedDirectorPreset {
  name: string;
  voice: string;
  preset: StudioPreset;
  pitchSemitones: number;
  rate: number;
  intensity: number;
  breathiness: number | null;
  warmthDb: number;
  bassDb: number;
  trebleDb: number;
  reverbMix: number | null;
  stereoPan: number;
  formantShiftPct: number;
  vocalTension: number;
  resonanceGainDb: number;
  masterPreset: MasteringPreset;
}

const QUICK_SCENES: ReadonlyArray<{
  label: string;
  voice: string;
  preset: StudioPreset;
  intensity: number;
  styleId: NarrationStyleSelection;
  text: string;
}> = [
  {
    label: "Horror",
    voice: "am_onyx",
    preset: "suspense",
    intensity: 0.9,
    styleId: "horror",
    text: "The footsteps stopped right behind the wooden door. Nobody breathed.",
  },
  {
    label: "Bedtime",
    voice: "af_heart",
    preset: "tender",
    intensity: 0.75,
    styleId: "bedtime",
    text: "Little stars drifted gently over the quiet meadow, keeping every dream safe.",
  },
  {
    label: "Drama",
    voice: "bf_emma",
    preset: "sad",
    intensity: 0.85,
    styleId: "romance",
    text: "She smiled through tears and whispered, I thought I had lost you forever.",
  },
  {
    label: "Sarcasm",
    voice: "bm_daniel",
    preset: "angry",
    intensity: 0.75,
    styleId: "comedy",
    text: "Oh, brilliant idea! Walking straight into the haunted basement without a flashlight!",
  },
  {
    label: "Romance",
    voice: "af_bella",
    preset: "tender",
    intensity: 0.8,
    styleId: "romance",
    text: "Please don't leave me... stay with me until the morning light finds us.",
  },
  {
    label: "Action",
    voice: "am_michael",
    preset: "excited",
    intensity: 0.95,
    styleId: "adventure",
    text: "RUN! The steel bridge is snapping in half beneath our feet!",
  },
  {
    label: "Confident",
    voice: "bm_george",
    preset: "confident",
    intensity: 0.8,
    styleId: "motivational",
    text: "Every impossible step becomes clear the moment you refuse to turn back.",
  },
];

const TIMELINE_DEMO_LINES: NarrationLine[] = [
  {
    id: 1,
    speaker: "Narrator",
    text: "Rain lashed against the dark window as midnight settled over the hallway.",
    emotion: "suspense",
    intensity: 0.82,
    pace: "slow",
    pause_after_ms: 800,
  },
  {
    id: 2,
    speaker: "Raju",
    text: "I'm not scared... I can handle it.",
    emotion: "neutral",
    intensity: 0.65,
    pace: "normal",
    pause_after_ms: 450,
  },
  {
    id: 3,
    speaker: "Ammu",
    text: "Wait—did you hear that?",
    emotion: "whisper",
    intensity: 0.85,
    pace: "slow",
    pause_after_ms: 300,
  },
  {
    id: 4,
    speaker: "Raju",
    text: "Oh, wonderful! You definitely heard a ghost this time.",
    emotion: "angry",
    intensity: 0.7,
    pace: "normal",
    pause_after_ms: 500,
  },
  {
    id: 5,
    speaker: "Ammu",
    text: "Finally... it's over. The wind just knocked over the lantern.",
    emotion: "tender",
    intensity: 0.75,
    pace: "slow",
    pause_after_ms: 650,
  },
];

interface ComparisonTake {
  url: string;
  ms: number;
  cached: boolean;
  perf: LinePerformanceMeta | null;
  stereo: boolean;
  masterPreset?: string;
}

function fmtSigned(v: number, unit = ""): string {
  const s = v > 0 ? `+${v.toFixed(2)}` : v.toFixed(2);
  return `${s}${unit}`;
}

function loadSavedPresets(): SavedDirectorPreset[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(SAVED_PRESETS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as SavedDirectorPreset[]) : [];
  } catch {
    return [];
  }
}

async function fetchAuditionAudio(opts: {
  lines: NarrationLine[];
  voice: string;
  styleId: NarrationStyleSelection;
  voiceControls: VoiceDspOverrides;
  characters?: Array<{ name: string; gender: "male" | "female" }>;
}): Promise<{ data?: SpeakResponse; ms?: number; error?: string }> {
  const t0 = performance.now();
  const resp = await fetch("/api/speak", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      quality: "fast",
      styleId: opts.styleId ?? "documentary",
      ...(opts.characters ? { characters: opts.characters } : {}),
      voiceOverrides: { narrator: opts.voice },
      narratorVoice: opts.voice,
      omitTrailingSilence: opts.lines.length === 1,
      voiceControls: opts.voiceControls,
      lines: opts.lines,
    }),
  });
  const data = (await resp.json().catch(() => null)) as
    | (SpeakResponse & { debugError?: string; error?: string })
    | null;
  if (!resp.ok || !data?.audio_url) {
    return { error: data?.debugError ?? data?.error ?? `HTTP ${resp.status}` };
  }
  return { data, ms: Math.round(performance.now() - t0) };
}

export function EmotionTestView() {
  const searchParams = useSearchParams();
  const isDev = searchParams.get("dev") === "1";

  const [sentence, setSentence] = useState(
    "She opened the old wooden door, heard a sudden sound, and held her breath.",
  );
  const [voice, setVoice] = useState<string>("bm_george");
  const [styleId, setStyleId] = useState<NarrationStyleSelection>(null);
  const [preset, setPreset] = useState<StudioPreset>("suspense");

  const [pitchSemitones, setPitchSemitones] = useState(0);
  const [rate, setRate] = useState(1.0);
  const [intensity, setIntensity] = useState(0.75);
  const [breathiness, setBreathiness] = useState<number | null>(null);
  const [warmthDb, setWarmthDb] = useState(0);
  const [bassDb, setBassDb] = useState(0);
  const [trebleDb, setTrebleDb] = useState(0);
  const [reverbMix, setReverbMix] = useState<number | null>(null);
  const [stereoPan, setStereoPan] = useState(0);
  const [formantShiftPct, setFormantShiftPct] = useState(0);
  const [vocalTension, setVocalTension] = useState<number | null>(null);
  const [resonanceGainDb, setResonanceGainDb] = useState(0);
  const [masterPreset, setMasterPreset] = useState<MasteringPreset>("audiobook");

  const [presetName, setPresetName] = useState("");
  const [savedPresets, setSavedPresets] = useState<SavedDirectorPreset[]>(loadSavedPresets);

  const [playingKey, setPlayingKey] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [beforeTake, setBeforeTake] = useState<ComparisonTake | null>(null);
  const [afterTake, setAfterTake] = useState<ComparisonTake | null>(null);
  const [timelineResult, setTimelineResult] = useState<{
    audioUrl: string;
    lines: SpokenLine[];
    fingerprints: Record<string, CharacterFingerprint>;
    totalMs: number;
    masterPreset: string;
  } | null>(null);

  const gridAudioRef = useRef<HTMLAudioElement>(null);

  const style = useMemo(() => getNarrationStyle(styleId), [styleId]);
  const voiceProfile = useMemo(() => getVoiceProfile(voice), [voice]);
  const voiceList = useMemo(() => Object.values(VOICE_PROFILES), []);

  const currentOverrides = useMemo<VoiceDspOverrides>(
    () => ({
      preset,
      pitchSemitones,
      rate,
      ...(breathiness !== null ? { breathiness } : {}),
      warmthDb,
      bassDb,
      trebleDb,
      ...(reverbMix !== null ? { reverbMix } : {}),
      stereoPan,
      formantShiftPct,
      ...(vocalTension !== null ? { vocalTension } : {}),
      resonanceGainDb,
      masterPreset,
    }),
    [
      preset,
      pitchSemitones,
      rate,
      breathiness,
      warmthDb,
      bassDb,
      trebleDb,
      reverbMix,
      stereoPan,
      formantShiftPct,
      vocalTension,
      resonanceGainDb,
      masterPreset,
    ],
  );

  const livePreviewPerf = useMemo(
    () =>
      computeSentencePerformance({
        voiceId: voice,
        speaker: "Narrator",
        text: sentence,
        emotion: preset === "confident" ? "neutral" : preset,
        intensity,
        pace: "normal",
        baseSpeed: style?.defaultSpeed ?? 1.0,
        overrides: currentOverrides,
      }),
    [voice, sentence, preset, intensity, style, currentOverrides],
  );

  if (!isDev) {
    return (
      <div className="flex min-h-dvh flex-col items-center justify-center bg-[var(--color-bg)] px-6 text-center text-[var(--color-ink)]">
        <p className="text-sm text-[var(--color-muted)]">
          This studio page is available only with{" "}
          <code className="rounded bg-[var(--color-surface-soft)] px-1.5 py-0.5 font-mono text-xs">
            ?dev=1
          </code>
          .
        </p>
        <Link href="/" className="btn-brand mt-4 px-5 py-2 text-xs">
          Back to Create
        </Link>
      </div>
    );
  }

  function resetControls() {
    setPitchSemitones(0);
    setRate(1.0);
    setIntensity(0.75);
    setBreathiness(null);
    setWarmthDb(0);
    setBassDb(0);
    setTrebleDb(0);
    setReverbMix(null);
    setStereoPan(0);
    setFormantShiftPct(0);
    setVocalTension(null);
    setResonanceGainDb(0);
    setMasterPreset("audiobook");
  }

  function handleSavePreset() {
    const clean = presetName.trim();
    if (!clean) return;
    const entry: SavedDirectorPreset = {
      name: clean,
      voice,
      preset,
      pitchSemitones,
      rate,
      intensity,
      breathiness,
      warmthDb,
      bassDb,
      trebleDb,
      reverbMix,
      stereoPan,
      formantShiftPct,
      vocalTension: vocalTension ?? livePreviewPerf.vocalTension,
      resonanceGainDb,
      masterPreset,
    };
    const next = [...savedPresets.filter((p) => p.name !== clean), entry];
    setSavedPresets(next);
    setPresetName("");
    try {
      window.localStorage.setItem(SAVED_PRESETS_KEY, JSON.stringify(next));
    } catch {
      // ignore storage quota errors
    }
  }

  function handleLoadPreset(p: SavedDirectorPreset) {
    setVoice(p.voice);
    setPreset(p.preset);
    setPitchSemitones(p.pitchSemitones);
    setRate(p.rate);
    setIntensity(p.intensity);
    setBreathiness(p.breathiness);
    setWarmthDb(p.warmthDb);
    setBassDb(p.bassDb);
    setTrebleDb(p.trebleDb);
    setReverbMix(p.reverbMix);
    setStereoPan(p.stereoPan);
    setFormantShiftPct(p.formantShiftPct);
    setVocalTension(p.vocalTension);
    setResonanceGainDb(p.resonanceGainDb);
    setMasterPreset(p.masterPreset);
  }

  async function handleCompare(kind: "before" | "after") {
    setPlayingKey(`compare-${kind}`);
    setErrorMsg(null);
    try {
      const apiEmotion: Emotion = preset === "confident" ? "neutral" : preset;
      const controls: VoiceDspOverrides =
        kind === "before" ? { rawBypass: true, rate } : currentOverrides;
      const res = await fetchAuditionAudio({
        voice,
        styleId,
        voiceControls: controls,
        lines: [
          {
            id: 1,
            speaker: "Narrator",
            text: sentence.trim() || "Hello, this is a test.",
            emotion: apiEmotion,
            intensity,
            pace: "normal",
            pause_after_ms: 400,
          },
        ],
      });
      if (res.error || !res.data) {
        setErrorMsg(res.error ?? "Failed to generate audio.");
        return;
      }
      const take: ComparisonTake = {
        url: res.data.audio_url,
        ms: res.ms ?? 0,
        cached: Boolean(res.data.lines[0]?.cached),
        perf: res.data.lines[0]?.performance ?? null,
        stereo: Boolean(res.data.stereo),
        masterPreset: res.data.mastering_report?.preset,
      };
      if (kind === "before") setBeforeTake(take);
      else setAfterTake(take);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setPlayingKey(null);
    }
  }

  async function handleRunTimeline() {
    setPlayingKey("timeline");
    setErrorMsg(null);
    try {
      const res = await fetchAuditionAudio({
        voice,
        styleId: "horror",
        voiceControls: { masterPreset },
        characters: [
          { name: "Raju", gender: "male" },
          { name: "Ammu", gender: "female" },
        ],
        lines: TIMELINE_DEMO_LINES,
      });
      if (res.error || !res.data) {
        setErrorMsg(res.error ?? "Timeline generation failed.");
        return;
      }
      setTimelineResult({
        audioUrl: res.data.audio_url,
        lines: res.data.lines,
        fingerprints: res.data.character_fingerprints ?? {},
        totalMs: res.data.total_duration_ms,
        masterPreset: res.data.mastering_report?.preset ?? masterPreset,
      });
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setPlayingKey(null);
    }
  }

  async function handleAuditionSingleLine(line: NarrationLine) {
    setPlayingKey(`tl-${line.id}`);
    setErrorMsg(null);
    try {
      const res = await fetchAuditionAudio({
        voice: line.speaker.toLowerCase() === "narrator" ? voice : "am_michael",
        styleId,
        voiceControls: { masterPreset },
        lines: [line],
      });
      if (res.error || !res.data) {
        setErrorMsg(res.error ?? "Line audition failed.");
        return;
      }
      if (gridAudioRef.current) {
        gridAudioRef.current.src = res.data.audio_url;
        await gridAudioRef.current.play().catch(() => {});
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setPlayingKey(null);
    }
  }

  async function handlePlayCombo(comboPreset: StudioPreset, comboIntensity: number) {
    setPlayingKey(`${comboPreset}-${comboIntensity}`);
    setErrorMsg(null);
    try {
      const res = await fetchAuditionAudio({
        voice,
        styleId,
        voiceControls: {
          ...currentOverrides,
          preset: comboPreset,
        },
        lines: [
          {
            id: 1,
            speaker: "Narrator",
            text: sentence.trim() || "Hello, this is a test.",
            emotion: comboPreset === "confident" ? "neutral" : comboPreset,
            intensity: comboIntensity,
            pace: "normal",
            pause_after_ms: 400,
          },
        ],
      });
      if (res.error || !res.data) {
        setErrorMsg(res.error ?? "Failed to generate audio.");
        return;
      }
      if (gridAudioRef.current) {
        gridAudioRef.current.src = res.data.audio_url;
        await gridAudioRef.current.play().catch(() => {});
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setPlayingKey(null);
    }
  }

  function applyQuickScene(scene: (typeof QUICK_SCENES)[number]) {
    setVoice(scene.voice);
    setPreset(scene.preset);
    setIntensity(scene.intensity);
    setStyleId(scene.styleId);
    setSentence(scene.text);
    setPitchSemitones(0);
    setRate(1.0);
    setBreathiness(null);
    setWarmthDb(0);
    setBassDb(0);
    setTrebleDb(0);
    setReverbMix(null);
    setStereoPan(0);
    setFormantShiftPct(0);
    setVocalTension(null);
    setResonanceGainDb(0);
  }

  return (
    <div className="min-h-dvh bg-[var(--color-bg)] px-4 py-8 text-[var(--color-ink)] sm:px-8">
      <audio ref={gridAudioRef} preload="none" className="hidden" />
      <div className="mx-auto max-w-6xl space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-2xl font-semibold tracking-tight">
              Cinematic Voice Director Studio
            </h1>
            <p className="mt-1 text-xs text-[var(--color-muted)]">
              Pitch contour, formant warp, vocal tension, resonance, breathiness, mastering, character locks, timeline &amp; real waveform.
            </p>
          </div>
          <Link
            href="/?dev=1"
            className="btn-secondary inline-flex min-h-[40px] items-center px-4 py-2 text-xs"
          >
            ← Back
          </Link>
        </div>

        {/* Quick Scenes */}
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-[11px] font-medium text-[var(--color-muted)]">
            Scenes:
          </span>
          {QUICK_SCENES.map((scene) => (
            <button
              key={scene.label}
              type="button"
              onClick={() => applyQuickScene(scene)}
              className="rounded-full border border-[var(--color-border)] bg-[var(--color-surface)] px-3 py-1.5 text-xs font-medium text-[var(--color-ink)] transition hover:border-[var(--color-primary)]"
            >
              {scene.label}
            </button>
          ))}
        </div>

        {/* Primary Director Controls */}
        <div className="space-y-5 rounded-2xl border border-[var(--color-border)] bg-[var(--color-surface)] p-5 shadow-sm">
          <div className="grid gap-4 sm:grid-cols-12">
            <div className="sm:col-span-12">
              <label htmlFor="studio-sentence" className="mb-1.5 block text-xs font-semibold">
                Audition line
              </label>
              <input
                id="studio-sentence"
                type="text"
                value={sentence}
                onChange={(e) => setSentence(e.target.value)}
                className="w-full rounded-xl border border-[var(--color-border)] bg-[var(--color-surface-soft)] px-3.5 py-2.5 text-sm text-[var(--color-ink)] focus:border-[var(--color-primary)] focus:outline-none"
              />
            </div>

            <div className="sm:col-span-3">
              <label className="mb-1.5 block text-xs font-semibold">Voice identity</label>
              <select
                value={voice}
                onChange={(e) => setVoice(e.target.value)}
                className="w-full rounded-xl border border-[var(--color-border)] bg-[var(--color-surface-soft)] px-3 py-2 text-xs"
              >
                {voiceList.map((v) => (
                  <option key={v.id} value={v.id}>
                    {v.label} · {v.f0Hz}Hz
                  </option>
                ))}
              </select>
            </div>

            <div className="sm:col-span-3">
              <label className="mb-1.5 block text-xs font-semibold">Emotion preset</label>
              <select
                value={preset}
                onChange={(e) => setPreset(e.target.value as StudioPreset)}
                className="w-full rounded-xl border border-[var(--color-border)] bg-[var(--color-surface-soft)] px-3 py-2 text-xs capitalize"
              >
                {ALL_PRESETS.map((p) => (
                  <option key={p} value={p}>
                    {p} ({EMOTION_PERFORMANCE_SPECS[p].pitchContour})
                  </option>
                ))}
              </select>
            </div>

            <div className="sm:col-span-3">
              <label className="mb-1.5 block text-xs font-semibold">Story style</label>
              <select
                value={styleId ?? ""}
                onChange={(e) =>
                  setStyleId((e.target.value || null) as NarrationStyleSelection)
                }
                className="w-full rounded-xl border border-[var(--color-border)] bg-[var(--color-surface-soft)] px-3 py-2 text-xs"
              >
                <option value="">Default (Neutral)</option>
                {NARRATION_STYLE_LIST.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.icon} {p.label}
                  </option>
                ))}
              </select>
            </div>

            <div className="sm:col-span-3">
              <label className="mb-1.5 block text-xs font-semibold">Mastering</label>
              <select
                value={masterPreset}
                onChange={(e) => setMasterPreset(e.target.value as MasteringPreset)}
                className="w-full rounded-xl border border-[var(--color-border)] bg-[var(--color-surface-soft)] px-3 py-2 text-xs capitalize"
              >
                {MASTERING_OPTIONS.map((m) => (
                  <option key={m} value={m}>
                    {m}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {/* Locked Voice Fingerprint Badge */}
          <div className="flex flex-wrap gap-2 rounded-xl border border-[var(--color-border)] bg-[var(--color-surface-soft)] px-3.5 py-2.5 font-mono text-[11px] text-[var(--color-muted)]">
            <span><strong className="text-[var(--color-ink)]">LOCKED ID:</strong> {voiceProfile.id}</span>
            <span>· <strong className="text-[var(--color-ink)]">F0:</strong> {voiceProfile.f0Hz}Hz</span>
            <span>· <strong className="text-[var(--color-ink)]">Register:</strong> {voiceProfile.register}</span>
            <span>· <strong className="text-[var(--color-ink)]">Resonance:</strong> {voiceProfile.resonanceHz}Hz</span>
            <span>· <strong className="text-[var(--color-ink)]">Timbre:</strong> {voiceProfile.timbre}</span>
            <span>· <strong className="text-[var(--color-ink)]">Weight:</strong> {voiceProfile.vocalWeight}</span>
            <span>· <strong className="text-[var(--color-ink)]">Accent:</strong> {voiceProfile.pronunciationStyle}</span>
          </div>

          {/* 12 Independent DSP Sliders */}
          <div className="grid gap-4 sm:grid-cols-4">
            <SliderControl label="Pitch shift" value={pitchSemitones} min={-6} max={6} step={0.1} display={fmtSigned(pitchSemitones, " st")} onChange={setPitchSemitones} />
            <SliderControl label="Formant warp" value={formantShiftPct} min={-12} max={12} step={0.5} display={fmtSigned(formantShiftPct, "%")} onChange={setFormantShiftPct} />
            <SliderControl label={`Vocal tension${vocalTension === null ? " (auto)" : ""}`} value={vocalTension ?? livePreviewPerf.vocalTension} min={0} max={1} step={0.05} display={(vocalTension ?? livePreviewPerf.vocalTension).toFixed(2)} onChange={setVocalTension} />
            <SliderControl label="Resonance" value={resonanceGainDb} min={-4} max={6} step={0.25} display={fmtSigned(resonanceGainDb, " dB")} onChange={setResonanceGainDb} />

            <SliderControl label="Speaking rate" value={rate} min={0.7} max={1.4} step={0.02} display={`${rate.toFixed(2)}x`} onChange={setRate} />
            <SliderControl label="Intensity" value={intensity} min={0} max={1} step={0.05} display={intensity.toFixed(2)} onChange={setIntensity} />
            <SliderControl label={`Breathiness${breathiness === null ? " (auto)" : ""}`} value={breathiness ?? livePreviewPerf.breathiness} min={0} max={1} step={0.02} display={(breathiness ?? livePreviewPerf.breathiness).toFixed(2)} onChange={setBreathiness} />
            <SliderControl label="Warmth" value={warmthDb} min={-6} max={6} step={0.25} display={fmtSigned(warmthDb, " dB")} onChange={setWarmthDb} />

            <SliderControl label="Bass" value={bassDb} min={-6} max={6} step={0.25} display={fmtSigned(bassDb, " dB")} onChange={setBassDb} />
            <SliderControl label="Treble" value={trebleDb} min={-6} max={6} step={0.25} display={fmtSigned(trebleDb, " dB")} onChange={setTrebleDb} />
            <SliderControl label={`Room reverb${reverbMix === null ? " (auto)" : ""}`} value={reverbMix ?? livePreviewPerf.reverbMix} min={0} max={0.4} step={0.02} display={`${Math.round((reverbMix ?? livePreviewPerf.reverbMix) * 100)}%`} onChange={setReverbMix} />
            <SliderControl label="Stereo pan" value={stereoPan} min={-0.6} max={0.6} step={0.05} display={Math.abs(stereoPan) < 0.03 ? "Center" : stereoPan < 0 ? `L ${Math.round(Math.abs(stereoPan) * 100)}%` : `R ${Math.round(stereoPan * 100)}%`} onChange={setStereoPan} />
          </div>

          {/* Save / Load Presets */}
          <div className="flex flex-wrap items-center gap-2 border-t border-[var(--color-border)] pt-3">
            <input
              type="text"
              placeholder="Preset name..."
              value={presetName}
              onChange={(e) => setPresetName(e.target.value)}
              className="rounded-lg border border-[var(--color-border)] bg-[var(--color-surface-soft)] px-3 py-1.5 text-xs"
            />
            <button type="button" onClick={handleSavePreset} className="btn-secondary px-3 py-1.5 text-xs">
              Save preset
            </button>
            {savedPresets.map((sp) => (
              <button
                key={sp.name}
                type="button"
                onClick={() => handleLoadPreset(sp)}
                className="rounded-full border border-[var(--color-border)] bg-[var(--color-surface-soft)] px-3 py-1 text-[11px] font-medium hover:border-[var(--color-primary)]"
              >
                {sp.name}
              </button>
            ))}
          </div>

          {/* Actions & Live Readout */}
          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[var(--color-border)] pt-4">
            <p className="font-mono text-[11px] text-[var(--color-muted)]">
              Contour: <strong className="text-[var(--color-ink)]">{livePreviewPerf.pitchContour}</strong>{" "}
              · Pitch: <strong className="text-[var(--color-ink)]">{fmtSigned(livePreviewPerf.pitchTargetSt, "st")}</strong>{" "}
              · Formant: <strong className="text-[var(--color-ink)]">{fmtSigned(livePreviewPerf.formantShiftPct, "%")}</strong>{" "}
              · Tension: <strong className="text-[var(--color-ink)]">{livePreviewPerf.vocalTension}</strong>{" "}
              · Master: <strong className="text-[var(--color-ink)]">{masterPreset}</strong>
            </p>
            <div className="flex flex-wrap gap-2">
              <button type="button" onClick={resetControls} className="btn-secondary px-4 py-2 text-xs">
                Reset
              </button>
              <button
                type="button"
                disabled={playingKey !== null}
                onClick={() => void handleCompare("before")}
                className="btn-secondary px-4 py-2 text-xs disabled:opacity-60"
              >
                {playingKey === "compare-before" ? "Generating…" : "Play Raw (Before)"}
              </button>
              <button
                type="button"
                disabled={playingKey !== null}
                onClick={() => void handleCompare("after")}
                className="btn-brand px-5 py-2 text-xs disabled:opacity-60"
              >
                {playingKey === "compare-after" ? "Generating…" : "Play Directed (After)"}
              </button>
            </div>
          </div>

          {(beforeTake || afterTake) && (
            <div className="grid gap-3 pt-1 sm:grid-cols-2">
              <ComparisonCard title="Before · Raw Kokoro" take={beforeTake} />
              <ComparisonCard title="After · Directed & Mastered" take={afterTake} accent />
            </div>
          )}
        </div>

        {/* Multi-Character Performance Timeline */}
        <div className="space-y-4 rounded-2xl border border-[var(--color-border)] bg-[var(--color-surface)] p-5 shadow-sm">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-sm font-semibold">Directed Performance Timeline</h2>
              <p className="text-xs text-[var(--color-muted)]">
                Auditions micro-emotions, sarcasm, interruption pauses, breaths, stereo cast separation &amp; locked fingerprints.
              </p>
            </div>
            <button
              type="button"
              disabled={playingKey !== null}
              onClick={() => void handleRunTimeline()}
              className="btn-brand px-4 py-2 text-xs disabled:opacity-60"
            >
              {playingKey === "timeline" ? "Directing scene…" : "Generate Full Scene"}
            </button>
          </div>

          {timelineResult && (
            <div className="space-y-3 rounded-xl border border-[var(--color-border)] bg-[var(--color-surface-soft)] p-3.5">
              <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono text-[var(--color-muted)]">
                <span>Master: <strong>{timelineResult.masterPreset}</strong> · Total: <strong>{(timelineResult.totalMs / 1000).toFixed(2)}s</strong></span>
                <span>Cast locks: {Object.values(timelineResult.fingerprints).map((f) => `${f.speaker}=${f.voiceId}(${f.baseF0Hz}Hz)`).join(" · ")}</span>
              </div>
              <audio key={timelineResult.audioUrl} src={timelineResult.audioUrl} controls className="h-8 w-full" />
              <WaveformCanvas audioUrl={timelineResult.audioUrl} />
              <div className="space-y-2">
                {timelineResult.lines.map((l) => (
                  <div
                    key={l.id}
                    className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[var(--color-border)] bg-[var(--color-surface)] px-3 py-2 text-xs"
                  >
                    <div className="min-w-0 flex-1 space-y-0.5">
                      <p className="font-medium">
                        {l.speaker} <span className="font-mono text-[10px] text-[var(--color-muted)]">({l.voice})</span>: “{l.text}”
                      </p>
                      <p className="font-mono text-[10px] text-[var(--color-muted)]">
                        emo={l.emotion}
                        {l.acting?.microEmotion.label && l.acting.microEmotion.label !== "pure"
                          ? ` [${l.acting.microEmotion.label}: ${l.acting.microEmotion.primary}+${l.acting.microEmotion.secondary}]`
                          : ""}
                        {l.acting?.dialogueAct.style && l.acting.dialogueAct.style !== "normal"
                          ? ` · act=${l.acting.dialogueAct.style}`
                          : ""}
                        {l.acting?.pausePlan ? ` · pause=${l.acting.pausePlan.ms}ms(${l.acting.pausePlan.kind})` : ""}
                        {l.breath_events?.length ? ` · breath=${l.breath_events.map((b) => b.type).join(",")}` : ""}
                        {l.performance ? ` · pan=${l.performance.stereoPan}` : ""}
                      </p>
                    </div>
                    <button
                      type="button"
                      disabled={playingKey !== null}
                      onClick={() => void handleAuditionSingleLine(l)}
                      className="btn-secondary px-3 py-1 text-[11px]"
                    >
                      {playingKey === `tl-${l.id}` ? "…" : "▶ Line"}
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>

        {errorMsg && (
          <p className="break-all rounded-xl border border-red-300/60 bg-red-500/10 px-4 py-3 font-mono text-xs text-red-700">
            {errorMsg}
          </p>
        )}

        {/* Emotion × 3 Intensity Matrix */}
        <div className="space-y-3">
          <h2 className="text-sm font-semibold">Emotion × Intensity Matrix</h2>
          {ALL_PRESETS.map((emotionPreset) => (
            <div
              key={emotionPreset}
              className="rounded-2xl border border-[var(--color-border)] bg-[var(--color-surface)] p-4 shadow-sm"
            >
              <div className="mb-3 flex items-center gap-2">
                <span className="rounded-full bg-[var(--color-surface-soft)] px-3 py-1 text-xs font-semibold capitalize">
                  {emotionPreset}
                </span>
                <span className="font-mono text-[11px] text-[var(--color-muted)]">
                  contour={EMOTION_PERFORMANCE_SPECS[emotionPreset].pitchContour}
                </span>
              </div>
              <div className="grid gap-2.5 sm:grid-cols-3">
                {INTENSITY_LEVELS.map((lvl) => {
                  const key = `${emotionPreset}-${lvl}`;
                  const preview = computeSentencePerformance({
                    voiceId: voice,
                    speaker: "Narrator",
                    text: sentence,
                    emotion: emotionPreset === "confident" ? "neutral" : emotionPreset,
                    intensity: lvl,
                    pace: "normal",
                    baseSpeed: style?.defaultSpeed ?? 1,
                    overrides: { ...currentOverrides, preset: emotionPreset },
                  });
                  const isBusy = playingKey === key;

                  return (
                    <div
                      key={key}
                      className="flex flex-col justify-between gap-2 rounded-xl border border-[var(--color-border)] bg-[var(--color-surface-soft)] p-3"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-mono text-[11px] font-semibold">
                          intensity {lvl}
                        </span>
                        <button
                          type="button"
                          disabled={playingKey !== null}
                          onClick={() => void handlePlayCombo(emotionPreset, lvl)}
                          className="btn-brand px-3.5 py-1.5 text-[11px] disabled:opacity-60"
                        >
                          {isBusy ? "…" : "▶ Play"}
                        </button>
                      </div>
                      <p className="font-mono text-[10px] leading-relaxed text-[var(--color-muted)]">
                        pitch={fmtSigned(preview.pitchTargetSt, "st")} · frm={fmtSigned(preview.formantShiftPct, "%")} · ten={preview.vocalTension} · spd={preview.rate}x
                      </p>
                    </div>
                  );
                })}
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

function WaveformCanvas({ audioUrl }: { audioUrl: string }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    let cancelled = false;
    async function draw() {
      const canvas = canvasRef.current;
      if (!canvas) return;
      try {
        const res = await fetch(audioUrl);
        const buf = await res.arrayBuffer();
        const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
        const ctx = new AudioCtx();
        const decoded = await ctx.decodeAudioData(buf);
        void ctx.close();
        if (cancelled || !canvasRef.current) return;

        const ch = decoded.getChannelData(0);
        const width = canvasRef.current.width;
        const height = canvasRef.current.height;
        const g = canvasRef.current.getContext("2d");
        if (!g) return;
        g.clearRect(0, 0, width, height);
        const bars = 120;
        const step = Math.max(1, Math.floor(ch.length / bars));
        const barW = width / bars;
        g.fillStyle = "#b80d28";
        for (let i = 0; i < bars; i++) {
          let peak = 0;
          const start = i * step;
          for (let j = 0; j < step && start + j < ch.length; j += 8) {
            const v = Math.abs(ch[start + j]);
            if (v > peak) peak = v;
          }
          const h = Math.max(2, peak * height * 0.92);
          g.fillRect(i * barW + 1, (height - h) / 2, Math.max(1, barW - 2), h);
        }
      } catch {
        // Silent waveform fallback if Web Audio decode is blocked.
      }
    }
    void draw();
    return () => {
      cancelled = true;
    };
  }, [audioUrl]);

  return (
    <canvas
      ref={canvasRef}
      width={720}
      height={52}
      className="h-[52px] w-full rounded-lg border border-[var(--color-border)] bg-[var(--color-surface)]"
    />
  );
}

function SliderControl(props: {
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  display: string;
  onChange: (value: number) => void;
}) {
  return (
    <label className="block space-y-1.5">
      <div className="flex items-center justify-between text-xs">
        <span className="font-medium text-[var(--color-ink)]">{props.label}</span>
        <span className="font-mono text-[11px] text-[var(--color-muted)]">{props.display}</span>
      </div>
      <input
        type="range"
        min={props.min}
        max={props.max}
        step={props.step}
        value={props.value}
        onChange={(e) => props.onChange(Number(e.target.value))}
        className="w-full accent-[var(--color-primary)]"
      />
    </label>
  );
}

function ComparisonCard(props: {
  title: string;
  take: ComparisonTake | null;
  accent?: boolean;
}) {
  const { title, take, accent } = props;
  return (
    <div
      className={`rounded-xl border p-3 space-y-2 ${
        accent
          ? "border-[var(--color-primary)] bg-[var(--color-surface-soft)]"
          : "border-[var(--color-border)] bg-[var(--color-surface-soft)]"
      }`}
    >
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs font-semibold">{title}</span>
        {take && (
          <span className="font-mono text-[10px] text-[var(--color-muted)]">
            {take.ms}ms {take.cached ? "(cached)" : "(fresh)"}
            {take.stereo ? " · stereo" : " · mono"}
            {take.masterPreset ? ` · ${take.masterPreset}` : ""}
          </span>
        )}
      </div>
      <audio
        key={take?.url ?? "empty"}
        src={take?.url ?? undefined}
        controls
        autoPlay={Boolean(take?.url)}
        preload="none"
        className="h-8 w-full"
      />
      {take?.url && <WaveformCanvas audioUrl={take.url} />}
      {take?.perf && (
        <p className="font-mono text-[10px] text-[var(--color-muted)]">
          contour={take.perf.pitchContour} · pitch={fmtSigned(take.perf.pitchTargetSt, "st")} · frm={fmtSigned(take.perf.formantShiftPct ?? 0, "%")} · ten={take.perf.vocalTension ?? 0} · rev={Math.round(take.perf.reverbMix * 100)}%
        </p>
      )}
    </div>
  );
}
