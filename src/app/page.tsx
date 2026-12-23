import { Suspense } from "react";
import { StoryForm } from "@/components/StoryForm";

export default function Home() {
  return (
    <Suspense
      fallback={
        <div className="min-h-dvh bg-[var(--color-bg)]" />
      }
    >
      <StoryForm />
    </Suspense>
  );
}
