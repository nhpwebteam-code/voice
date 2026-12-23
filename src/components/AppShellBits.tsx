"use client";

import Link from "next/link";
import type { Emotion, NarrationStyleId } from "@/types/narration";

export function SparkleIcon({ className = "h-4 w-4" }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="currentColor"
      aria-hidden="true"
      className={className}
    >
      <path d="M12 2.5c.35 4.2 2.8 6.65 7 7-4.2.35-6.65 2.8-7 7-.35-4.2-2.8-6.65-7-7 4.2-.35 6.65-2.8 7-7Z" />
      <path d="M18.5 14.5c.18 1.9 1.1 2.82 3 3-1.9.18-2.82 1.1-3 3-.18-1.9-1.1-2.82-3-3 1.9-.18 2.82-1.1 3-3Z" opacity="0.85" />
    </svg>
  );
}

/**
 * Refined story-type accents for the crisp white studio panel.
 */
export const STORY_TYPE_THEME: Record<
  NarrationStyleId,
  {
    border: string;
    bg: string;
    text: string;
    iconBg: string;
    glow: string;
  }
> = {
  bedtime: {
    border: "#4F46E5",
    bg: "#EEF2FF",
    text: "#312E81",
    iconBg: "linear-gradient(135deg, #4338CA 0%, #6366F1 100%)",
    glow: "rgba(79, 70, 229, 0.25)",
  },
  horror: {
    border: "#9F1239",
    bg: "#FFF1F2",
    text: "#881337",
    iconBg: "linear-gradient(135deg, #7F0A1B 0%, #BE123C 100%)",
    glow: "rgba(159, 18, 57, 0.28)",
  },
  romance: {
    border: "#BE185D",
    bg: "#FDF2F8",
    text: "#831843",
    iconBg: "linear-gradient(135deg, #BE185D 0%, #EC4899 100%)",
    glow: "rgba(190, 24, 93, 0.25)",
  },
  adventure: {
    border: "#C2410C",
    bg: "#FFF7ED",
    text: "#7C2D12",
    iconBg: "linear-gradient(135deg, #C2410C 0%, #F97316 100%)",
    glow: "rgba(194, 65, 12, 0.25)",
  },
  comedy: {
    border: "#B45309",
    bg: "#FEFCE8",
    text: "#78350F",
    iconBg: "linear-gradient(135deg, #D97706 0%, #FACC15 100%)",
    glow: "rgba(180, 83, 9, 0.25)",
  },
  motivational: {
    border: "#047857",
    bg: "#ECFDF5",
    text: "#064E3B",
    iconBg: "linear-gradient(135deg, #047857 0%, #10B981 100%)",
    glow: "rgba(4, 120, 87, 0.25)",
  },
  documentary: {
    border: "#1D4ED8",
    bg: "#EFF6FF",
    text: "#1E3A8A",
    iconBg: "linear-gradient(135deg, #1D4ED8 0%, #3B82F6 100%)",
    glow: "rgba(29, 78, 216, 0.25)",
  },
};

/**
 * Clean high-contrast emotion badges for crisp white Script & Listen cards.
 */
export const EMOTION_THEME: Record<
  Emotion,
  { bg: string; text: string; dot: string }
> = {
  happy: { bg: "#FEF3C7", text: "#78350F", dot: "#D97706" },
  excited: { bg: "#FFEDD5", text: "#9A3412", dot: "#EA580C" },
  tender: { bg: "#FDF2F8", text: "#9D174D", dot: "#DB2777" },
  sad: { bg: "#E0F2FE", text: "#075985", dot: "#0284C7" },
  fear: { bg: "#F3E8FF", text: "#6B21A8", dot: "#9333EA" },
  suspense: { bg: "#E0E7FF", text: "#312E81", dot: "#4F46E5" },
  angry: { bg: "#FEE2E2", text: "#991B1B", dot: "#DC2626" },
  surprise: { bg: "#CCFBF1", text: "#115E59", dot: "#0D9488" },
  whisper: { bg: "#FDF0F2", text: "#881337", dot: "#BE123C" },
  neutral: { bg: "#F4F0F1", text: "#4A3F43", dot: "#8F7F85" },
};

const SPEAKER_GRADIENTS = [
  "linear-gradient(135deg, #9E0B22 0%, #E11D38 100%)",
  "linear-gradient(135deg, #1E293B 0%, #475569 100%)",
  "linear-gradient(135deg, #831843 0%, #BE185D 100%)",
  "linear-gradient(135deg, #7C2D12 0%, #C2410C 100%)",
  "linear-gradient(135deg, #312E81 0%, #4F46E5 100%)",
] as const;

export function getSpeakerGradient(speaker: string): string {
  if (speaker.trim().toLowerCase() === "narrator") {
    return "linear-gradient(135deg, #0E0709 0%, #3A0A14 100%)";
  }
  let hash = 0;
  for (let i = 0; i < speaker.length; i++) {
    hash = (hash * 31 + speaker.charCodeAt(i)) >>> 0;
  }
  return SPEAKER_GRADIENTS[hash % SPEAKER_GRADIENTS.length];
}

