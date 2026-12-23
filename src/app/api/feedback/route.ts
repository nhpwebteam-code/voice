import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { NextResponse } from "next/server";
import { getSupabaseServerClient } from "@/lib/supabase/server";
import {
  FEEDBACK_ISSUES,
  type FeedbackEntry,
  type FeedbackIssue,
} from "@/types/narration";

const CACHE_DIR = path.join(process.cwd(), ".cache", "tts");
const FEEDBACK_FILE = path.join(CACHE_DIR, "feedback-log.json");
const VALID_ISSUES = new Set<FeedbackIssue>(FEEDBACK_ISSUES);

function readLocalFeedback(): FeedbackEntry[] {
  try {
    if (!fs.existsSync(FEEDBACK_FILE)) return [];
    const raw = fs.readFileSync(FEEDBACK_FILE, "utf8");
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as FeedbackEntry[]) : [];
  } catch {
    return [];
  }
}

function appendLocalFeedback(entry: FeedbackEntry): void {
  fs.mkdirSync(CACHE_DIR, { recursive: true });
  const existing = readLocalFeedback();
  existing.unshift(entry);
  fs.writeFileSync(FEEDBACK_FILE, JSON.stringify(existing.slice(0, 500), null, 2), "utf8");
}

export async function GET() {
  if (process.env.NODE_ENV !== "development") {
    return NextResponse.json({ error: "Not available." }, { status: 403 });
  }

  const entries = readLocalFeedback();
  const grouped: Record<FeedbackIssue, FeedbackEntry[]> = {
    wrong_emotion: [],
    wrong_voice: [],
    mispronounced: [],
    too_fast_slow: [],
    other: [],
  };

  for (const item of entries) {
    const key = VALID_ISSUES.has(item.issue) ? item.issue : "other";
    grouped[key].push(item);
  }

  return NextResponse.json({ total: entries.length, grouped });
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

  const record = body as Record<string, unknown>;
  const issue = record.issue as FeedbackIssue;
  const lineId = Number(record.line_id);
  const bookId =
    typeof record.book_id === "string" && record.book_id.trim()
      ? record.book_id.trim()
      : null;
  const note =
    typeof record.note === "string" ? record.note.trim().slice(0, 500) : "";

  if (!VALID_ISSUES.has(issue) || !Number.isInteger(lineId) || lineId < 1) {
    return NextResponse.json(
      { error: "Please select a valid issue type." },
      { status: 400 },
    );
  }

  let userId: string | null = null;
  try {
    const supabase = await getSupabaseServerClient();
    if (supabase) {
      const {
        data: { user },
      } = await supabase.auth.getUser();
      userId = user?.id ?? null;

      await supabase.from("feedback").insert({
        user_id: userId,
        book_id: bookId,
        line_id: lineId,
        issue,
        note: note || null,
      });
    }
  } catch (err) {
    console.error("[/api/feedback] Supabase insert warning:", err);
  }

  const entry: FeedbackEntry = {
    id: crypto.randomUUID(),
    user_id: userId,
    book_id: bookId,
    line_id: lineId,
    issue,
    note: note || undefined,
    line_text:
      typeof record.line_text === "string"
        ? record.line_text.slice(0, 240)
        : undefined,
    speaker:
      typeof record.speaker === "string" ? record.speaker.slice(0, 60) : undefined,
    emotion:
      typeof record.emotion === "string" ? record.emotion.slice(0, 30) : undefined,
    created_at: new Date().toISOString(),
  };

  appendLocalFeedback(entry);

  return NextResponse.json({ ok: true, id: entry.id });
}
