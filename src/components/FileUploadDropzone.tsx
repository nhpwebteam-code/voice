"use client";

import { useRef, useState, type DragEvent } from "react";
import type { PdfDocumentLayout } from "@/types/narration";

interface FileUploadDropzoneProps {
  isDev: boolean;
  disabled?: boolean;
  onPageReady?: (
    pageNum: number,
    pageCount: number,
    pageText: string,
    pdfLayout: PdfDocumentLayout,
  ) => void;
  onExtractedText: (
    text: string,
    filename: string,
    ocrUsed: boolean,
    pdfLayout?: PdfDocumentLayout | null,
  ) => void;
  onClearFile: () => void;
}

const MAX_FILE_SIZE_BYTES = 10 * 1024 * 1024; // 10 MB
const ACCEPT_ATTR = ".txt,.pdf,.epub,.docx,.jpg,.jpeg,.png,.webp";
const ALLOWED_EXTENSIONS = [
  ".txt",
  ".pdf",
  ".epub",
  ".docx",
  ".jpg",
  ".jpeg",
  ".png",
  ".webp",
];

const LANGUAGES = [
  { code: "eng", label: "English" },
  { code: "tel", label: "Telugu" },
  { code: "hin", label: "Hindi" },
] as const;

const FRIENDLY_READ_ERROR =
  "We couldn't read this file. Try another file or paste the text.";
const FRIENDLY_SIZE_ERROR =
  "This file is too large. Please upload a file under 10 MB.";
const FRIENDLY_TYPE_ERROR =
  "Please choose a .txt, .pdf, .epub, .docx, or image file (.jpg, .jpeg, .png, .webp).";

