"use client";

import type { ReaderChunkEntry, ReaderSession } from "@/lib/reader-session";
import { getSupabaseBrowserClient } from "@/lib/supabase/client";
import type { Emotion, Pace, SpeakResponse, SpokenLine } from "@/types/narration";

const STORAGE_BUCKET = "narrations";

export interface LibraryBookSummary {
  id: string;
  title: string;
  language: string;
  status: string;
  total_duration_ms: number;
  audio_paths: string[];
  created_at: string;
  line_count: number;
  position_ms: number;
}

/** Default title: first 5 words of the story. */
export function defaultTitleFromStory(story: string): string {
  const words = story
    .replace(/\s+/g, " ")
    .trim()
    .split(" ")
    .filter(Boolean);
  if (words.length === 0) return "Untitled Story";
  return words.slice(0, 5).join(" ");
}

export async function saveBookToLibrary(params: {
  title: string;
  language?: string;
  audioChunks: SpeakResponse[];
  lines: SpokenLine[];
}): Promise<{ bookId: string; audioPaths: string[] }> {
  const supabase = getSupabaseBrowserClient();
  if (!supabase) {
    throw new Error("Cloud library is not configured.");
  }

  const {
    data: { user },
    error: authError,
  } = await supabase.auth.getUser();
  if (authError || !user) {
    throw new Error("Please sign in to save your story.");
  }

  const totalDurationMs = params.audioChunks.reduce(
    (sum, chunk) => sum + chunk.total_duration_ms,
    0,
  );
  const cleanTitle = params.title.trim() || "Untitled Story";

  // 1) Create the book row first so we have book.id for storage folder path.
  const { data: book, error: bookError } = await supabase
    .from("books")
    .insert({
      user_id: user.id,
      title: cleanTitle,
      language: params.language ?? "en",
      status: "processing",
      total_duration_ms: totalDurationMs,
      audio_paths: [],
    })
    .select("id")
    .single();

  if (bookError || !book) {
    throw bookError ?? new Error("Failed to create story record.");
  }

  const bookId = book.id as string;
  const audioPaths: string[] = [];

  try {
    // 2) Upload each merged chunk audio file to Storage bucket "narrations".
    for (let i = 0; i < params.audioChunks.length; i++) {
      const chunk = params.audioChunks[i];
      const audioResp = await fetch(chunk.audio_url);
      if (!audioResp.ok) {
        throw new Error(`Failed to read generated audio part ${i + 1}.`);
      }
      const audioBlob = await audioResp.blob();
      const durMs = Math.max(0, Math.round(chunk.total_duration_ms));
      const objectPath = `${user.id}/${bookId}/part-${String(i + 1).padStart(3, "0")}-${durMs}ms.mp3`;

      const { error: uploadError } = await supabase.storage
        .from(STORAGE_BUCKET)
        .upload(objectPath, audioBlob, {
          contentType: "audio/mpeg",
          upsert: true,
        });

      if (uploadError) {
        throw uploadError;
      }
      audioPaths.push(objectPath);
    }

    // 3) Insert all ordered lines (with timestamps relative to full story).
    const lineRows = params.lines.map((line, idx) => ({
      book_id: bookId,
      order: idx + 1,
      speaker: line.speaker,
      text: line.text,
      emotion: line.emotion,
      intensity: line.intensity,
      pace: line.pace,
      pause_ms: line.pause_after_ms,
      start_ms: Math.round(line.start_time),
      end_ms: Math.round(line.end_time),
    }));

    const { error: linesError } = await supabase.from("lines").insert(lineRows);
    if (linesError) {
      throw linesError;
    }

    // 4) Save chunk metadata offsets by updating book row to "ready".
    const { error: updateError } = await supabase
      .from("books")
      .update({
        status: "ready",
        total_duration_ms: totalDurationMs,
        audio_paths: audioPaths,
      })
      .eq("id", bookId)
      .eq("user_id", user.id);

    if (updateError) {
      throw updateError;
    }

    // 5) Initialize progress row at 0 ms.
    await supabase.from("progress").upsert(
      {
        user_id: user.id,
        book_id: bookId,
        position_ms: 0,
        updated_at: new Date().toISOString(),
      },
      { onConflict: "user_id,book_id" },
    );

    return { bookId, audioPaths };
  } catch (err) {
    // Roll back uploaded audio and partial DB row on error.
    if (audioPaths.length > 0) {
      await supabase.storage.from(STORAGE_BUCKET).remove(audioPaths).catch(() => {});
    }
    await supabase.from("books").delete().eq("id", bookId).eq("user_id", user.id);
    throw err;
  }
}

export async function loadLibraryBooks(): Promise<LibraryBookSummary[]> {
  const supabase = getSupabaseBrowserClient();
  if (!supabase) return [];

  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return [];

  const { data: books, error } = await supabase
    .from("books")
    .select("id, title, language, status, total_duration_ms, audio_paths, created_at, lines(count), progress(position_ms)")
    .eq("user_id", user.id)
    .order("created_at", { ascending: false });

  if (error || !books) {
    throw error ?? new Error("Failed to load library.");
  }

  return books.map((row) => {
    const lineCountArr = row.lines as unknown as Array<{ count: number }> | null;
    const progressArr = row.progress as unknown as Array<{ position_ms: number }> | null;
    return {
      id: row.id as string,
      title: row.title as string,
      language: row.language as string,
      status: row.status as string,
      total_duration_ms: (row.total_duration_ms as number) ?? 0,
      audio_paths: (row.audio_paths as string[]) ?? [],
      created_at: row.created_at as string,
      line_count: lineCountArr?.[0]?.count ?? 0,
      position_ms: progressArr?.[0]?.position_ms ?? 0,
    };
  });
}

