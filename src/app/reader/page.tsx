import type { Metadata, Viewport } from "next";
import { Suspense } from "react";
import { StoryReader } from "@/components/StoryReader";

export const metadata: Metadata = {
  title: "Listen — Narria.",
  description: "Listen to your story and follow along line by line.",
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  themeColor: "#0B0507",
};

export default function ReaderPage() {
  return (
    <Suspense
      fallback={
        <div className="flex min-h-dvh items-center justify-center bg-[var(--color-bg)] px-6 text-[var(--color-muted)]">
          <p className="text-base">Opening your story…</p>
        </div>
      }
    >
      <StoryReader />
    </Suspense>
  );
}