export const VOICE_AVATAR_GRADIENTS: Record<string, string> = {
  troy: "linear-gradient(135deg, #140D10 0%, #7F0A1B 100%)",
  hannah: "linear-gradient(135deg, #B80D28 0%, #F43F5E 100%)",
  diana: "linear-gradient(135deg, #881337 0%, #E11D48 100%)",
  austin: "linear-gradient(135deg, #9A3412 0%, #EA580C 100%)",
  daniel: "linear-gradient(135deg, #1E293B 0%, #475569 100%)",
  autumn: "linear-gradient(135deg, #9E0B22 0%, #D97706 100%)",
};

const COVER_GRADIENTS = [
  "linear-gradient(135deg, #0B0507 0%, #8A0B20 65%, #D91433 100%)",
  "linear-gradient(135deg, #1B070C 0%, #B80D28 60%, #F43F5E 100%)",
  "linear-gradient(135deg, #140B0E 0%, #7F0A1B 55%, #C8102E 100%)",
  "linear-gradient(135deg, #1C0A14 0%, #881337 60%, #E11D48 100%)",
  "linear-gradient(135deg, #0C070A 0%, #580614 55%, #B80D28 100%)",
] as const;

export function getStoryCoverGradient(title: string): string {
  let hash = 0;
  for (let i = 0; i < title.length; i++) {
    hash = (hash * 31 + title.charCodeAt(i)) >>> 0;
  }
  return COVER_GRADIENTS[hash % COVER_GRADIENTS.length];
}

export function BrandLogo({
  href = "/",
  dark = true,
}: {
  href?: string;
  dark?: boolean;
}) {
  return (
    <Link
      href={href}
      className={`inline-flex min-h-[44px] shrink-0 items-center gap-3 rounded-full text-2xl font-bold tracking-[-0.02em] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E11D38]/60 ${
        dark ? "text-white" : "text-[#140D10]"
      }`}
    >
      <span
        aria-hidden="true"
        className={`flex h-10 w-10 items-center justify-center rounded-full border ${
          dark
            ? "border-[#E11D38]/40 bg-[#22090E] text-[#F01F3F] shadow-[0_0_20px_-4px_rgba(225,29,56,0.6)]"
            : "border-[#F4CBD2] bg-[#FDF0F2] text-[#B80D28]"
        }`}
      >
        <svg
          viewBox="0 0 24 24"
          fill="none"
          className="h-5 w-5"
          stroke="currentColor"
          strokeWidth="2.4"
          strokeLinecap="round"
        >
          <path d="M5 12h0M9 8v8M13 4.5v15M17 8v8M21 12h0" />
        </svg>
      </span>
      <span>
        Narria<span className="text-[#E11D38]">.</span>
      </span>
    </Link>
  );
}

export function WaveformIndicator({
  active = true,
  light = false,
}: {
  active?: boolean;
  light?: boolean;
}) {
  const heights = ["h-2", "h-3.5", "h-2.5", "h-4"];
  const delays = ["0ms", "150ms", "300ms", "110ms"];

  return (
    <span aria-hidden="true" className="inline-flex h-4 items-end gap-[2.5px]">
      {heights.map((h, i) => (
        <span
          key={i}
          style={{
            animationDelay: delays[i],
            background: light ? "#FFFFFF" : "var(--gradient-brand)",
          }}
          className={`w-[2.5px] rounded-full ${h} ${
            active ? "waveform-bar" : "scale-y-50 opacity-50"
          }`}
        />
      ))}
    </span>
  );
}

export function EmptyIllustration({
  variant = "book",
}: {
  variant?: "book" | "library" | "headphones";
}) {
  return (
    <svg
      viewBox="0 0 200 140"
      fill="none"
      aria-hidden="true"
      className="mx-auto h-32 w-48"
    >
      <defs>
        <linearGradient id={`cr-ill-${variant}`} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor="#0E0608" />
          <stop offset="55%" stopColor="#9E0B22" />
          <stop offset="100%" stopColor="#E11D38" />
        </linearGradient>
      </defs>
      <circle cx="100" cy="70" r="56" fill="#FDF0F2" />
      <circle cx="152" cy="34" r="9" fill="#E11D38" opacity="0.24" />
      <circle cx="44" cy="40" r="6" fill="#B80D28" opacity="0.28" />
      {variant === "library" ? (
        <>
          <rect x="46" y="42" width="30" height="66" rx="9" fill="#180C0F" />
          <rect x="84" y="28" width="32" height="80" rx="9" fill="#B80D28" />
          <rect x="124" y="50" width="28" height="58" rx="9" fill="#E11D38" />
          <rect x="55" y="56" width="12" height="4" rx="2" fill="#FFFFFF" opacity="0.7" />
          <rect x="93" y="42" width="14" height="4" rx="2" fill="#FFFFFF" opacity="0.9" />
          <rect x="132" y="64" width="12" height="4" rx="2" fill="#FFFFFF" opacity="0.85" />
        </>
      ) : (
        <>
          <rect x="46" y="34" width="108" height="72" rx="16" fill={`url(#cr-ill-${variant})`} />
          <rect x="64" y="56" width="48" height="7" rx="3.5" fill="#FFFFFF" opacity="0.82" />
          <rect x="64" y="71" width="34" height="7" rx="3.5" fill="#FFFFFF" opacity="0.52" />
          <circle cx="128" cy="70" r="15" fill="#FFFFFF" />
          <path d="M124 63v14l11-7-11-7Z" fill="#B80D28" />
        </>
      )}
    </svg>
  );
}

