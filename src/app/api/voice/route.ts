import { NextResponse } from "next/server";
import {
  deleteCustomVoiceAndCache,
  generateVoiceId,
  getCustomVoice,
  isValidWavBuffer,
  sanitizeVoiceId,
  saveCustomVoiceSample,
} from "@/lib/custom-voice";
import { getSupabaseServerClient } from "@/lib/supabase/server";

const MAX_WAV_BYTES = 5 * 1024 * 1024; // ~40s @ 24kHz mono PCM16 is ~1.9 MB

async function getCurrentUserId(): Promise<string | null> {
  try {
    const supabase = await getSupabaseServerClient();
    if (!supabase) return null;
    const {
      data: { user },
    } = await supabase.auth.getUser();
    return user?.id ?? null;
  } catch {
    return null;
  }
}

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const voiceId = sanitizeVoiceId(searchParams.get("voiceId"));
  if (!voiceId) {
    return NextResponse.json({ exists: false });
  }

  const userId = await getCurrentUserId();
  const sample = getCustomVoice(voiceId, userId);
  if (!sample) {
    return NextResponse.json({ exists: false });
  }

  return NextResponse.json({
    exists: true,
    voiceId: sample.voiceId,
    durationSec: sample.durationSec,
    createdAt: sample.createdAt,
  });
}

export async function POST(request: Request) {
  let formData: FormData;
  try {
    formData = await request.formData();
  } catch {
    return NextResponse.json(
      { error: "Invalid voice recording upload." },
      { status: 400 },
    );
  }

  const consent = formData.get("consent");
  if (consent !== "true") {
    return NextResponse.json(
      { error: "Please confirm this is your own voice before saving." },
      { status: 400 },
    );
  }

  const audio = formData.get("audio");
  if (!(audio instanceof File)) {
    return NextResponse.json(
      { error: "No recorded audio found. Please try again." },
      { status: 400 },
    );
  }

  // Live MediaRecorder captures are encoded as 24 kHz mono WAV in the browser.
  if (audio.type && !audio.type.includes("wav")) {
    return NextResponse.json(
      { error: "Only live recordings are supported. Please record again." },
      { status: 400 },
    );
  }

  if (audio.size === 0 || audio.size > MAX_WAV_BYTES) {
    return NextResponse.json(
      { error: "Recording size is out of range. Please record 20 to 40 seconds." },
      { status: 400 },
    );
  }

  const wavBuffer = Buffer.from(await audio.arrayBuffer());
  if (!isValidWavBuffer(wavBuffer)) {
    return NextResponse.json(
      { error: "Please try again — invalid audio recording format." },
      { status: 400 },
    );
  }

  const durationSecRaw = Number(formData.get("durationSec"));
  const durationSec = Number.isFinite(durationSecRaw) ? durationSecRaw : 0;
  if (durationSec < 19.5 || durationSec > 42) {
    return NextResponse.json(
      { error: "Please record between 20 and 40 seconds." },
      { status: 400 },
    );
  }

  const transcriptRaw = formData.get("transcript");
  const transcript = typeof transcriptRaw === "string" ? transcriptRaw.trim() : "";

  const userId = await getCurrentUserId();
  const requestedVoiceId = sanitizeVoiceId(formData.get("voiceId"));

  // Replace previous saved voice for this user if one existed.
  if (requestedVoiceId) {
    try {
      deleteCustomVoiceAndCache(requestedVoiceId, userId);
    } catch {
      // Ignore if belonging to someone else; issue a fresh ID below.
    }
  }

  const voiceId = generateVoiceId(userId);
  try {
    const saved = saveCustomVoiceSample({
      voiceId,
      ownerId: userId,
      wavBuffer,
      transcript,
      durationSec,
    });
    return NextResponse.json({
      ok: true,
      voiceId: saved.voiceId,
      durationSec: saved.durationSec,
      createdAt: saved.createdAt,
    });
  } catch (err) {
    console.error("[/api/voice] Save error:", err);
    return NextResponse.json(
      { error: "Could not save your voice right now. Please try again." },
      { status: 500 },
    );
  }
}

export async function DELETE(request: Request) {
  const { searchParams } = new URL(request.url);
  const voiceId = sanitizeVoiceId(searchParams.get("voiceId"));
  if (!voiceId) {
    return NextResponse.json({ error: "Missing voice id." }, { status: 400 });
  }

  const userId = await getCurrentUserId();
  try {
    const result = deleteCustomVoiceAndCache(voiceId, userId);
    return NextResponse.json({ ok: true, ...result });
  } catch (err) {
    if (err instanceof Error && err.message === "FORBIDDEN") {
      return NextResponse.json({ error: "Not allowed." }, { status: 403 });
    }
    console.error("[/api/voice] Delete error:", err);
    return NextResponse.json(
      { error: "Could not delete your voice. Please try again." },
      { status: 500 },
    );
  }
}
