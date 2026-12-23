"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { estimateWordTimings, findActiveWordIndex } from "@/lib/pdf-align";
import type {
  PdfDocumentLayout,
  PdfWordBox,
  SpokenLine,
} from "@/types/narration";

interface PdfPageReaderProps {
  layout: PdfDocumentLayout;
  lines: SpokenLine[];
  activeLineId: number | null;
  currentTimeMs: number;
  autoScroll: boolean;
  returnSignal?: number;
  turningPageNumber?: number | null;
  preparingPageNumber?: number | null;
  onJumpToLine: (line: SpokenLine) => void;
  onVisiblePageChange?: (pageNum: number) => void;
  onSavePageText?: (pageNum: number, editedText: string) => void;
  onProgrammaticScroll?: () => void;
}

export function PdfPageReader({
  layout,
  lines,
  activeLineId,
  currentTimeMs,
  autoScroll,
  returnSignal = 0,
  turningPageNumber = null,
  preparingPageNumber = null,
  onJumpToLine,
  onVisiblePageChange,
  onSavePageText,
  onProgrammaticScroll,
}: PdfPageReaderProps) {
  const pageRefs = useRef<Map<number, HTMLDivElement>>(new Map());
  const anchorRefs = useRef<Map<number, HTMLDivElement>>(new Map());
  const [editingPage, setEditingPage] = useState<number | null>(null);
  const [draftText, setDraftText] = useState("");

  const activeIndex = useMemo(
    () => (activeLineId === null ? -1 : lines.findIndex((l) => l.id === activeLineId)),
    [lines, activeLineId],
  );

  const activeLine = activeIndex >= 0 ? lines[activeIndex] : null;

  const activeWordIndex = useMemo(() => {
    if (!activeLine) return -1;
    const timings = estimateWordTimings(
      activeLine.text,
      activeLine.start_time,
      activeLine.end_time,
    );
    return findActiveWordIndex(timings, currentTimeMs);
  }, [activeLine, currentTimeMs]);

  // Organize mapped line regions per page for fast rendering & dimming.
  const lineRegionsByPage = useMemo(() => {
    const map = new Map<
      number,
      Array<{
        line: SpokenLine;
        lineIndex: number;
        boxes: Array<{ x: number; y: number; w: number; h: number }>;
        union: { x: number; y: number; w: number; h: number };
        words: PdfWordBox[];
        wordOffset: number;
      }>
    >();

    lines.forEach((line, lineIndex) => {
      if (!line.highlight || line.highlight.length === 0) return;
      let offset = 0;
      for (const mapping of line.highlight) {
        const list = map.get(mapping.page) ?? [];
        const pageWords = mapping.words ?? [];
        list.push({
          line,
          lineIndex,
          boxes: mapping.boxes,
          union: mapping.union,
          words: pageWords,
          wordOffset: offset,
        });
        offset += pageWords.length;
        map.set(mapping.page, list);
      }
    });

    return map;
  }, [lines]);

  // Smoothly auto-scroll so the active line stays centered and advances to the next page.
  useEffect(() => {
    if (!autoScroll || activeLineId === null) return;
    const prefersReduced =
      typeof window !== "undefined" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    onProgrammaticScroll?.();
    const anchor = anchorRefs.current.get(activeLineId);
    if (anchor) {
      anchor.scrollIntoView({
        behavior: prefersReduced ? "auto" : "smooth",
        block: "center",
      });
      return;
    }
    const line = lines.find((l) => l.id === activeLineId);
    if (line?.page) {
      const pageEl = pageRefs.current.get(line.page);
      pageEl?.scrollIntoView({
        behavior: prefersReduced ? "auto" : "smooth",
        block: "start",
      });
    }
  }, [activeLineId, autoScroll, lines, onProgrammaticScroll, returnSignal]);

  // Report visible page as the reader scrolls manually.
  useEffect(() => {
    if (!onVisiblePageChange || layout.pages.length === 0) return;
    const observer = new IntersectionObserver(
      (entries) => {
        let bestPage: number | null = null;
        let bestRatio = 0;
        for (const entry of entries) {
          if (entry.isIntersecting && entry.intersectionRatio > bestRatio) {
            const p = Number(
              (entry.target as HTMLElement).dataset.pageNumber ?? "0",
            );
            if (p > 0) {
              bestRatio = entry.intersectionRatio;
              bestPage = p;
            }
          }
        }
        if (bestPage !== null) onVisiblePageChange(bestPage);
      },
      { threshold: [0.2, 0.45, 0.7] },
    );

    for (const el of pageRefs.current.values()) {
      observer.observe(el);
    }
    return () => observer.disconnect();
  }, [layout.pages.length, onVisiblePageChange]);

  return (
    <div className="flex flex-col items-center gap-6 sm:gap-8">
      {preparingPageNumber !== null && (
        <div
          role="status"
          className="inline-flex items-center gap-2 rounded-full border border-[var(--color-border-strong)] bg-[var(--color-surface)] px-4 py-2 text-xs font-bold text-[var(--color-primary)] shadow-sm"
        >
          <span className="h-2.5 w-2.5 animate-spin rounded-full border-2 border-[var(--color-primary)]/30 border-t-[var(--color-primary)]" />
          <span>Preparing page {preparingPageNumber}...</span>
        </div>
      )}

      {layout.pages.map((pageAsset) => {
        const regions = lineRegionsByPage.get(pageAsset.page) ?? [];
        const activeRegion =
          activeLineId !== null
            ? regions.find((r) => r.line.id === activeLineId) ?? null
            : null;
        const primaryActiveBox = activeRegion?.boxes[0] ?? null;

        // Locate the active word box on this page for smooth word-by-word highlight.
        let activeWordBox: PdfWordBox | null = null;
        if (activeRegion && activeRegion.words.length > 0 && activeWordIndex >= 0) {
          const localWordIdx = activeWordIndex - activeRegion.wordOffset;
          if (localWordIdx >= 0 && localWordIdx < activeRegion.words.length) {
            activeWordBox = activeRegion.words[localWordIdx];
          }
        }

        const isEditingThisPage = editingPage === pageAsset.page;
        const isTurningHere = turningPageNumber === pageAsset.page;
        const aspectRatio =
          pageAsset.width > 0 && pageAsset.height > 0
            ? `${pageAsset.width} / ${pageAsset.height}`
            : "612 / 792";

        return (
          <div
            key={pageAsset.page}
            className="flex w-full max-w-[780px] flex-col gap-2.5"
          >
            {/* Low OCR confidence warning + editable text panel */}
            {pageAsset.lowConfidence && (
              <div className="rounded-[20px] border border-[#F4CBD2] bg-[#FDF0F2] px-4 py-3 text-xs text-[#881337]">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-bold">
                    This page is hard to read. You can fix the text
                  </span>
                  {onSavePageText && (
                    <button
                      type="button"
                      onClick={() => {
                        if (isEditingThisPage) {
                          setEditingPage(null);
                        } else {
                          const existing =
                            pageAsset.text ??
                            lines
                              .filter((l) => l.page === pageAsset.page)
                              .map((l) => l.text)
                              .join(" ");
                          setDraftText(existing);
                          setEditingPage(pageAsset.page);
                        }
                      }}
                      className="rounded-full border border-[#F4CBD2] bg-white px-3.5 py-1.5 text-xs font-bold text-[#881337] hover:bg-[#FCE2E6]"
                    >
                      {isEditingThisPage ? "Close editor" : "Edit text"}
                    </button>
                  )}
                </div>

                {isEditingThisPage && onSavePageText && (
                  <div className="mt-3 flex flex-col gap-2">
                    <textarea
                      rows={5}
                      value={draftText}
                      onChange={(e) => setDraftText(e.target.value)}
                      className="w-full rounded-2xl border border-[#F4CBD2] bg-white px-3.5 py-2.5 text-sm leading-relaxed text-[#140D10] focus:border-[#B80D28] focus:outline-none"
                    />
                    <div className="flex justify-end gap-2">
                      <button
                        type="button"
                        onClick={() => setEditingPage(null)}
                        className="rounded-full px-3.5 py-1.5 text-xs font-bold text-[#881337] hover:bg-[#FCE2E6]"
                      >
                        Cancel
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          onSavePageText(pageAsset.page, draftText);
                          setEditingPage(null);
                        }}
                        className="btn-brand px-4 py-1.5 text-xs"
                      >
                        Save text
                      </button>
                    </div>
                  </div>
                )}
              </div>
            )}

            <div
              data-page-number={pageAsset.page}
              ref={(node) => {
                if (node) pageRefs.current.set(pageAsset.page, node);
                else pageRefs.current.delete(pageAsset.page);
              }}
              style={{ aspectRatio }}
              className={`relative w-full overflow-hidden rounded-[22px] border border-[var(--color-border)] bg-white shadow-[var(--shadow-card)] ${
                isTurningHere ? "animate-page-turn" : ""
              }`}
            >
              {/* Rendered PDF page or photo (allows native pinch-to-zoom on mobile) */}
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={pageAsset.imageUrl}
                alt={`Page ${pageAsset.page} of ${layout.pageCount}`}
                draggable={false}
                className="block h-full w-full select-none object-contain"
              />

              {/* Smooth animated translucent crimson line highlight */}
              {primaryActiveBox && (
                <div
                  aria-hidden="true"
                  className="pointer-events-none absolute rounded-[5px] border-l-[3px] border-[#B80D28] bg-[#E11D38]/14 transition-all duration-300 ease-out motion-reduce:transition-none"
                  style={{
                    left: `${primaryActiveBox.x}%`,
                    top: `${primaryActiveBox.y}%`,
                    width: `${primaryActiveBox.w}%`,
                    height: `${primaryActiveBox.h}%`,
                  }}
                />
              )}

              {/* Additional visual-row highlights when the active line wraps across multiple rows */}
              {activeRegion?.boxes.slice(1).map((box, bIdx) => (
                <div
                  key={`extra-${activeRegion.line.id}-${bIdx}`}
                  aria-hidden="true"
                  className="pointer-events-none absolute rounded-[5px] bg-[#E11D38]/14 transition-opacity duration-300 ease-out motion-reduce:transition-none"
                  style={{
                    left: `${box.x}%`,
                    top: `${box.y}%`,
                    width: `${box.w}%`,
                    height: `${box.h}%`,
                  }}
                />
              ))}

              {/* Smoothly gliding word-by-word highlight (soft crimson glow + underline) */}
              {activeWordBox && (
                <div
                  aria-hidden="true"
                  className="pointer-events-none absolute rounded-[4px] border-b-[2px] border-[#B80D28] bg-[#E11D38]/22 shadow-[0_0_10px_rgba(200,16,46,0.35)] transition-all duration-150 ease-out motion-reduce:transition-none"
                  style={{
                    left: `${Math.max(0, activeWordBox.x - 0.18)}%`,
                    top: `${Math.max(0, activeWordBox.y - 0.08)}%`,
                    width: `${Math.min(100, activeWordBox.w + 0.36)}%`,
                    height: `${Math.min(100, activeWordBox.h + 0.16)}%`,
                  }}
                />
              )}

              {/* Invisible scroll anchor for active line */}
              {activeRegion && (
                <div
                  ref={(node) => {
                    if (node) anchorRefs.current.set(activeRegion.line.id, node);
                    else anchorRefs.current.delete(activeRegion.line.id);
                  }}
                  aria-hidden="true"
                  className="pointer-events-none absolute"
                  style={{
                    left: `${activeRegion.union.x}%`,
                    top: `${activeRegion.union.y}%`,
                    width: `${activeRegion.union.w}%`,
                    height: `${activeRegion.union.h}%`,
                  }}
                />
              )}

              {/* Already-read dimming overlays + clickable hit areas per line */}
              {regions.map(({ line, lineIndex, boxes }) => {
                const isActive = line.id === activeLineId;
                const isRead = activeIndex !== -1 && lineIndex < activeIndex;

                return boxes.map((box, bIdx) => (
                  <button
                    key={`hit-${pageAsset.page}-${line.id}-${bIdx}`}
                    type="button"
                    onClick={() => onJumpToLine(line)}
                    aria-label={`Jump to line: ${line.text.slice(0, 60)}`}
                    aria-current={isActive && bIdx === 0 ? "true" : undefined}
                    title={`${line.speaker} · ${line.emotion}`}
                    className={`absolute cursor-pointer rounded-[4px] transition-colors duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#B80D28]/60 ${
                      isRead
                        ? "bg-white/48 hover:bg-[#E11D38]/10"
                        : isActive
                          ? "bg-transparent"
                          : "bg-transparent hover:bg-[#E11D38]/10"
                    }`}
                    style={{
                      left: `${box.x}%`,
                      top: `${box.y}%`,
                      width: `${box.w}%`,
                      height: `${box.h}%`,
                    }}
                  />
                ));
              })}

              {/* Subtle page footer badge */}
              <div className="pointer-events-none absolute bottom-3 right-3 rounded-full bg-white/90 px-3 py-1 font-mono text-[11px] font-bold text-[#6B6785] shadow-sm backdrop-blur-sm">
                {pageAsset.page} / {layout.pageCount}
              </div>
            </div>
          </div>
        );
      })}
    </div>
  );
}