export function FileUploadDropzone({
  isDev,
  disabled = false,
  onPageReady,
  onExtractedText,
  onClearFile,
}: FileUploadDropzoneProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [lang, setLang] = useState<"eng" | "tel" | "hin">("eng");
  const [filename, setFilename] = useState<string | null>(null);
  const [isExtracting, setIsExtracting] = useState(false);
  const [progress, setProgress] = useState(0);
  const [stage, setStage] = useState("Reading your file...");
  const [error, setError] = useState<string | null>(null);

  async function processFile(file: File) {
    setError(null);

    const lower = file.name.toLowerCase();
    const validExt = ALLOWED_EXTENSIONS.some((ext) => lower.endsWith(ext));
    if (!validExt) {
      setError(FRIENDLY_TYPE_ERROR);
      return;
    }

    if (file.size > MAX_FILE_SIZE_BYTES) {
      setError(FRIENDLY_SIZE_ERROR);
      return;
    }

    setFilename(file.name);
    setIsExtracting(true);
    setProgress(5);
    setStage("Reading your file...");

    const t0 = performance.now();

    try {
      const formData = new FormData();
      formData.append("file", file);
      formData.append("lang", lang);

      const response = await fetch("/api/extract", {
        method: "POST",
        body: formData,
      });

      const contentType = response.headers.get("content-type") ?? "";
      if (!response.ok || !contentType.includes("text/event-stream")) {
        const data = await response.json().catch(() => null);
        console.error("[narria:extract]", response.status, data);
        setError(
          typeof data?.error === "string" ? data.error : FRIENDLY_READ_ERROR,
        );
        setFilename(null);
        return;
      }

      const reader = response.body?.getReader();
      if (!reader) {
        setError(FRIENDLY_READ_ERROR);
        setFilename(null);
        return;
      }

      const decoder = new TextDecoder();
      let buffer = "";

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;

        buffer += decoder.decode(value, { stream: true });
        const events = buffer.split("\n\n");
        buffer = events.pop() ?? "";

        for (const rawEvent of events) {
          const line = rawEvent
            .split("\n")
            .find((l) => l.startsWith("data: "));
          if (!line) continue;

          let payload: Record<string, unknown>;
          try {
            payload = JSON.parse(line.slice(6)) as Record<string, unknown>;
          } catch {
            continue;
          }

          if (payload.type === "progress") {
            const pct = typeof payload.progress === "number" ? payload.progress : 0;
            setProgress(Math.min(99, Math.max(0, Math.round(pct))));
            if (typeof payload.stage === "string") {
              setStage(payload.stage);
            }
          } else if (payload.type === "page_ready") {
            const pageNum = typeof payload.page === "number" ? payload.page : 1;
            const totalPages =
              typeof payload.pageCount === "number" ? payload.pageCount : 1;
            const pageText =
              typeof payload.text === "string" ? payload.text : "";
            const partialLayout = payload.pdfLayout as
              | PdfDocumentLayout
              | undefined;
            if (partialLayout && onPageReady) {
              onPageReady(pageNum, totalPages, pageText, partialLayout);
            }
          } else if (payload.type === "result") {
            const text = typeof payload.text === "string" ? payload.text : "";
            const name =
              typeof payload.filename === "string" ? payload.filename : file.name;
            const pdfLayout =
              (payload.pdfLayout as PdfDocumentLayout | undefined) ?? null;
            setProgress(100);
            setFilename(name);
            onExtractedText(text, name, Boolean(payload.ocrUsed), pdfLayout);

            if (isDev) {
              console.log(
                `[perf] extract "${name}": ${Math.round(performance.now() - t0)}ms (server=${payload.elapsedMs ?? "?"}ms, ocr=${Boolean(payload.ocrUsed)}, pages=${payload.pageCount ?? "n/a"}, fromCache=${Boolean(pdfLayout?.fromCache)})`,
              );
              if (pdfLayout?.pageTimings?.length) {
                console.table(pdfLayout.pageTimings);
              }
            }
          } else if (payload.type === "error") {
            const message =
              typeof payload.message === "string"
                ? payload.message
                : FRIENDLY_READ_ERROR;
            console.error("[narria:extract]", message);
            setError(message);
            setFilename(null);
          }
        }
      }
    } catch (err) {
      console.error("[narria:extract]", err);
      setError(FRIENDLY_READ_ERROR);
      setFilename(null);
    } finally {
      setIsExtracting(false);
    }
  }

  function handleDragOver(event: DragEvent<HTMLDivElement>) {
    event.preventDefault();
    if (!disabled && !isExtracting) {
      setIsDragging(true);
    }
  }

  function handleDragLeave(event: DragEvent<HTMLDivElement>) {
    event.preventDefault();
    setIsDragging(false);
  }

  function handleDrop(event: DragEvent<HTMLDivElement>) {
    event.preventDefault();
    setIsDragging(false);
    if (disabled || isExtracting) return;
    const file = event.dataTransfer.files?.[0];
    if (file) {
      void processFile(file);
    }
  }

  function handleRemove() {
    setFilename(null);
    setProgress(0);
    setError(null);
    if (inputRef.current) {
      inputRef.current.value = "";
    }
    onClearFile();
  }

  return (
    <div className="mb-5 flex flex-col gap-3">
      <div
        onDragOver={handleDragOver}
        onDragLeave={handleDragLeave}
        onDrop={handleDrop}
        onClick={(e) => {
          const target = e.target as HTMLElement;
          if (
            disabled ||
            isExtracting ||
            target.closest("select") ||
            target.closest("label") ||
            target.closest("button")
          ) {
            return;
          }
          inputRef.current?.click();
        }}
        className={`flex cursor-pointer flex-col gap-4 border-b pb-5 transition-colors sm:flex-row sm:items-center sm:justify-between ${
          isDragging
            ? "rounded-2xl border-2 border-dashed border-[#B80D28] bg-[#FDF0F2] px-4 pt-4"
            : "border-[#EDE6E8]"
        }`}
      >
        <input
          ref={inputRef}
          type="file"
          accept={ACCEPT_ATTR}
          disabled={disabled || isExtracting}
          onChange={(e) => {
            const file = e.target.files?.[0];
            if (file) {
              void processFile(file);
            }
          }}
          className="hidden"
        />

        <div className="flex min-w-0 items-center gap-4">
          <button
            type="button"
            onClick={() => inputRef.current?.click()}
            disabled={disabled || isExtracting}
            aria-label="Upload file"
            className="flex h-14 w-14 shrink-0 touch-manipulation items-center justify-center rounded-full border border-[#F4CBD2] bg-[#FDF0F2] text-[#B80D28] transition-all hover:scale-105 hover:bg-[#FCE2E6] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#B80D28]/40 disabled:cursor-not-allowed disabled:opacity-60"
          >
            <svg
              viewBox="0 0 24 24"
              fill="none"
              className="h-6 w-6"
              stroke="currentColor"
              strokeWidth="1.9"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <path d="M7 18a4.5 4.5 0 0 1-.8-8.93A5.5 5.5 0 0 1 17 8.5a4 4 0 0 1 .5 7.97" />
              <path d="M12 12v8m0-8-3 3m3-3 3 3" />
            </svg>
          </button>

          {filename ? (
            <div className="flex min-w-0 flex-wrap items-center gap-2">
              <div className="flex min-w-0 items-center gap-2 rounded-full border border-[#F4CBD2] bg-[#FDF0F2] px-3.5 py-1.5">
                <span className="truncate text-sm font-bold text-[#140D10]">
                  {filename}
                </span>
                {!isExtracting && (
                  <button
                    type="button"
                    onClick={handleRemove}
                    aria-label={`Remove ${filename}`}
                    className="flex h-6 w-6 shrink-0 touch-manipulation items-center justify-center rounded-full text-base text-[#665B5F] transition-colors hover:bg-white hover:text-[#B80D28]"
                  >
                    ×
                  </button>
                )}
              </div>
            </div>
          ) : (
            <div className="min-w-0">
              <p className="text-base font-bold leading-tight text-[#140D10]">
                Upload file
              </p>
              <p className="mt-1 text-sm leading-snug text-[#665B5F]">
                Drag &amp; drop or click to upload
              </p>
              <p className="text-xs leading-snug text-[#7C7175]">
                (txt, pdf, epub, docx, or image · max 10 MB)
              </p>
            </div>
          )}
        </div>

        {/* Language selector pill with globe icon */}
        <div className="flex shrink-0 items-center gap-2.5">
          <label
            htmlFor="ocr-lang"
            className="text-sm font-bold text-[#140D10]"
          >
            Language:
          </label>
          <div className="relative flex items-center">
            <svg
              viewBox="0 0 24 24"
              fill="none"
              className="pointer-events-none absolute left-3.5 h-4 w-4 text-[#140D10]"
              stroke="currentColor"
              strokeWidth="1.9"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <circle cx="12" cy="12" r="9" />
              <path d="M3 12h18M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18" />
            </svg>
            <select
              id="ocr-lang"
              value={lang}
              disabled={disabled || isExtracting}
              onChange={(e) => setLang(e.target.value as "eng" | "tel" | "hin")}
              className="min-h-[44px] cursor-pointer appearance-none rounded-full border border-[#DDD4D7] bg-white pl-10 pr-9 text-sm font-bold text-[#140D10] shadow-xs transition-colors hover:border-[#B80D28] focus:border-[#B80D28] focus:outline-none focus:ring-2 focus:ring-[#B80D28]/20 disabled:opacity-60"
            >
              {LANGUAGES.map((item) => (
                <option key={item.code} value={item.code}>
                  {item.label}
                </option>
              ))}
            </select>
            <svg
              viewBox="0 0 24 24"
              fill="none"
              className="pointer-events-none absolute right-3 h-4 w-4 text-[#665B5F]"
              stroke="currentColor"
              strokeWidth="2.2"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <path d="m6 9 6 6 6-6" />
            </svg>
          </div>
        </div>
      </div>

      {isExtracting && (
        <div className="flex flex-col gap-2 rounded-2xl bg-[#FDF0F2] px-4 py-3.5">
          <div className="flex items-center justify-between text-sm font-bold text-[#140D10]">
            <span>{stage}</span>
            <span className="font-mono text-xs tabular-nums text-[#B80D28]">
              {progress}%
            </span>
          </div>
          <div className="h-2 w-full overflow-hidden rounded-full bg-white">
            <div
              className="progress-brand h-full rounded-full transition-all duration-200"
              style={{ width: `${progress}%` }}
            />
          </div>
        </div>
      )}

      {error && (
        <p role="alert" className="px-1 text-sm font-bold text-[#B91C1C]">
          {error}
        </p>
      )}
    </div>
  );
}
