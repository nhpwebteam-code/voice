import fs from "node:fs";
import path from "node:path";
import { NextResponse } from "next/server";

const MERGED_DIR = path.join(process.cwd(), ".cache", "tts", "merged");
const SAFE_FILENAME_RE = /^[a-f0-9]{16,64}\.mp3$/;

export async function GET(
  request: Request,
  context: RouteContext<"/api/audio/[filename]">,
) {
  const { filename } = await context.params;
  if (!SAFE_FILENAME_RE.test(filename)) {
    return NextResponse.json({ error: "Invalid audio filename." }, { status: 400 });
  }

  const filePath = path.join(MERGED_DIR, filename);
  if (!fs.existsSync(filePath)) {
    return NextResponse.json({ error: "Audio file not found." }, { status: 404 });
  }

  const stat = fs.statSync(filePath);
  const fileSize = stat.size;
  const rangeHeader = request.headers.get("range");

  if (rangeHeader) {
    const match = rangeHeader.match(/bytes=(\d+)-(\d*)/);
    if (!match) {
      return new NextResponse(null, { status: 416 });
    }

    const start = Number(match[1]);
    const end = match[2] ? Math.min(Number(match[2]), fileSize - 1) : fileSize - 1;
    if (start >= fileSize || start > end) {
      return new NextResponse(null, { status: 416 });
    }

    const chunkSize = end - start + 1;
    const buffer = Buffer.alloc(chunkSize);
    const fd = fs.openSync(filePath, "r");
    try {
      fs.readSync(fd, buffer, 0, chunkSize, start);
    } finally {
      fs.closeSync(fd);
    }

    return new NextResponse(buffer, {
      status: 206,
      headers: {
        "Content-Type": "audio/mpeg",
        "Content-Range": `bytes ${start}-${end}/${fileSize}`,
        "Accept-Ranges": "bytes",
        "Content-Length": String(chunkSize),
        "Cache-Control": "public, max-age=31536000, immutable",
      },
    });
  }

  const data = fs.readFileSync(filePath);
  return new NextResponse(data, {
    status: 200,
    headers: {
      "Content-Type": "audio/mpeg",
      "Accept-Ranges": "bytes",
      "Content-Length": String(fileSize),
      "Cache-Control": "public, max-age=31536000, immutable",
    },
  });
}
