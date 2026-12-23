import fs from "node:fs";
import path from "node:path";
import { connection, NextResponse } from "next/server";
import { AMBIENCE_TRACKS, type AmbienceTrack } from "@/lib/ambience-config";

const AMBIENCE_DIR = path.join(process.cwd(), "public", "ambience");

export async function GET() {
  await connection();
  const availableTracks: AmbienceTrack[] = [];

  if (fs.existsSync(/*turbopackIgnore: true*/ AMBIENCE_DIR)) {
    for (const track of AMBIENCE_TRACKS) {
      const mp3Path = path.join(AMBIENCE_DIR, `${track.id}.mp3`);
      const oggPath = path.join(AMBIENCE_DIR, `${track.id}.ogg`);
      if (fs.existsSync(/*turbopackIgnore: true*/ mp3Path)) {
        availableTracks.push({ ...track, filePath: `/ambience/${track.id}.mp3` });
      } else if (fs.existsSync(/*turbopackIgnore: true*/ oggPath)) {
        availableTracks.push({ ...track, filePath: `/ambience/${track.id}.ogg` });
      }
    }
  }

  return NextResponse.json({
    availableIds: availableTracks.map((t) => t.id),
    tracks: availableTracks,
  });
}
