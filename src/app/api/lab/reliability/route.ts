import { NextResponse } from "next/server";
import {
  getLowReliabilityTags,
  readReliabilityRecords,
  recordReliabilityVote,
} from "@/lib/voice-reliability";
import { EMOTIONS, type Emotion } from "@/types/narration";

const VALID_EMOTIONS = new Set<Emotion>(EMOTIONS);

export async function GET() {
  const records = readReliabilityRecords();
  const hiddenTags = Array.from(getLowReliabilityTags());
  return NextResponse.json({ records, hiddenTags });
}

export async function POST(request: Request) {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  }

  if (typeof body !== "object" || body === null) {
    return NextResponse.json({ error: "Invalid payload." }, { status: 400 });
  }

  const { tag, voice, vote } = body as {
    tag?: unknown;
    voice?: unknown;
    vote?: unknown;
  };

  if (
    typeof tag !== "string" ||
    !VALID_EMOTIONS.has(tag as Emotion) ||
    typeof voice !== "string" ||
    !voice.trim() ||
    (vote !== "good" && vote !== "bad")
  ) {
    return NextResponse.json(
      { error: "Expected valid tag, voice, and vote (good|bad)." },
      { status: 400 },
    );
  }

  const records = recordReliabilityVote(tag as Emotion, voice, vote);
  const hiddenTags = Array.from(getLowReliabilityTags());
  return NextResponse.json({ records, hiddenTags });
}