export function TopNavPills({
  active,
  isDev = false,
}: {
  active: "create" | "library" | "listen";
  isDev?: boolean;
}) {
  return (
    <nav
      aria-label="Primary"
      className="hidden items-center gap-1 rounded-full border border-white/10 bg-[#140A0C]/90 p-1.5 text-sm shadow-lg sm:flex"
    >
      <Link
        href="/"
        aria-current={active === "create" ? "page" : undefined}
        className={`inline-flex min-h-[38px] items-center gap-2 rounded-full px-5 font-bold transition-all ${
          active === "create"
            ? "btn-brand"
            : "text-white/80 hover:bg-white/5 hover:text-white"
        }`}
      >
        <SparkleIcon className="h-3.5 w-3.5" />
        <span>Create</span>
      </Link>
      <Link
        href="/library"
        aria-current={active === "library" ? "page" : undefined}
        className={`inline-flex min-h-[38px] items-center gap-2 rounded-full px-5 font-bold transition-all ${
          active === "library"
            ? "btn-brand"
            : "text-white/80 hover:bg-white/5 hover:text-white"
        }`}
      >
        <svg viewBox="0 0 24 24" fill="none" className="h-4 w-4" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7Z" />
        </svg>
        <span>Library</span>
      </Link>
      <Link
        href="/reader"
        aria-current={active === "listen" ? "page" : undefined}
        className={`inline-flex min-h-[38px] items-center gap-2 rounded-full px-5 font-bold transition-all ${
          active === "listen"
            ? "btn-brand"
            : "text-white/80 hover:bg-white/5 hover:text-white"
        }`}
      >
        <svg viewBox="0 0 24 24" fill="none" className="h-4 w-4" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M4 13v-2a8 8 0 0 1 16 0v2" />
          <rect x="2" y="13" width="4.5" height="7" rx="2" />
          <rect x="17.5" y="13" width="4.5" height="7" rx="2" />
        </svg>
        <span>Listen</span>
      </Link>
      {isDev && (
        <>
          <Link
            href="/lab"
            className="inline-flex min-h-[38px] items-center rounded-full px-4 font-bold text-white/70 transition-colors hover:text-white"
          >
            Lab
          </Link>
          <a
            href="#debug"
            className="inline-flex min-h-[38px] items-center rounded-full px-4 font-bold text-white/70 transition-colors hover:text-white"
          >
            Debug
          </a>
        </>
      )}
    </nav>
  );
}

export function MobileBottomNav({
  active,
}: {
  active: "create" | "library" | "listen";
}) {
  const items: Array<{
    key: "create" | "library" | "listen";
    label: string;
    href: string;
    icon: React.ReactNode;
  }> = [
    {
      key: "create",
      label: "Create",
      href: "/",
      icon: <SparkleIcon className="h-5 w-5" />,
    },
    {
      key: "library",
      label: "Library",
      href: "/library",
      icon: (
        <svg viewBox="0 0 24 24" fill="none" className="h-5 w-5" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round">
          <path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7Z" />
        </svg>
      ),
    },
    {
      key: "listen",
      label: "Listen",
      href: "/reader",
      icon: (
        <svg viewBox="0 0 24 24" fill="none" className="h-5 w-5" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round">
          <path d="M4 13v-2a8 8 0 0 1 16 0v2" />
          <rect x="2" y="13" width="4.5" height="7" rx="2" />
          <rect x="17.5" y="13" width="4.5" height="7" rx="2" />
        </svg>
      ),
    },
  ];

  return (
    <nav
      aria-label="Mobile navigation"
      className="fixed inset-x-3 bottom-[max(0.75rem,env(safe-area-inset-bottom))] z-40 rounded-full border border-white/10 bg-[#0D0608]/95 px-2 py-1.5 shadow-[0_18px_40px_-10px_rgba(12,4,6,0.65)] backdrop-blur-lg sm:hidden"
    >
      <div className="grid grid-cols-3 gap-1">
        {items.map((item) => {
          const isActive = active === item.key;
          return (
            <Link
              key={item.key}
              href={item.href}
              aria-current={isActive ? "page" : undefined}
              className={`flex min-h-[48px] touch-manipulation flex-col items-center justify-center gap-0.5 rounded-full text-[11px] font-bold transition-all ${
                isActive
                  ? "btn-brand"
                  : "text-white/70 hover:text-white"
              }`}
            >
              {item.icon}
              <span>{item.label}</span>
            </Link>
          );
        })}
      </div>
    </nav>
  );
}
