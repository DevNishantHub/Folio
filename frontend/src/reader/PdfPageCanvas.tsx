import React, { useEffect, useRef, useState } from 'react';
import { TextLayer, type PDFDocumentProxy, type RenderTask } from 'pdfjs-dist';
import { isCancelledRenderError } from './pdfEngine';
import { rotateRect } from '../lib/geometry';
import type { Highlight } from '../types';

// Stay safely under iOS Safari's 16,777,216 px (4096x4096) hard canvas cap so
// zooming in on Retina phones never blanks out or crashes the WebKit tab.
const MAX_CANVAS_PIXELS = 12_582_912; // ~12 MP
const MAX_CANVAS_DIMENSION = 4096;
const RENDER_DEBOUNCE_MS = 140;

function releaseCanvas(canvas: HTMLCanvasElement | null) {
  if (!canvas) return;
  canvas.width = 1;
  canvas.height = 1;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.clearRect(0, 0, 1, 1);
  }
  canvas.width = 0;
  canvas.height = 0;
}

interface PdfPageCanvasProps {
  doc: PDFDocumentProxy;
  pageNumber: number;
  targetWidth: number;
  aspectRatio: number; // width / height (already accounting for rotationOffset!)
  rotationOffset?: number; // additional rotation in degrees: 0 | 90 | 180 | 270
  active: boolean; // When false, releases canvas backing memory!
  onPageSize?: (pageNumber: number, width: number, height: number) => void;
  className?: string;
  highlights?: Highlight[];
}

/**
 * Flicker-free, double-buffered PDF page renderer optimized for mobile:
 * - Never clears the visible canvas before the replacement bitmap finishes drawing.
 * - Renders to a detached offscreen scratch canvas after a short debounce, then swaps
 *   atomically via a single drawImage() call and frees the scratch buffer immediately.
 * - Enforces iOS Safari max canvas dimension & area limits (falls back cleanly to CSS
 *   upscaling of the sharp 12 MP bitmap instead of producing a blank white page).
 * - Uses explicit fixed width/height to prevent layout shifts during scrolling or zoom.
 */
