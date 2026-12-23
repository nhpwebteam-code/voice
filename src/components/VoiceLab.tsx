"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import {
  NARRATION_STYLE_LIST,
  VOICE_OPTIONS,
} from "@/lib/narration-styles";
import type { ReliabilityRecord } from "@/lib/voice-reliability";
import {
  EMOTIONS,
  type Emotion,
  type NarrationStyleId,
  type SpeakResponse,
} from "@/types/narration";

type LabTab = "emotion" | "voices" | "ab";

interface TakeItem {
  tag: Emotion;
  take: number;
  audioUrl: string;
  vote?: "good" | "bad";
}

interface CompareResult {
  styleId: NarrationStyleId;
  label: string;
  audioUrl: string;
  voice: string;
  durationMs: number;
}

const DEFAULT_TEST_SENTENCE =
  "She stepped slowly toward the half-open door and paused in the quiet hallway.";
const DEFAULT_TEST_PARAGRAPH =
  "The evening breeze carried the scent of jasmine across the courtyard. Ammu glanced at Raju with a soft smile. \"Did you hear the lantern chime again?\" she asked gently.";

export function VoiceLab() {
  const [tab, setTab] = useState<LabTab>("emotion");
  const [sentence, setSentence] = useState(DEFAULT_TEST_SENTENCE);
  const [paragraph, setParagraph] = useState(DEFAULT_TEST_PARAGRAPH);
  const [selectedVoice, setSelectedVoice] = useState("troy");
  const [takes, setTakes] = useState<TakeItem[]>([]);
  const [isGenerating, setIsGenerating] = useState(false);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [records, setRecords] = useState<ReliabilityRecord[]>([]);
  const [hiddenTags, setHiddenTags] = useState<Emotion[]>([]);

  const [voiceResults, setVoiceResults] = useState<
    Array<{ key: string; label: string; audioUrl: string; durationMs: number }>
  >([]);

  const [styleA, setStyleA] = useState<NarrationStyleId>("bedtime");
  const [styleB, setStyleB] = useState<NarrationStyleId>("horror");
  const [abResults, setAbResults] = useState<{ a: CompareResult | null; b: CompareResult | null }>({
    a: null,
    b: null,
  });

  useEffect(() => {
    fetch("/api/lab/reliability")
      .then((r) => r.json())
      .then((d) => {
        if (Array.isArray(d.records)) setRecords(d.records);
        if (Array.isArray(d.hiddenTags)) setHiddenTags(d.hiddenTags);
      })
      .catch(() => {});
  }, []);

  async function synthesizeSingle(params: {
    text: string;
    emotion: Emotion;
    voice?: string;
    styleId?: NarrationStyleId;
    bypassCache?: boolean;
    takeSeed?: string;
  }): Promise<SpeakResponse> {
    const resp = await fetch("/api/speak", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        styleId: params.styleId,
        narratorVoice: params.voice,
        bypassCache: params.bypassCache ?? false,
        takeSeed: params.takeSeed,
        lines: [
          {
            id: 1,
            speaker: "Narrator",
            text: params.text,
            emotion: params.emotion,
            intensity: 0.85,
            pace: "normal",
            pause_after_ms: 200,
          },
        ],
      }),
    });
    const data = await resp.json();
    if (!resp.ok) {
      throw new Error(data?.error ?? "Synthesis failed.");
    }
    return data as SpeakResponse;
  }

  async function runEmotionTest() {
    if (!sentence.trim() || isGenerating) return;
    setIsGenerating(true);
    setTakes([]);
    const generated: TakeItem[] = [];

    try {
      for (const tag of EMOTIONS) {
        for (let take = 1; take <= 3; take++) {
          setStatusMsg(`Generating ${tag} — take ${take}/3...`);
          const res = await synthesizeSingle({
            text: sentence,
            emotion: tag,
            voice: selectedVoice,
            bypassCache: true,
            takeSeed: `${Date.now()}-${tag}-${take}`,
          });
          generated.push({ tag, take, audioUrl: res.audio_url });
          setTakes([...generated]);
        }
      }
      setStatusMsg("Done! Listen and vote Good or Bad on each take.");
    } catch (err) {
      console.error("[lab:emotion]", err);
      setStatusMsg("Stopped early — check console for details.");
    } finally {
      setIsGenerating(false);
    }
  }

  async function handleVote(item: TakeItem, vote: "good" | "bad") {
    try {
      const resp = await fetch("/api/lab/reliability", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ tag: item.tag, voice: selectedVoice, vote }),
      });
      const data = await resp.json();
      if (resp.ok) {
        setRecords(data.records ?? []);
        setHiddenTags(data.hiddenTags ?? []);
        setTakes((prev) =>
          prev.map((t) =>
            t.tag === item.tag && t.take === item.take ? { ...t, vote } : t,
          ),
        );
      }
    } catch (err) {
      console.error("[lab:vote]", err);
    }
  }

  async function runVoiceAndStyleTest() {
    if (!paragraph.trim() || isGenerating) return;
    setIsGenerating(true);
    setVoiceResults([]);
    const out: Array<{ key: string; label: string; audioUrl: string; durationMs: number }> = [];

    try {
      for (const voice of VOICE_OPTIONS) {
        setStatusMsg(`Generating voice: ${voice.label}...`);
        const res = await synthesizeSingle({
          text: paragraph,
          emotion: "neutral",
          voice: voice.id,
        });
        out.push({
          key: `voice-${voice.id}`,
          label: `Voice: ${voice.label} (${voice.gender})`,
          audioUrl: res.audio_url,
          durationMs: res.total_duration_ms,
        });
        setVoiceResults([...out]);
      }

      for (const style of NARRATION_STYLE_LIST) {
        setStatusMsg(`Generating style: ${style.label}...`);
        const res = await synthesizeSingle({
          text: paragraph,
          emotion: "tender",
          styleId: style.id,
          voice: style.narratorVoice,
        });
        out.push({
          key: `style-${style.id}`,
          label: `Style: ${style.icon} ${style.label} (${style.narratorVoice}, ${style.defaultSpeed}x)`,
          audioUrl: res.audio_url,
          durationMs: res.total_duration_ms,
        });
        setVoiceResults([...out]);
      }

      setStatusMsg("All voices and styles generated.");
    } catch (err) {
      console.error("[lab:voices]", err);
      setStatusMsg("Failed to generate samples — check console.");
    } finally {
      setIsGenerating(false);
    }
  }

  async function runAbCompare() {
    if (!sentence.trim() || isGenerating) return;
    setIsGenerating(true);
    setAbResults({ a: null, b: null });

    try {
      const presetA = NARRATION_STYLE_LIST.find((s) => s.id === styleA)!;
      const presetB = NARRATION_STYLE_LIST.find((s) => s.id === styleB)!;

      setStatusMsg(`Generating A (${presetA.label}) & B (${presetB.label})...`);
      const [resA, resB] = await Promise.all([
        synthesizeSingle({
          text: sentence,
          emotion: "suspense",
          styleId: presetA.id,
          voice: presetA.narratorVoice,
        }),
        synthesizeSingle({
          text: sentence,
          emotion: "suspense",
          styleId: presetB.id,
          voice: presetB.narratorVoice,
        }),
      ]);

      setAbResults({
        a: {
          styleId: presetA.id,
          label: `${presetA.icon} ${presetA.label}`,
          audioUrl: resA.audio_url,
          voice: presetA.narratorVoice,
          durationMs: resA.total_duration_ms,
        },
        b: {
          styleId: presetB.id,
          label: `${presetB.icon} ${presetB.label}`,
          audioUrl: resB.audio_url,
          voice: presetB.narratorVoice,
          durationMs: resB.total_duration_ms,
        },
      });
      setStatusMsg("Ready to compare.");
    } catch (err) {
      console.error("[lab:ab]", err);
      setStatusMsg("Failed to generate comparison — check console.");
    } finally {
      setIsGenerating(false);
    }
  }

  const reliabilityByTag = useMemo(() => {
    const totals = new Map<Emotion, { good: number; bad: number }>();
    for (const r of records) {
      const prev = totals.get(r.tag) ?? { good: 0, bad: 0 };
      prev.good += r.good;
      prev.bad += r.bad;
      totals.set(r.tag, prev);
    }
    return EMOTIONS.map((tag) => {
      const counts = totals.get(tag) ?? { good: 0, bad: 0 };
      const sum = counts.good + counts.bad;
      const pct = sum > 0 ? Math.round((counts.good / sum) * 100) : null;
      return { tag, ...counts, pct, hidden: hiddenTags.includes(tag) };
    });
  }, [records, hiddenTags]);

  return (
    <div className="min-h-dvh bg-[var(--color-bg)] px-4 py-8 text-[var(--color-ink)] sm:px-8">
      <div className="mx-auto max-w-5xl">
        <header className="mb-8 flex flex-wrap items-center justify-between gap-4 border-b border-[var(--color-border)] pb-5">
          <div>
            <p className="text-xs font-bold text-[var(--color-primary)]">Dev Mode</p>
            <h1 className="text-2xl font-semibold tracking-tight sm:text-3xl">
              Voice &amp; Emotion Lab
            </h1>
          </div>
          <div className="flex items-center gap-2 text-xs font-medium">
            <Link
              href="/"
              className="rounded-full border border-[var(--color-border-strong)] bg-[var(--color-surface)] px-4 py-2 hover:border-[var(--color-primary)]"
            >
              ← Create
            </Link>
            <Link
              href="/admin/feedback"
              className="rounded-full border border-[var(--color-border-strong)] bg-[var(--color-surface)] px-4 py-2 hover:border-[var(--color-primary)]"
            >
              Feedback Admin
            </Link>
          </div>
        </header>

        {/* Tabs */}
        <div className="mb-6 inline-flex flex-wrap gap-1 rounded-full border border-[var(--color-border)] bg-[var(--color-surface)] p-1.5 text-xs font-bold shadow-sm">
          {[
            { id: "emotion", label: "Emotion test (3 takes)" },
            { id: "voices", label: "Voices & story types" },
            { id: "ab", label: "A/B style compare" },
          ].map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => setTab(item.id as LabTab)}
              className={`rounded-full px-4 py-2 transition-colors ${
                tab === item.id ? "bg-[var(--color-primary)] text-white" : "text-[var(--color-muted)] hover:text-[var(--color-ink)]"
              }`}
            >
              {item.label}
            </button>
          ))}
        </div>

        {statusMsg && (
          <p className="mb-4 text-xs font-medium text-[#5A42B5]">{statusMsg}</p>
        )}

        {tab === "emotion" && (
          <div className="grid gap-6 lg:grid-cols-12">
            <div className="flex flex-col gap-4 lg:col-span-8">
              <div className="rounded-2xl border border-[var(--color-border)] bg-[var(--color-surface)] p-5 shadow-sm">
                <label className="text-xs font-semibold text-[#1E1D24]">
                  Test sentence
                </label>
                <input
                  type="text"
                  value={sentence}
                  onChange={(e) => setSentence(e.target.value)}
                  className="mt-2 w-full rounded-xl border border-[#DFDAEC] bg-[#FAF9FD] px-3.5 py-2.5 text-sm"
                />
                <div className="mt-4 flex flex-wrap items-center gap-3">
                  <select
                    value={selectedVoice}
                    onChange={(e) => setSelectedVoice(e.target.value)}
                    className="rounded-full border border-[#D8D3E8] bg-white px-3.5 py-2 text-xs font-medium"
                  >
                    {VOICE_OPTIONS.map((v) => (
                      <option key={v.id} value={v.id}>
                        {v.label} ({v.gender})
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    disabled={isGenerating}
                    onClick={() => void runEmotionTest()}
                    className="rounded-full btn-brand px-5 py-2 text-xs disabled:opacity-60"
                  >
                    {isGenerating ? "Generating..." : "Run all tags × 3 takes"}
                  </button>
                </div>
              </div>

              {takes.length > 0 && (
                <div className="flex flex-col gap-3">
                  {takes.map((item) => (
                    <div
                      key={`${item.tag}-${item.take}`}
                      className="flex flex-col gap-2 rounded-2xl border border-[var(--color-border)] bg-[var(--color-surface)] p-4 sm:flex-row sm:items-center sm:justify-between"
                    >
                      <div className="min-w-0 flex-1">
                        <p className="text-xs font-semibold capitalize text-[#1E1D24]">
                          {item.tag} · Take {item.take}
                        </p>
                        <audio controls src={item.audioUrl} className="mt-2 h-9 w-full" />
                      </div>
                      <div className="flex shrink-0 items-center gap-2">
                        <button
                          type="button"
                          onClick={() => void handleVote(item, "good")}
                          className={`rounded-full px-3 py-1.5 text-xs font-medium ${
                            item.vote === "good"
                              ? "bg-emerald-600 text-white"
                              : "border border-emerald-200 bg-emerald-50 text-emerald-700"
                          }`}
                        >
                          Good
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleVote(item, "bad")}
                          className={`rounded-full px-3 py-1.5 text-xs font-medium ${
                            item.vote === "bad"
                              ? "bg-red-600 text-white"
                              : "border border-red-200 bg-red-50 text-red-700"
                          }`}
                        >
                          Bad
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <aside className="rounded-2xl border border-[var(--color-border)] bg-[var(--color-surface)] p-5 shadow-sm lg:col-span-4">
              <h2 className="text-sm font-semibold">Tag Reliability</h2>
              <p className="mt-1 text-[11px] text-[#6B6779]">
                Tags below 60% good are automatically hidden from narration.
              </p>
              <table className="mt-4 w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-[#EFEAF6] text-[#7A748A]">
                    <th className="py-1.5">Tag</th>
                    <th className="py-1.5">Good/Bad</th>
                    <th className="py-1.5 text-right">Score</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#F4F0FA]">
                  {reliabilityByTag.map((row) => (
                    <tr key={row.tag}>
                      <td className="py-2 font-medium capitalize">
                        {row.tag}
                        {row.hidden && (
                          <span className="ml-1.5 rounded bg-red-100 px-1.5 py-0.5 text-[10px] text-red-700">
                            hidden
                          </span>
                        )}
                      </td>
                      <td className="py-2 font-mono text-[11px] text-[#6B6779]">
                        {row.good} / {row.bad}
                      </td>
                      <td className="py-2 text-right font-mono text-[11px]">
                        {row.pct === null ? "—" : `${row.pct}%`}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </aside>
          </div>
        )}

        {tab === "voices" && (
          <div className="flex flex-col gap-5">
            <div className="rounded-2xl border border-[var(--color-border)] bg-[var(--color-surface)] p-5 shadow-sm">
              <label className="text-xs font-semibold text-[#1E1D24]">
                Test paragraph
              </label>
              <textarea
                rows={3}
                value={paragraph}
                onChange={(e) => setParagraph(e.target.value)}
                className="mt-2 w-full rounded-xl border border-[#DFDAEC] bg-[#FAF9FD] px-3.5 py-2.5 text-sm"
              />
              <button
                type="button"
                disabled={isGenerating}
                onClick={() => void runVoiceAndStyleTest()}
                className="mt-3 rounded-full btn-brand px-5 py-2 text-xs disabled:opacity-60"
              >
                {isGenerating
                  ? "Generating..."
                  : "Test every voice & story type"}
              </button>
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              {voiceResults.map((res) => (
                <div
                  key={res.key}
                  className="rounded-2xl border border-[var(--color-border)] bg-[var(--color-surface)] p-4 shadow-sm"
                >
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-semibold">{res.label}</span>
                    <span className="font-mono text-[11px] text-[#7A748A]">
                      {(res.durationMs / 1000).toFixed(1)}s
                    </span>
                  </div>
                  <audio controls src={res.audioUrl} className="mt-2 h-9 w-full" />
                </div>
              ))}
            </div>
          </div>
        )}

        {tab === "ab" && (
          <div className="flex flex-col gap-5">
            <div className="rounded-2xl border border-[var(--color-border)] bg-[var(--color-surface)] p-5 shadow-sm">
              <label className="text-xs font-semibold text-[#1E1D24]">
                Test line
              </label>
              <input
                type="text"
                value={sentence}
                onChange={(e) => setSentence(e.target.value)}
                className="mt-2 w-full rounded-xl border border-[#DFDAEC] bg-[#FAF9FD] px-3.5 py-2.5 text-sm"
              />
              <div className="mt-4 flex flex-wrap items-center gap-3">
                <select
                  value={styleA}
                  onChange={(e) => setStyleA(e.target.value as NarrationStyleId)}
                  className="rounded-full border border-[#D8D3E8] bg-white px-3.5 py-2 text-xs font-medium"
                >
                  {NARRATION_STYLE_LIST.map((s) => (
                    <option key={s.id} value={s.id}>
                      A: {s.icon} {s.label}
                    </option>
                  ))}
                </select>
                <span className="text-xs text-[#7A748A]">vs</span>
                <select
                  value={styleB}
                  onChange={(e) => setStyleB(e.target.value as NarrationStyleId)}
                  className="rounded-full border border-[#D8D3E8] bg-white px-3.5 py-2 text-xs font-medium"
                >
                  {NARRATION_STYLE_LIST.map((s) => (
                    <option key={s.id} value={s.id}>
                      B: {s.icon} {s.label}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  disabled={isGenerating}
                  onClick={() => void runAbCompare()}
                  className="rounded-full btn-brand px-5 py-2 text-xs disabled:opacity-60"
                >
                  {isGenerating ? "Generating..." : "Compare A / B"}
                </button>
              </div>
            </div>

            {(abResults.a || abResults.b) && (
              <div className="grid gap-4 sm:grid-cols-2">
                {[abResults.a, abResults.b].map(
                  (item, idx) =>
                    item && (
                      <div
                        key={`${idx}-${item.styleId}`}
                        className="rounded-2xl border border-[var(--color-border)] bg-[var(--color-surface)] p-5 shadow-sm"
                      >
                        <p className="text-sm font-semibold">
                          {idx === 0 ? "A" : "B"}: {item.label}
                        </p>
                        <p className="mt-1 font-mono text-[11px] text-[#7A748A]">
                          voice: {item.voice} · {(item.durationMs / 1000).toFixed(1)}s
                        </p>
                        <audio controls src={item.audioUrl} className="mt-3 h-9 w-full" />
                      </div>
                    ),
                )}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
