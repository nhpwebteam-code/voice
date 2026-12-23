import { Suspense } from "react";
import { EmotionTestView } from "@/components/EmotionTestView";

export default function EmotionTestPage() {
  return (
    <Suspense
      fallback={
        <div className="flex min-h-dvh items-center justify-center bg-[var(--color-bg)] text-sm text-[var(--color-muted)]">
          Loading emotion test...
        </div>
      }
    >
      <EmotionTestView />
    </Suspense>
  );
}
