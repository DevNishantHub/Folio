import { useEffect, useState } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';

interface Props {
  toolbarVisible: boolean;
  numPages: number;
  currentPage: number;
  displayPage: number;
  pct: number;
  scrubPreview: number | null;
  setScrubPreview: (page: number | null) => void;
  pageInputOpen: boolean;
  setPageInputOpen: (open: boolean) => void;
  goToPage: (page: number) => void;
  stepPage: (dir: -1 | 1) => void;
}

export function ReaderBottomBar({
  toolbarVisible,
  numPages,
  currentPage,
  displayPage,
  pct,
  scrubPreview,
  setScrubPreview,
  pageInputOpen,
  setPageInputOpen,
  goToPage,
  stepPage,
}: Props) {
  const [pageInput, setPageInput] = useState(String(currentPage));
  useEffect(() => {
    setPageInput(String(currentPage));
  }, [currentPage]);

  return (
        <footer
          className={`absolute bottom-0 left-0 right-0 z-30 bg-bg/95 backdrop-blur-sm border-t border-border pb-safe transition-all duration-200 ${
            toolbarVisible
              ? 'opacity-100 translate-y-0'
              : 'opacity-0 translate-y-full pointer-events-none'
          }`}
        >
          {/* Custom scrubber row with floating preview bubble while dragging */}
          {numPages > 1 && (
            <div className="relative px-4 pt-2.5">
              {scrubPreview !== null && (
                <div className="absolute -top-8 left-1/2 -translate-x-1/2 bg-btn-primary-bg text-btn-primary-fg text-[11px] font-medium tabular-nums px-2.5 py-1 rounded-sm pointer-events-none">
                  Page {scrubPreview} · {pct}%
                </div>
              )}
              <input
                type="range"
                min={1}
                max={numPages}
                value={displayPage}
                onChange={(e) => setScrubPreview(Number(e.target.value))}
                onPointerUp={() => {
                  if (scrubPreview !== null) {
                    goToPage(scrubPreview);
                    setScrubPreview(null);
                  }
                }}
                onTouchEnd={() => {
                  if (scrubPreview !== null) {
                    goToPage(scrubPreview);
                    setScrubPreview(null);
                  }
                }}
                onKeyUp={(e) => {
                  if (scrubPreview !== null && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) {
                    goToPage(scrubPreview);
                    setScrubPreview(null);
                  }
                }}
                className="mono-slider"
                aria-label="Scrub to page"
              />
            </div>
          )}

          {/* Symmetric navigation controls */}
          <div className="h-12 px-2 sm:px-4 flex items-center justify-between gap-2 text-xs">
            <button
              type="button"
              onClick={() => stepPage(-1)}
              disabled={currentPage <= 1}
              className="btn-icon min-w-[44px] min-h-[44px]"
              aria-label="Previous page"
            >
              <ChevronLeft className="w-5 h-5" strokeWidth={1.65} />
            </button>

            {pageInputOpen ? (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  const parsed = parseInt(pageInput, 10);
                  if (Number.isFinite(parsed)) goToPage(parsed);
                  setPageInputOpen(false);
                }}
                className="flex items-center gap-2"
              >
                <input
                  type="text"
                  inputMode="numeric"
                  autoFocus
                  value={pageInput}
                  onChange={(e) => setPageInput(e.target.value)}
                  onBlur={() => {
                    setPageInput(String(currentPage));
                    setPageInputOpen(false);
                  }}
                  className="w-16 text-center bg-bg border border-border-strong rounded-sm py-1.5 text-xs tabular-nums focus:outline-none"
                  aria-label="Jump to page number"
                />
                <span className="text-fg-muted tabular-nums">of {numPages || '—'}</span>
              </form>
            ) : (
              <button
                type="button"
                onClick={() => {
                  setPageInput(String(currentPage));
                  setPageInputOpen(true);
                }}
                className="px-3 py-1.5 min-h-[36px] rounded-sm text-xs text-fg hover:bg-surface-muted transition-colors tabular-nums"
                title="Click to jump to a page"
              >
                <span className="font-medium">{displayPage}</span>
                <span className="text-fg-muted"> / {numPages || '—'}</span>
                <span className="text-fg-muted ml-2">{pct}%</span>
              </button>
            )}

            <button
              type="button"
              onClick={() => stepPage(1)}
              disabled={!numPages || currentPage >= numPages}
              className="btn-icon min-w-[44px] min-h-[44px]"
              aria-label="Next page"
            >
              <ChevronRight className="w-5 h-5" strokeWidth={1.65} />
            </button>
          </div>
        </footer>
  );
}
