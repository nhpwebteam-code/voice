import type { Metadata } from "next";
import Link from "next/link";
import { VoiceLab } from "@/components/VoiceLab";

export const metadata: Metadata = {
  title: "Voice Lab — Narria.",
};

export default function LabPage() {
  if (process.env.NODE_ENV !== "development") {
    return (
      <div className="flex min-h-dvh flex-col items-center justify-center bg-[var(--color-bg)] px-6 text-center text-[var(--color-ink)]">
        <h1 className="text-xl font-bold">Voice Lab</h1>
        <p className="mt-2 text-sm text-[var(--color-muted)]">
          This tool is only available in development mode.
        </p>
        <Link
          href="/"
          className="btn-brand mt-6 px-5 py-2 text-xs"
        >
          Back to Create
        </Link>
      </div>
    );
  }

  return <VoiceLab />;
}
