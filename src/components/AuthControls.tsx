"use client";

import type { User } from "@supabase/supabase-js";
import Link from "next/link";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { getSupabaseBrowserClient } from "@/lib/supabase/client";

interface AuthControlsProps {
  variant?: "default" | "cream";
  onAuthChange?: (user: User | null) => void;
}

export function AuthControls({
  variant = "default",
  onAuthChange,
}: AuthControlsProps) {
  const [user, setUser] = useState<User | null>(null);
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [isMenuOpen, setIsMenuOpen] = useState(false);
  const [mode, setMode] = useState<"login" | "signup">("login");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [authError, setAuthError] = useState<string | null>(null);
  const [authMessage, setAuthMessage] = useState<string | null>(null);
  const [isBusy, setIsBusy] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const supabase = getSupabaseBrowserClient();
    if (!supabase) {
      let active = true;
      void Promise.resolve().then(() => {
        if (active) onAuthChange?.(null);
      });
      return () => {
        active = false;
      };
    }

    let active = true;
    supabase.auth.getUser().then(({ data }) => {
      if (!active) return;
      setUser(data.user ?? null);
      onAuthChange?.(data.user ?? null);
    });

    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((_event, session) => {
      const nextUser = session?.user ?? null;
      setUser(nextUser);
      onAuthChange?.(nextUser);
      if (nextUser) {
        setIsModalOpen(false);
      }
    });

    return () => {
      active = false;
      subscription.unsubscribe();
    };
  }, [onAuthChange]);

  useEffect(() => {
    if (!isMenuOpen) return;
    const onClickOutside = (event: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(event.target as Node)) {
        setIsMenuOpen(false);
      }
    };
    window.addEventListener("mousedown", onClickOutside);
    return () => window.removeEventListener("mousedown", onClickOutside);
  }, [isMenuOpen]);

  const isDark = variant === "cream";
  void isDark;

  async function handleEmailSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const supabase = getSupabaseBrowserClient();
    if (!supabase) {
      setAuthError("Account sign-in is not available right now.");
      return;
    }

    setIsBusy(true);
    setAuthError(null);
    setAuthMessage(null);

    try {
      if (mode === "signup") {
        const { error } = await supabase.auth.signUp({
          email,
          password,
          options: {
            emailRedirectTo: `${window.location.origin}/auth/callback`,
          },
        });
        if (error) {
          console.error("[auth:signup]", error);
          setAuthError("Could not create account. Check your email and password.");
          return;
        }
        setAuthMessage("Check your inbox to confirm your email, then sign in.");
      } else {
        const { error } = await supabase.auth.signInWithPassword({
          email,
          password,
        });
        if (error) {
          console.error("[auth:login]", error);
          setAuthError("Invalid email or password. Please try again.");
          return;
        }
        setIsModalOpen(false);
        setEmail("");
        setPassword("");
      }
    } finally {
      setIsBusy(false);
    }
  }

  async function handleGoogleLogin() {
    const supabase = getSupabaseBrowserClient();
    if (!supabase) {
      setAuthError("Account sign-in is not available right now.");
      return;
    }
    setAuthError(null);
    const { error } = await supabase.auth.signInWithOAuth({
      provider: "google",
      options: {
        redirectTo: `${window.location.origin}/auth/callback?next=${encodeURIComponent(window.location.pathname)}`,
      },
    });
    if (error) {
      console.error("[auth:google]", error);
      setAuthError("Could not start Google sign-in. Please try again.");
    }
  }

  async function handleLogout() {
    const supabase = getSupabaseBrowserClient();
    if (!supabase) return;
    setIsMenuOpen(false);
    await supabase.auth.signOut();
    setUser(null);
    onAuthChange?.(null);
  }

  const initial = user?.email?.[0]?.toUpperCase() ?? "U";

  return (
    <>
      {user ? (
        <div ref={menuRef} className="relative shrink-0">
          <button
            type="button"
            onClick={() => setIsMenuOpen((prev) => !prev)}
            aria-expanded={isMenuOpen}
            aria-label="Account menu"
            className="flex h-10 w-10 touch-manipulation items-center justify-center rounded-full border border-[#E11D38]/60 bg-[#B80D28] text-sm font-bold text-white shadow-md transition-transform hover:-translate-y-0.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E11D38]/60"
          >
            {initial}
          </button>

          {isMenuOpen && (
            <div className="surface-card absolute right-0 top-13 z-50 w-56 rounded-[20px] p-2 text-[var(--color-ink)]">
              <p className="truncate px-3 py-2 text-xs text-[var(--color-muted)]">
                {user.email}
              </p>
              <div className="my-1 h-px bg-[var(--color-border)]" />
              <Link
                href="/library"
                onClick={() => setIsMenuOpen(false)}
                className="flex min-h-[40px] w-full items-center rounded-xl px-3 text-left text-sm font-bold transition-colors hover:bg-[var(--color-surface-soft)] hover:text-[var(--color-primary)]"
              >
                Library
              </Link>
              <button
                type="button"
                onClick={handleLogout}
                className="flex min-h-[40px] w-full items-center rounded-xl px-3 text-left text-sm font-bold text-[var(--color-danger)] transition-colors hover:bg-[var(--color-surface-soft)]"
              >
                Log out
              </button>
            </div>
          )}
        </div>
      ) : (
        <button
          type="button"
          onClick={() => {
            setAuthError(null);
            setAuthMessage(null);
            setIsModalOpen(true);
          }}
          className={`inline-flex min-h-[42px] shrink-0 touch-manipulation items-center gap-2 rounded-full border px-5 py-1.5 text-sm font-bold transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E11D38]/50 ${
            variant === "cream"
              ? "border-[#D8CCD0] bg-white text-[#140D10] hover:border-[#B80D28] hover:text-[#B80D28]"
              : "border-[#B80D28]/60 bg-white/[0.04] text-white hover:border-[#E11D38] hover:bg-[#B80D28]/20"
          }`}
        >
          <svg
            viewBox="0 0 24 24"
            fill="none"
            className="h-4 w-4"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
          >
            <circle cx="12" cy="8" r="4" />
            <path d="M5 20a7 7 0 0 1 14 0" />
          </svg>
          <span>Login</span>
        </button>
      )}

      {isModalOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="auth-modal-title"
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#0E0B22]/50 p-4 backdrop-blur-sm"
          onClick={(e) => {
            if (e.target === e.currentTarget) setIsModalOpen(false);
          }}
        >
          <div className="surface-card animate-fade-up w-full max-w-sm overflow-hidden text-[var(--color-ink)]">
            <div className="h-1.5 w-full bg-[var(--color-primary)]" />
            <div className="p-6">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2
                  id="auth-modal-title"
                  className="text-xl font-bold tracking-tight"
                >
                  {mode === "login" ? "Welcome back" : "Create your account"}
                </h2>
                <p className="mt-1 text-sm text-[var(--color-muted)]">
                  Save stories to your library and pick up right where you left
                  off.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setIsModalOpen(false)}
                aria-label="Close"
                className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-lg text-[var(--color-muted)] hover:bg-[var(--color-surface-soft)] hover:text-[var(--color-ink)]"
              >
                ×
              </button>
            </div>

            <button
              type="button"
              onClick={handleGoogleLogin}
              className="mt-5 flex min-h-[44px] w-full touch-manipulation items-center justify-center gap-2 rounded-full border border-[var(--color-border-strong)] bg-[var(--color-surface)] px-4 py-2 text-sm font-bold text-[var(--color-ink)] transition-all hover:-translate-y-0.5 hover:border-[var(--color-primary)]"
            >
              <svg viewBox="0 0 24 24" className="h-4 w-4" aria-hidden="true">
                <path
                  fill="#4285F4"
                  d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09Z"
                />
                <path
                  fill="#34A853"
                  d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23Z"
                />
                <path
                  fill="#FBBC05"
                  d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l3.66-2.84Z"
                />
                <path
                  fill="#EA4335"
                  d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53Z"
                />
              </svg>
              <span>Continue with Google</span>
            </button>

            <div className="my-4 flex items-center gap-3 text-xs text-[var(--color-muted)]">
              <div className="h-px flex-1 bg-[var(--color-border)]" />
              <span>or</span>
              <div className="h-px flex-1 bg-[var(--color-border)]" />
            </div>

            <form onSubmit={handleEmailSubmit} className="flex flex-col gap-3">
              <input
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="Email address"
                className="min-h-[44px] w-full rounded-2xl border border-[var(--color-border-strong)] bg-[var(--color-surface-tint)] px-4 text-base text-[var(--color-ink)] placeholder:text-[var(--color-muted)] focus:border-[var(--color-primary)] focus:bg-[var(--color-surface)] focus:outline-none focus:ring-2 focus:ring-[var(--color-primary)]/20"
              />
              <input
                type="password"
                required
                minLength={6}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Password (min 6 characters)"
                className="min-h-[44px] w-full rounded-2xl border border-[var(--color-border-strong)] bg-[var(--color-surface-tint)] px-4 text-base text-[var(--color-ink)] placeholder:text-[var(--color-muted)] focus:border-[var(--color-primary)] focus:bg-[var(--color-surface)] focus:outline-none focus:ring-2 focus:ring-[var(--color-primary)]/20"
              />

              {authError && (
                <p role="alert" className="text-sm text-[var(--color-danger)]">
                  {authError}
                </p>
              )}
              {authMessage && (
                <p className="text-sm text-[var(--color-success-ink)]">{authMessage}</p>
              )}

              <button
                type="submit"
                disabled={isBusy}
                className="btn-brand mt-1 min-h-[46px] w-full touch-manipulation px-5 py-2.5 text-sm disabled:opacity-60"
              >
                {isBusy
                  ? "Please wait..."
                  : mode === "login"
                    ? "Log in"
                    : "Sign up"}
              </button>
            </form>

            <p className="mt-4 text-center text-sm text-[var(--color-muted)]">
              {mode === "login" ? "New here? " : "Already have an account? "}
              <button
                type="button"
                onClick={() => {
                  setMode(mode === "login" ? "signup" : "login");
                  setAuthError(null);
                  setAuthMessage(null);
                }}
                className="font-bold text-[var(--color-primary)] underline underline-offset-2"
              >
                {mode === "login" ? "Create an account" : "Log in"}
              </button>
            </p>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
