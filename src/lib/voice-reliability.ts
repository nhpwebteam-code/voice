import fs from "node:fs";
import path from "node:path";
import type { Emotion } from "@/types/narration";

export interface ReliabilityRecord {
  tag: Emotion;
  voice: string;
  good: number;
  bad: number;
}

const CACHE_DIR = path.join(process.cwd(), ".cache", "tts");
const RELIABILITY_FILE = path.join(CACHE_DIR, "emotion-reliability.json");
const MIN_RELIABILITY_RATIO = 0.6;

function ensureDir() {
  fs.mkdirSync(CACHE_DIR, { recursive: true });
}

export function readReliabilityRecords(): ReliabilityRecord[] {
  try {
    if (!fs.existsSync(RELIABILITY_FILE)) return [];
    const raw = fs.readFileSync(RELIABILITY_FILE, "utf8");
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as ReliabilityRecord[]) : [];
  } catch {
    return [];
  }
}

export function recordReliabilityVote(
  tag: Emotion,
  voice: string,
  vote: "good" | "bad",
): ReliabilityRecord[] {
  ensureDir();
  const records = readReliabilityRecords();
  const voiceKey = voice.trim().toLowerCase();
  const existing = records.find(
    (r) => r.tag === tag && r.voice.toLowerCase() === voiceKey,
  );

  if (existing) {
    if (vote === "good") existing.good += 1;
    else existing.bad += 1;
  } else {
    records.push({
      tag,
      voice: voice.trim(),
      good: vote === "good" ? 1 : 0,
      bad: vote === "bad" ? 1 : 0,
    });
  }

  fs.writeFileSync(RELIABILITY_FILE, JSON.stringify(records, null, 2), "utf8");
  return records;
}

/**
 * Computes tags with reliability strictly below 60% overall (or for a given voice).
 */
export function getLowReliabilityTags(voice?: string): Set<Emotion> {
  const records = readReliabilityRecords();
  const totals = new Map<Emotion, { good: number; bad: number }>();

  for (const r of records) {
    if (voice && r.voice.toLowerCase() !== voice.toLowerCase()) continue;
    const prev = totals.get(r.tag) ?? { good: 0, bad: 0 };
    prev.good += r.good;
    prev.bad += r.bad;
    totals.set(r.tag, prev);
  }

  const hidden = new Set<Emotion>();
  for (const [tag, counts] of totals.entries()) {
    if (tag === "neutral") continue;
    const total = counts.good + counts.bad;
    if (total > 0 && counts.good / total < MIN_RELIABILITY_RATIO) {
      hidden.add(tag);
    }
  }
  return hidden;
}