export const PdfPageCanvas = React.memo(function PdfPageCanvas({
  doc,
  pageNumber,
  targetWidth,
  aspectRatio,
  rotationOffset = 0,
  active,
  onPageSize,
  className = '',
  highlights,
}: PdfPageCanvasProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const textLayerRef = useRef<HTMLDivElement | null>(null);
  const hasBitmapRef = useRef(false);
  const lastRenderedWidthRef = useRef(0);
  const lastRenderedRotationRef = useRef(0);
  const [hasBitmap, setHasBitmap] = useState(false);
  const [failed, setFailed] = useState(false);
  const [retryKey, setRetryKey] = useState(0);

  const normalizedRot = ((rotationOffset % 360) + 360) % 360;
  const safeWidth = Math.max(120, Math.floor(targetWidth));
  const safeHeight = Math.max(120, Math.round(safeWidth / Math.max(0.2, aspectRatio)));

  useEffect(() => {
    const visibleCanvas = canvasRef.current;

    if (!active) {
      if (hasBitmapRef.current) {
        releaseCanvas(visibleCanvas);
        if (textLayerRef.current) textLayerRef.current.innerHTML = '';
        hasBitmapRef.current = false;
        lastRenderedWidthRef.current = 0;
        lastRenderedRotationRef.current = 0;
        setHasBitmap(false);
      }
      return;
    }

    // Avoid redundant re-renders for tiny 1-2px fluctuations (e.g. mobile URL bar jitter).
    if (
      hasBitmapRef.current &&
      retryKey === 0 &&
      lastRenderedRotationRef.current === normalizedRot &&
      Math.abs(lastRenderedWidthRef.current - safeWidth) < 4
    ) {
      return;
    }

    let cancelled = false;
    let renderTask: RenderTask | null = null;
    let textLayerTask: TextLayer | null = null;
    let scratchCanvas: HTMLCanvasElement | null = null;
    let timerId: number | null = null;

    // Immediate paint on first load or rotation change; debounce rapid zoom/resize updates.
    const delay = hasBitmapRef.current && lastRenderedRotationRef.current === normalizedRot
      ? RENDER_DEBOUNCE_MS
      : 0;

    const run = async () => {
      setFailed(false);
      try {
        const loadedPage = await doc.getPage(pageNumber);
        if (cancelled) return;

        // Report natural unrotated dimensions so parent can apply any rotation cleanly.
        const naturalViewport = loadedPage.getViewport({ scale: 1 });
        onPageSize?.(pageNumber, naturalViewport.width, naturalViewport.height);

        const targetRotation = (loadedPage.rotate + normalizedRot) % 360;
        const baseViewport = loadedPage.getViewport({ scale: 1, rotation: targetRotation });

        const cssScale = safeWidth / Math.max(1, baseViewport.width);
        const rawDpr = Math.min(window.devicePixelRatio || 1, 2);

        // Compute target bitmap dimensions clamped to WebKit/iOS safe ceilings.
        let renderScale = cssScale * rawDpr;
        let outW = Math.floor(baseViewport.width * renderScale);
        let outH = Math.floor(baseViewport.height * renderScale);

        const area = outW * outH;
        if (area > MAX_CANVAS_PIXELS) {
          const factor = Math.sqrt(MAX_CANVAS_PIXELS / area);
          renderScale *= factor;
          outW = Math.floor(baseViewport.width * renderScale);
          outH = Math.floor(baseViewport.height * renderScale);
        }
        const maxSide = Math.max(outW, outH);
        if (maxSide > MAX_CANVAS_DIMENSION) {
          const factor = MAX_CANVAS_DIMENSION / maxSide;
          renderScale *= factor;
          outW = Math.floor(baseViewport.width * renderScale);
          outH = Math.floor(baseViewport.height * renderScale);
        }

        outW = Math.max(1, outW);
        outH = Math.max(1, outH);

        const viewport = loadedPage.getViewport({ scale: renderScale, rotation: targetRotation });

        scratchCanvas = document.createElement('canvas');
        scratchCanvas.width = outW;
        scratchCanvas.height = outH;
        const sCtx = scratchCanvas.getContext('2d', { alpha: false });
        if (!sCtx) {
          throw new Error('Could not initialize offscreen canvas context');
        }

        sCtx.fillStyle = '#FFFFFF';
        sCtx.fillRect(0, 0, outW, outH);

        renderTask = loadedPage.render({ canvasContext: sCtx, viewport });
        await renderTask.promise;

        if (cancelled) return;

        // Atomic single-frame swap onto the persistent visible canvas (zero flash!).
        const target = canvasRef.current;
        if (target && scratchCanvas) {
          target.width = outW;
          target.height = outH;
          const vCtx = target.getContext('2d', { alpha: false });
          if (vCtx) {
            vCtx.drawImage(scratchCanvas, 0, 0);
          }
          hasBitmapRef.current = true;
          lastRenderedWidthRef.current = safeWidth;
          lastRenderedRotationRef.current = normalizedRot;
          setHasBitmap(true);
        }

        // Render PDF.js TextLayer aligned pixel-for-pixel above canvas for text selection & copy.
        const tlContainer = textLayerRef.current;
        if (tlContainer && !cancelled) {
          const textViewport = loadedPage.getViewport({ scale: cssScale, rotation: targetRotation });
          tlContainer.innerHTML = '';
          tlContainer.style.setProperty('--scale-factor', String(cssScale));
          textLayerTask = new TextLayer({
            textContentSource: loadedPage.streamTextContent(),
            container: tlContainer,
            viewport: textViewport,
          });
          await textLayerTask.render();
        }
      } catch (err) {
        if (!cancelled && !isCancelledRenderError(err)) {
          // Only show the error overlay if we have no usable bitmap to display.
          if (!hasBitmapRef.current) {
            setFailed(true);
          }
        }
      } finally {
        releaseCanvas(scratchCanvas);
        scratchCanvas = null;
      }
    };

    if (delay > 0) {
      timerId = window.setTimeout(() => {
        if (!cancelled) void run();
      }, delay);
    } else {
      void run();
    }

    return () => {
      cancelled = true;
      if (timerId !== null) {
        window.clearTimeout(timerId);
      }
      if (renderTask) {
        try {
          renderTask.cancel();
        } catch {
          // ignore
        }
      }
      if (textLayerTask) {
        try {
          textLayerTask.cancel();
        } catch {
          // ignore
        }
      }
      releaseCanvas(scratchCanvas);
      scratchCanvas = null;
    };
  }, [doc, pageNumber, safeWidth, normalizedRot, active, retryKey, onPageSize]);

  // Ensure backing store memory is freed cleanly when component unmounts.
  useEffect(() => {
    const canvas = canvasRef.current;
    const tl = textLayerRef.current;
    return () => {
      releaseCanvas(canvas);
      if (tl) tl.innerHTML = '';
      hasBitmapRef.current = false;
    };
  }, []);

  return (
    <div
      data-pdf-page={pageNumber}
      className={`relative bg-white shrink-0 overflow-hidden ${className}`}
      style={{
        width: `${safeWidth}px`,
        height: `${safeHeight}px`,
      }}
    >
      {/* Always scaled to fill the page box seamlessly so old pixels stay visible during zoom */}
      <canvas
        ref={canvasRef}
        className="pdf-canvas w-full h-full pointer-events-none"
        style={{ opacity: hasBitmap ? 1 : 0 }}
      />

      {highlights?.flatMap((h) =>
        h.rects.map((rect, i) => {
          const r = rotateRect(rect, normalizedRot);
          return (
            <div
              key={`${h.id}-${i}`}
              className="absolute pointer-events-none bg-neutral-500/35"
              style={{ left: `${r.x * 100}%`, top: `${r.y * 100}%`, width: `${r.w * 100}%`, height: `${r.h * 100}%` }}
            />
          );
        })
      )}

      {/* Transparent aligned text runs for desktop drag-select & mobile long-press copy */}
      <div ref={textLayerRef} className="textLayer" />

      {!hasBitmap && !failed && (
        <div
          className="absolute inset-0 z-10 flex items-center justify-center bg-surface text-[11px] text-fg-muted"
          aria-hidden="true"
        >
          {active ? `Page ${pageNumber}` : ''}
        </div>
      )}

      {failed && (
        <div className="absolute inset-0 z-10 flex flex-col items-center justify-center gap-2 bg-surface p-4 text-center">
          <span className="text-xs text-fg-secondary">Failed to render page {pageNumber}</span>
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              setRetryKey((k) => k + 1);
            }}
            className="btn-secondary text-xs px-3 py-1.5 min-h-[36px]"
          >
            Retry
          </button>
        </div>
      )}
    </div>
  );
});
