import React, { useEffect, useRef, useState } from 'react';
import type { PDFDocumentProxy, RenderTask } from 'pdfjs-dist';
import { isCancelledRenderError } from './pdfEngine';

interface PdfPageCanvasProps {
  doc: PDFDocumentProxy;
  pageNumber: number;
  targetWidth: number;
  aspectRatio: number; // width / height fallback before page loads
  active: boolean; // When false, releases canvas backing memory!
  onPageSize?: (pageNumber: number, width: number, height: number) => void;
  className?: string;
}

/**
 * Renders a single PDF page onto a <canvas> with strict lifecycle management:
 * - Cancels obsolete render tasks when zooming/scrolling rapidly.
 * - Caps devicePixelRatio to keep mobile memory footprint low.
 * - Releases canvas memory (width=0, height=0) when off-screen in continuous mode.
 * - Displays an unobtrusive retry state if rendering fails.
 */
export const PdfPageCanvas = React.memo(function PdfPageCanvas({
  doc,
  pageNumber,
  targetWidth,
  aspectRatio,
  active,
  onPageSize,
  className = '',
}: PdfPageCanvasProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [rendered, setRendered] = useState(false);
  const [failed, setFailed] = useState(false);
  const [retryKey, setRetryKey] = useState(0);

  const safeWidth = Math.max(120, Math.floor(targetWidth));
  const estimatedHeight = Math.max(120, Math.round(safeWidth / Math.max(0.2, aspectRatio)));

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!active) {
      if (canvas) {
        canvas.width = 0;
        canvas.height = 0;
      }
      setRendered(false);
      return;
    }

    let cancelled = false;
    let renderTask: RenderTask | null = null;
    let loadedPage: Awaited<ReturnType<PDFDocumentProxy['getPage']>> | null = null;

    const run = async () => {
      setFailed(false);
      try {
        loadedPage = await doc.getPage(pageNumber);
        if (cancelled) return;

        const baseViewport = loadedPage.getViewport({ scale: 1 });
        onPageSize?.(pageNumber, baseViewport.width, baseViewport.height);

        const cssScale = safeWidth / Math.max(1, baseViewport.width);
        // Cap pixel ratio at 2 to prevent huge canvas memory spikes on high-DPI phones.
        const dpr = Math.min(window.devicePixelRatio || 1, 2);
        const viewport = loadedPage.getViewport({ scale: cssScale * dpr });

        const targetCanvas = canvasRef.current;
        if (!targetCanvas || cancelled) return;

        targetCanvas.width = Math.max(1, Math.floor(viewport.width));
        targetCanvas.height = Math.max(1, Math.floor(viewport.height));
        targetCanvas.style.width = `${safeWidth}px`;
        targetCanvas.style.height = `${Math.round(baseViewport.height * cssScale)}px`;

        const ctx = targetCanvas.getContext('2d', { alpha: false });
        if (!ctx) return;

        ctx.fillStyle = '#FFFFFF';
        ctx.fillRect(0, 0, targetCanvas.width, targetCanvas.height);

        renderTask = loadedPage.render({ canvasContext: ctx, viewport });
        await renderTask.promise;

        if (!cancelled) {
          setRendered(true);
        }
      } catch (err) {
        if (!cancelled && !isCancelledRenderError(err)) {
          setFailed(true);
        }
      } finally {
        loadedPage?.cleanup();
      }
    };

    run();

    return () => {
      cancelled = true;
      if (renderTask) {
        try {
          renderTask.cancel();
        } catch {
          // ignore
        }
      }
    };
  }, [doc, pageNumber, safeWidth, active, retryKey, onPageSize]);

  return (
    <div
      className={`relative bg-white shrink-0 select-none ${className}`}
      style={{
        width: `${safeWidth}px`,
        minHeight: rendered ? undefined : `${estimatedHeight}px`,
      }}
    >
      <canvas ref={canvasRef} className="pdf-canvas" />

      {!rendered && !failed && (
        <div
          className="absolute inset-0 flex items-center justify-center bg-surface text-[11px] text-fg-muted border border-border"
          aria-hidden="true"
        >
          {active ? `Page ${pageNumber}` : ''}
        </div>
      )}

      {failed && (
        <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-surface border border-border p-4 text-center">
          <span className="text-xs text-fg-secondary">Failed to render page {pageNumber}</span>
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              setRetryKey((k) => k + 1);
            }}
            className="btn-secondary text-xs px-3 py-1.5 min-h-[34px]"
          >
            Retry
          </button>
        </div>
      )}
    </div>
  );
});
