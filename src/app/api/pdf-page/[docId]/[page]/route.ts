import fs from "node:fs";
import path from "node:path";
import { NextResponse } from "next/server";

const PDF_CACHE_ROOT = path.join(process.cwd(), ".cache", "pdf-pages");
const SAFE_DOC_ID_RE = /^[a-f0-9]{16,32}$/;
const SAFE_PAGE_RE = /^(\d{1,3})\.png$/;

export async function GET(
  _request: Request,
  context: { params: Promise<{ docId: string; page: string }> },
) {
  const { docId, page } = await context.params;
  if (!SAFE_DOC_ID_RE.test(docId)) {
    return NextResponse.json({ error: "Invalid document id." }, { status: 400 });
  }
  const match = page.match(SAFE_PAGE_RE);
  if (!match) {
    return NextResponse.json({ error: "Invalid page filename." }, { status: 400 });
  }
  const pageNum = Number(match[1]);
  const filePath = path.join(PDF_CACHE_ROOT, docId, `page-${pageNum}.png`);

  if (!fs.existsSync(filePath)) {
    return NextResponse.json({ error: "Page image not found." }, { status: 404 });
  }

  const data = fs.readFileSync(filePath);
  return new NextResponse(data, {
    status: 200,
    headers: {
      "Content-Type": "image/png",
      "Content-Length": String(data.length),
      "Cache-Control": "public, max-age=31536000, immutable",
    },
  });
}
