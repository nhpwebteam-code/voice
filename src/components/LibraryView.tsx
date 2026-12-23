"use client";

import type { User } from "@supabase/supabase-js";
import Link from "next/link";
import { useCallback, useState, type FormEvent } from "react";
import {
  BrandLogo,
  EmptyIllustration,
  MobileBottomNav,
  TopNavPills,
  getStoryCoverGradient,
} from "@/components/AppShellBits";
import { AuthControls } from "@/components/AuthControls";
import {
  deleteBookCompletely,
  loadLibraryBooks,
  renameBook,
  type LibraryBookSummary,
} from "@/lib/books-api";
import { clearReaderSession, loadReaderSession } from "@/lib/reader-session";

function formatDuration(ms: number): string {
  const secs = Math.max(0, Math.floor(ms / 1000));
  const mins = Math.floor(secs / 60);
  const rem = secs % 60;
  return `${mins}:${String(rem).padStart(2, "0")}`;
}

export function LibraryView() {
  const [user, setUser] = useState<User | null | undefined>(undefined);
  const [books, setBooks] = useState<LibraryBookSummary[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editTitle, setEditTitle] = useState("");
  const [busyId, setBusyId] = useState<string | null>(null);

  const refreshBooks = useCallback(async () => {
    setIsLoading(true);
    setError(null);
    try {
      const list = await loadLibraryBooks();
      setBooks(list);
    } catch (err) {
      console.error("[library] load error:", err);
      setError("Something went wrong while loading your library. Please try again.");
    } finally {
      setIsLoading(false);
    }
  }, []);

  const handleAuthChange = useCallback(
    (nextUser: User | null) => {
      setUser(nextUser);
      if (nextUser) {
        void refreshBooks();
      } else {
        setBooks([]);
      }
    },
    [refreshBooks],
  );

  async function handleRenameSubmit(
    event: FormEvent<HTMLFormElement>,
    bookId: string,
  ) {
    event.preventDefault();
    const trimmed = editTitle.trim();
    if (!trimmed) return;

    setBusyId(bookId);
    setError(null);
    try {
      await renameBook(bookId, trimmed);
      setBooks((prev) =>
        prev.map((b) => (b.id === bookId ? { ...b, title: trimmed } : b)),
      );
      setEditingId(null);
    } catch (err) {
      console.error("[library] rename error:", err);
      setError("Could not rename this story. Please try again.");
    } finally {
      setBusyId(null);
    }
  }

  async function handleDelete(book: LibraryBookSummary) {
    const ok = window.confirm(
      `Delete "${book.title}"? This removes the story text, lines, and audio permanently.`,
    );
    if (!ok) return;

    setBusyId(book.id);
    setError(null);
    try {
      await deleteBookCompletely(book.id);
      setBooks((prev) => prev.filter((b) => b.id !== book.id));
      const activeSession = loadReaderSession();
      if (activeSession?.bookId === book.id) {
        clearReaderSession();
      }
    } catch (err) {
      console.error("[library] delete error:", err);
      setError("Could not delete this story. Please try again.");
    } finally {
      setBusyId(null);
    }
  }

  return (
    <div className="app-backdrop relative min-h-dvh overflow-x-clip text-[var(--color-ink)]">
      {/* Full-width Obsidian Top Navigation */}
      <header className="obsidian-header relative z-20 w-full">
        <div className="mx-auto flex max-w-[1200px] items-center justify-between gap-3 px-4 py-3.5 sm:px-8">
          <BrandLogo dark />
          <TopNavPills active="library" />
          <div className="flex items-center gap-2.5">
            <AuthControls onAuthChange={handleAuthChange} />
          </div>
        </div>
      </header>

      <main className="relative z-10 mx-auto max-w-[1100px] px-4 pb-28 pt-10 sm:px-6 sm:pb-20 sm:pt-14">
        <div className="animate-fade-up mb-10 flex flex-wrap items-end justify-between gap-4">
          <div>
            <span
              className="inline-flex rounded-full px-3.5 py-1 text-xs font-bold text-white shadow-sm"
              style={{ background: "var(--gradient-brand-button)" }}
            >
              Your Stories
            </span>
            <h1 className="mt-2.5 text-[2.6rem] font-bold leading-[1.06] tracking-[-0.03em] text-[var(--color-ink)] sm:text-[3.4rem]">
              Library
            </h1>
          </div>
          {user && books.length > 0 && (
            <p className="rounded-full bg-[var(--color-surface-soft)] px-4 py-1.5 text-sm font-bold text-[var(--color-primary)]">
              {books.length} {books.length === 1 ? "story" : "stories"} saved
            </p>
          )}
        </div>

        {error && (
          <div
            role="alert"
            className="mb-6 rounded-[20px] border border-[var(--color-danger)]/30 bg-[var(--color-danger)]/10 px-5 py-3.5 text-sm font-bold text-[var(--color-danger)]"
          >
            {error}
          </div>
        )}

        {user === undefined || isLoading ? (
          <div
            aria-label="Loading stories"
            className="grid gap-6 sm:grid-cols-2 lg:grid-cols-3"
          >
            {[1, 2, 3, 4, 5, 6].map((idx) => (
              <div key={idx} className="surface-card overflow-hidden">
                <div className="h-32 animate-pulse bg-[var(--color-surface-soft)]" />
                <div className="flex flex-col gap-3 p-6">
                  <div className="h-5 w-3/4 animate-pulse rounded-full bg-[var(--color-surface-soft)]" />
                  <div className="h-4 w-1/2 animate-pulse rounded-full bg-[var(--color-surface-soft)]" />
                  <div className="mt-2 h-2 w-full animate-pulse rounded-full bg-[var(--color-surface-soft)]" />
                  <div className="mt-3 h-10 w-28 animate-pulse rounded-full bg-[var(--color-surface-soft)]" />
                </div>
              </div>
            ))}
          </div>
        ) : !user ? (
          <div className="surface-card animate-fade-up px-6 py-12 text-center sm:px-10 sm:py-16">
            <EmptyIllustration variant="library" />
            <h2 className="mt-4 text-2xl font-bold tracking-tight text-[var(--color-ink)]">
              Sign in to view your library
            </h2>
            <p className="mx-auto mt-2 max-w-md text-base leading-relaxed text-[var(--color-muted)]">
              You can listen to one story anytime as a guest. Log in to save
              your narrations and pick up right where you left off.
            </p>
            <div className="mt-7 flex flex-wrap items-center justify-center gap-3">
              <AuthControls onAuthChange={handleAuthChange} />
              <Link
                href="/"
                className="btn-brand inline-flex min-h-[44px] items-center px-6 py-2.5 text-sm"
              >
                Create a Story
              </Link>
            </div>
          </div>
        ) : books.length === 0 ? (
          <div className="surface-card animate-fade-up px-6 py-12 text-center sm:px-10 sm:py-16">
            <EmptyIllustration variant="library" />
            <h2 className="mt-4 text-2xl font-bold tracking-tight text-[var(--color-ink)]">
              No saved stories yet
            </h2>
            <p className="mx-auto mt-2 max-w-md text-base leading-relaxed text-[var(--color-muted)]">
              Create a narration and it will appear right here so you can
              continue listening anytime.
            </p>
            <Link
              href="/"
              className="btn-brand mt-7 inline-flex min-h-[48px] items-center gap-2 px-7 py-3 text-sm"
            >
              <span>Create Narration</span>
              <span aria-hidden="true">→</span>
            </Link>
          </div>
        ) : (
          <div className="grid gap-6 sm:grid-cols-2 lg:grid-cols-3">
            {books.map((book) => {
              const isEditing = editingId === book.id;
              const isBusy = busyId === book.id;
              const progressPct =
                book.total_duration_ms > 0
                  ? Math.min(
                      100,
                      Math.round(
                        (book.position_ms / book.total_duration_ms) * 100,
                      ),
                    )
                  : 0;
              const coverBg = getStoryCoverGradient(book.title);
              const coverInitial = (book.title.trim()[0] ?? "N").toUpperCase();

              return (
                <article
                  key={book.id}
                  className="surface-card group flex flex-col justify-between overflow-hidden transition-all duration-200 hover:-translate-y-1 hover:shadow-[var(--shadow-card-hover)]"
                >
                  <div>
                    {/* Colorful generated gradient cover */}
                    <div
                      aria-hidden="true"
                      className="relative flex h-32 items-end justify-between overflow-hidden p-5"
                      style={{ background: coverBg }}
                    >
                      <div className="pointer-events-none absolute -right-6 -top-8 h-28 w-28 rounded-full bg-white/20" />
                      <div className="pointer-events-none absolute -bottom-10 left-10 h-24 w-24 rounded-full bg-white/15" />
                      <span className="relative flex h-12 w-12 items-center justify-center rounded-2xl bg-white/25 text-2xl font-bold text-white backdrop-blur-sm">
                        {coverInitial}
                      </span>
                      <span className="relative rounded-full bg-black/25 px-3 py-1 text-xs font-bold text-white backdrop-blur-sm">
                        {book.line_count}{" "}
                        {book.line_count === 1 ? "line" : "lines"}
                      </span>
                    </div>

                    <div className="p-6 pb-4">
                      {isEditing ? (
                        <form
                          onSubmit={(e) => void handleRenameSubmit(e, book.id)}
                          className="flex flex-col gap-2.5"
                        >
                          <input
                            type="text"
                            value={editTitle}
                            onChange={(e) => setEditTitle(e.target.value)}
                            autoFocus
                            maxLength={120}
                            className="min-h-[44px] w-full rounded-2xl border border-[var(--color-border-strong)] bg-[var(--color-surface-tint)] px-3.5 py-2 text-base font-bold text-[var(--color-ink)] focus:border-[var(--color-primary)] focus:outline-none focus:ring-2 focus:ring-[var(--color-primary)]/20"
                          />
                          <div className="flex items-center gap-2">
                            <button
                              type="submit"
                              disabled={isBusy || !editTitle.trim()}
                              className="btn-brand min-h-[38px] px-4 py-1 text-xs disabled:opacity-60"
                            >
                              Save
                            </button>
                            <button
                              type="button"
                              onClick={() => setEditingId(null)}
                              className="min-h-[38px] rounded-full px-3 py-1 text-xs font-bold text-[var(--color-muted)] hover:bg-[var(--color-surface-soft)]"
                            >
                              Cancel
                            </button>
                          </div>
                        </form>
                      ) : (
                        <h2 className="line-clamp-2 text-xl font-bold leading-snug tracking-tight text-[var(--color-ink)]">
                          {book.title}
                        </h2>
                      )}

                      <p className="mt-1.5 text-sm text-[var(--color-muted)]">
                        {book.line_count}{" "}
                        {book.line_count === 1 ? "line" : "lines"}
                        {book.total_duration_ms > 0
                          ? ` · ${formatDuration(book.total_duration_ms)}`
                          : ""}
                      </p>

                      <div className="mt-4">
                        <div className="mb-1.5 flex justify-between text-xs font-bold text-[var(--color-muted)]">
                          <span>Progress</span>
                          <span>{progressPct}%</span>
                        </div>
                        <div className="h-2 w-full overflow-hidden rounded-full bg-[var(--color-surface-soft)]">
                          <div
                            className="progress-brand h-full rounded-full transition-all duration-300"
                            style={{ width: `${progressPct}%` }}
                          />
                        </div>
                      </div>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--color-border)] px-6 py-4">
                    <Link
                      href={`/reader?book=${encodeURIComponent(book.id)}`}
                      className="btn-brand inline-flex min-h-[44px] touch-manipulation items-center gap-1.5 px-5 py-2 text-sm"
                    >
                      <span>Continue</span>
                      <span aria-hidden="true">→</span>
                    </Link>

                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => {
                          setEditingId(book.id);
                          setEditTitle(book.title);
                        }}
                        className="min-h-[40px] rounded-full px-3 text-xs font-bold text-[var(--color-muted)] transition-colors hover:bg-[var(--color-surface-soft)] hover:text-[var(--color-ink)]"
                      >
                        Rename
                      </button>
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => void handleDelete(book)}
                        className="min-h-[40px] rounded-full px-3 text-xs font-bold text-[var(--color-danger)] transition-colors hover:bg-[var(--color-danger)]/10"
                      >
                        Delete my story
                      </button>
                    </div>
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </main>

      <MobileBottomNav active="library" />
    </div>
  );
}
