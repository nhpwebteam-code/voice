"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import {
  FEEDBACK_ISSUES,
  FEEDBACK_ISSUE_LABELS,
  type FeedbackEntry,
  type FeedbackIssue,
} from "@/types/narration";

export function FeedbackAdmin() {
  const [total, setTotal] = useState(0);
  const [grouped, setGrouped] = useState<Record<FeedbackIssue, FeedbackEntry[]>>({
    wrong_emotion: [],
    wrong_voice: [],
    mispronounced: [],
    too_fast_slow: [],
    other: [],
  });
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    fetch("/api/feedback")
      .then((r) => r.json())
      .then((d) => {
        if (typeof d.total === "number") setTotal(d.total);
        if (d.grouped) setGrouped(d.grouped);
      })
      .finally(() => setLoading(false));
  }, []);

  return (
    <div className="min-h-dvh bg-[var(--color-bg)] px-4 py-8 text-[var(--color-ink)] sm:px-8">
      <div className="mx-auto max-w-[1100px]">
        <header className="mb-8 flex flex-wrap items-center justify-between gap-4 border-b border-[var(--color-border)] pb-5">
          <div>
            <p className="text-xs font-bold text-[var(--color-primary)]">Dev Mode</p>
            <h1 className="text-2xl font-bold tracking-tight sm:text-3xl">
              Listener Feedback ({total})
            </h1>
          </div>
          <div className="flex items-center gap-2 text-xs font-bold">
            <Link
              href="/lab"
              className="btn-secondary min-h-[40px] inline-flex items-center px-4 py-2"
            >
              Voice Lab
            </Link>
            <Link
              href="/"
              className="btn-secondary min-h-[40px] inline-flex items-center px-4 py-2"
            >
              ← Create
            </Link>
          </div>
        </header>

        {loading ? (
          <p className="text-sm text-[var(--color-muted)]">Loading feedback...</p>
        ) : total === 0 ? (
          <div className="surface-card p-8 text-center text-sm text-[var(--color-muted)]">
            No listener feedback submitted yet. Use &ldquo;sounds wrong&rdquo; on
            any line inside Listen.
          </div>
        ) : (
          <div className="flex flex-col gap-6">
            {FEEDBACK_ISSUES.map((issue) => {
              const items = grouped[issue] ?? [];
              if (items.length === 0) return null;
              return (
                <section
                  key={issue}
                  className="surface-card p-5"
                >
                  <div className="mb-4 flex items-center justify-between">
                    <h2 className="text-sm font-bold">
                      {FEEDBACK_ISSUE_LABELS[issue]}
                    </h2>
                    <span className="rounded-full bg-[var(--color-surface-soft)] px-3 py-0.5 text-xs font-bold text-[var(--color-primary)]">
                      {items.length}
                    </span>
                  </div>
                  <ul className="divide-y divide-[var(--color-border)]">
                    {items.map((item) => (
                      <li key={item.id} className="py-3 text-xs">
                        <div className="flex flex-wrap items-center justify-between gap-2 text-[var(--color-muted)]">
                          <span>
                            Line #{item.line_id}
                            {item.speaker ? ` · ${item.speaker}` : ""}
                            {item.emotion ? ` · ${item.emotion}` : ""}
                          </span>
                          <span className="font-mono text-[11px]">
                            {new Date(item.created_at).toLocaleString()}
                          </span>
                        </div>
                        {item.line_text && (
                          <p className="mt-1 text-sm text-[var(--color-ink)]">
                            {item.line_text}
                          </p>
                        )}
                        {item.note && (
                          <p className="mt-1 font-bold text-[var(--color-primary)]">Note: {item.note}</p>
                        )}
                      </li>
                    ))}
                  </ul>
                </section>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