export async function loadBookForReader(
  bookId: string,
): Promise<ReaderSession | null> {
  const supabase = getSupabaseBrowserClient();
  if (!supabase) return null;

  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return null;

  const { data: book, error: bookError } = await supabase
    .from("books")
    .select("id, title, language, total_duration_ms, audio_paths")
    .eq("id", bookId)
    .eq("user_id", user.id)
    .single();

  if (bookError || !book) {
    throw bookError ?? new Error("Story not found.");
  }

  const { data: dbLines, error: linesError } = await supabase
    .from("lines")
    .select("order, speaker, text, emotion, intensity, pace, pause_ms, start_ms, end_ms")
    .eq("book_id", bookId)
    .order("order", { ascending: true });

  if (linesError || !dbLines) {
    throw linesError ?? new Error("Could not load story lines.");
  }

  const { data: progressRow } = await supabase
    .from("progress")
    .select("position_ms")
    .eq("book_id", bookId)
    .eq("user_id", user.id)
    .maybeSingle();

  const audioPaths = (book.audio_paths as string[]) ?? [];
  const signedUrls: string[] = [];

  for (const objectPath of audioPaths) {
    const { data: signed, error: signError } = await supabase.storage
      .from(STORAGE_BUCKET)
      .createSignedUrl(objectPath, 3600);
    if (signError || !signed?.signedUrl) {
      throw signError ?? new Error("Could not load audio.");
    }
    signedUrls.push(signed.signedUrl);
  }

  const lines: SpokenLine[] = dbLines.map((row) => ({
    id: row.order as number,
    speaker: row.speaker as string,
    text: row.text as string,
    emotion: (row.emotion as Emotion) ?? "neutral",
    intensity: Number(row.intensity ?? 0.5),
    pace: (row.pace as Pace) ?? "normal",
    pause_after_ms: Number(row.pause_ms ?? 350),
    start_time: Number(row.start_ms ?? 0),
    end_time: Number(row.end_ms ?? 0),
    provider: "groq-orpheus",
    voice: "",
    cached: true,
  }));

  const totalDurationMs =
    Number(book.total_duration_ms) ||
    (lines.length > 0 ? lines[lines.length - 1].end_time : 0);

  // Build chunk playlist matching uploaded audio parts and exact durations encoded in filename.
  let chunks: ReaderChunkEntry[] = [];
  if (signedUrls.length === 1) {
    chunks = [
      {
        index: 0,
        audio_url: signedUrls[0],
        duration_ms: totalDurationMs,
        offset_ms: 0,
        lines,
      },
    ];
  } else if (signedUrls.length > 1) {
    let offset = 0;
    const approxDur = totalDurationMs / signedUrls.length;
    chunks = signedUrls.map((url, idx) => {
      const match = audioPaths[idx]?.match(/-(\d+)ms\.mp3$/);
      const dur = match ? Number(match[1]) : Math.round(approxDur);
      const entry: ReaderChunkEntry = {
        index: idx,
        audio_url: url,
        duration_ms: dur,
        offset_ms: offset,
        lines: [],
      };
      offset += dur;
      return entry;
    });
  }

  return {
    bookId: book.id as string,
    title: book.title as string,
    provider: "groq-orpheus",
    audio_url: signedUrls[0] ?? "",
    total_duration_ms: totalDurationMs,
    cached_count: lines.length,
    generated_count: 0,
    lines,
    chunks,
    totalChunks: Math.max(1, chunks.length),
    isComplete: true,
    resumePositionMs: Number(progressRow?.position_ms ?? 0),
    savedAt: Date.now(),
  };
}

export async function renameBook(bookId: string, newTitle: string): Promise<void> {
  const supabase = getSupabaseBrowserClient();
  if (!supabase) throw new Error("Cloud library is not configured.");

  const trimmed = newTitle.trim();
  if (!trimmed) return;

  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) throw new Error("Please sign in first.");

  const { error } = await supabase
    .from("books")
    .update({ title: trimmed })
    .eq("id", bookId)
    .eq("user_id", user.id);

  if (error) throw error;
}

export async function deleteBookCompletely(bookId: string): Promise<void> {
  const supabase = getSupabaseBrowserClient();
  if (!supabase) throw new Error("Cloud library is not configured.");

  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) throw new Error("Please sign in first.");

  const { data: book } = await supabase
    .from("books")
    .select("audio_paths")
    .eq("id", bookId)
    .eq("user_id", user.id)
    .maybeSingle();

  const audioPaths = ((book?.audio_paths as string[] | undefined) ?? []).filter(Boolean);
  if (audioPaths.length > 0) {
    const { error: storageError } = await supabase.storage
      .from(STORAGE_BUCKET)
      .remove(audioPaths);
    if (storageError) {
      console.error("[books-api] storage delete warning:", storageError);
    }
  }

  // Delete book row (cascades cleanly to lines and progress via FK ON DELETE CASCADE).
  const { error: deleteError } = await supabase
    .from("books")
    .delete()
    .eq("id", bookId)
    .eq("user_id", user.id);

  if (deleteError) throw deleteError;
}

export async function savePlaybackProgress(
  bookId: string,
  positionMs: number,
): Promise<void> {
  const supabase = getSupabaseBrowserClient();
  if (!supabase) return;

  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return;

  await supabase.from("progress").upsert(
    {
      user_id: user.id,
      book_id: bookId,
      position_ms: Math.max(0, Math.round(positionMs)),
      updated_at: new Date().toISOString(),
    },
    { onConflict: "user_id,book_id" },
  );
}
