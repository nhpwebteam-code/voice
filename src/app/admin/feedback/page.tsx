import type { Metadata } from "next";
import Link from "next/link";
import { FeedbackAdmin } from "@/components/FeedbackAdmin";

export const metadata: Metadata = {
  title: "Feedback Admin — Narria.",
};

export default function FeedbackAdminPage() {
  if (process.env.NODE_ENV !== "development") {
    return (
      <div className="flex min-h-dvh flex-col items-center justify-center bg-[var(--color-bg)] px-6 text-center text-[var(--color-ink)]">
        <h1 className="text-xl font-bold">Feedback Admin</h1>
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

  return <FeedbackAdmin />;
}
