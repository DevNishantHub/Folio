import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { Loader2 } from 'lucide-react';
import { api } from '../services/api';
import { clamp } from '../lib/format';
import { PdfPageCanvas } from '../reader/PdfPageCanvas';
import { ReaderSidebar, type SidebarTab } from '../reader/ReaderSidebar';
import { ReaderTopBar } from '../reader/ReaderTopBar';
import { ReaderBottomBar } from '../reader/ReaderBottomBar';
import { usePdfDocument } from '../reader/usePdfDocument';
import { useReadingProgress } from '../reader/useReadingProgress';
import { useHighlights } from '../reader/useHighlights';
import { useAnnotations } from '../reader/useAnnotations';
import { useZoomGestures, type FitMode } from '../reader/useZoomGestures';
import type { ReaderLayout, ThemeMode } from '../types';

interface ReaderPageProps {
  theme: ThemeMode;
  onSetTheme: (theme: ThemeMode) => void;
  invertPdfInDark: boolean;
  onToggleInvertPdf: () => void;
}

const SIDEBAR_WIDTH_KEY = 'folio_sidebar_width';
const LAYOUT_KEY = 'folio_reader_layout';

/** Remounts per book so no state leaks from one book into another. */
export function ReaderPage(props: ReaderPageProps) {
  const { bookId } = useParams<{ bookId: string }>();
  return <Reader key={bookId} {...props} />;
}

function Reader({
  theme,
  onSetTheme,
  invertPdfInDark,
  onToggleInvertPdf,
}: ReaderPageProps) {
  const { bookId } = useParams<{ bookId: string }>();
  const {
    doc,
    numPages,
    loadProgress,
    pdfError,
    reload,
    outline,
    pageRatios,
    defaultRatioRef,
    handlePageSize,
  } = usePdfDocument(bookId);

  // Viewport sizing (stable — toolbars float as overlays so pages never jump)
  const viewportRef = useRef<HTMLDivElement | null>(null);
  const [stageSize, setStageSize] = useState({ width: 800, height: 600 });
  const isNarrow = stageSize.width < 768;

  // Reading state
  const [currentPage, setCurrentPage] = useState(1);
  const [pageInputOpen, setPageInputOpen] = useState(false);
  const [scrubPreview, setScrubPreview] = useState<number | null>(null);
  const [fitMode, setFitMode] = useState<FitMode>('width');
  const [zoom, setZoom] = useState(1);
  const [rotation, setRotation] = useState<number>(() => {
    if (!bookId) return 0;
    try {
      const saved = Number(localStorage.getItem(`folio_rot_${bookId}`));
      if (saved === 90 || saved === 180 || saved === 270) return saved;
    } catch {
      // ignore
    }
    return 0;
  });
  const [layout, setLayout] = useState<ReaderLayout>(() => {
    try {
      const saved = localStorage.getItem(LAYOUT_KEY);
      if (saved === 'single' || saved === 'spread' || saved === 'continuous') return saved;
    } catch {
      // ignore
    }
    return window.innerWidth < 768 ? 'continuous' : 'single';
  });

  // UI Chrome
  const [toolbarVisible, setToolbarVisible] = useState(true);
  const [displayOpen, setDisplayOpen] = useState(false);
  const displayMenuRef = useRef<HTMLDivElement | null>(null);
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [sidebarTab, setSidebarTab] = useState<SidebarTab>('toc');
  const [sidebarWidth, setSidebarWidth] = useState(() => {
    try {
      const n = Number(localStorage.getItem(SIDEBAR_WIDTH_KEY));
      return Number.isFinite(n) && n >= 256 && n <= 480 ? n : 300;
    } catch {
      return 300;
    }
  });
  const [isFullscreen, setIsFullscreen] = useState(false);

  // Continuous-mode visible pages set (windowed rendering)
  const [visiblePages, setVisiblePages] = useState<Set<number>>(() => new Set([1, 2]));
  const pageSlotRefs = useRef<Map<number, HTMLDivElement>>(new Map());
  const continuousScrollLockRef = useRef(false);

  // Fetch metadata & reading state
  const bookQuery = useQuery({
    queryKey: ['book', bookId],
    queryFn: () => api.getBook(bookId!),
    enabled: Boolean(bookId),
  });
  const progressQuery = useQuery({
    queryKey: ['progress', bookId],
    queryFn: () => api.getProgress(bookId!),
    enabled: Boolean(bookId),
  });
  const effectiveLayout: ReaderLayout = isNarrow && layout === 'spread' ? 'single' : layout;

  useEffect(() => {
    if (!bookId) return;
    try {
      const saved = Number(localStorage.getItem(`folio_rot_${bookId}`));
      setRotation(saved === 90 || saved === 180 || saved === 270 ? saved : 0);
    } catch {
      setRotation(0);
    }
  }, [bookId]);

  const rotateBy = useCallback(
    (delta: number) => {
      setRotation((prev) => {
        const next = (((prev + delta) % 360) + 360) % 360;
        if (bookId) {
          try {
            if (next === 0) localStorage.removeItem(`folio_rot_${bookId}`);
            else localStorage.setItem(`folio_rot_${bookId}`, String(next));
          } catch {
            // ignore
          }
        }
        return next;
      });
    },
    [bookId]
  );

  useEffect(() => {
    try {
      localStorage.setItem(LAYOUT_KEY, layout);
    } catch {
      // ignore
    }
  }, [layout]);

  useEffect(() => {
    try {
      localStorage.setItem(SIDEBAR_WIDTH_KEY, String(sidebarWidth));
    } catch {
      // ignore
    }
  }, [sidebarWidth]);

  // Close Display popover on outside click
  useEffect(() => {
    if (!displayOpen) return;
    const onPointerDown = (e: PointerEvent) => {
      if (displayMenuRef.current && !displayMenuRef.current.contains(e.target as Node)) {
        setDisplayOpen(false);
      }
    };
    window.addEventListener('pointerdown', onPointerDown);
    return () => window.removeEventListener('pointerdown', onPointerDown);
  }, [displayOpen]);

  // Observe reader viewport size (ignores tiny mobile URL-bar height jitter so pages never re-render while scrolling)
  useEffect(() => {
    const el = viewportRef.current;
    if (!el) return;
    const ro = new ResizeObserver((entries) => {
      const rect = entries[0]?.contentRect;
      if (!rect) return;
      const w = Math.max(200, Math.floor(rect.width));
      const h = Math.max(200, Math.floor(rect.height));
      setStageSize((prev) => {
        const widthChanged = Math.abs(prev.width - w) >= 4;
        const heightChangedSignificantly = Math.abs(prev.height - h) >= 120;
        if (!widthChanged && !heightChangedSignificantly) {
          return prev;
        }
        return { width: w, height: h };
      });
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const scrollToRestoredPage = useCallback(
    (page: number) => {
      if (effectiveLayout === 'continuous' && page > 1) {
        requestAnimationFrame(() => {
          pageSlotRefs.current.get(page)?.scrollIntoView({ behavior: 'auto', block: 'start' });
        });
      }
    },
    [effectiveLayout]
  );

  // If neither request succeeded the saved page is unknown, so nothing is restored or saved.
  const { restored: initialPageApplied } = useReadingProgress({
    bookId,
    doc,
    numPages,
    currentPage,
    setCurrentPage,
    savedPage: progressQuery.data?.currentPage ?? bookQuery.data?.currentPage,
    savedPageReady: progressQuery.isFetched && Boolean(progressQuery.data || bookQuery.data),
    onRestore: scrollToRestoredPage,
  });

  // Track visible pages in continuous mode via IntersectionObserver
  useEffect(() => {
    if (effectiveLayout !== 'continuous' || !doc || numPages === 0) return;
    const root = viewportRef.current;
    if (!root) return;

    const ratios = new Map<number, number>();
    const io = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          const p = Number((entry.target as HTMLElement).dataset.page);
          if (p) ratios.set(p, entry.intersectionRatio);
        }

        const active = new Set<number>();
        let bestPage = 0;
        let bestRatio = 0;

        ratios.forEach((ratio, p) => {
          if (ratio > 0) {
            active.add(p);
            if (p > 1) active.add(p - 1);
            if (p < numPages) active.add(p + 1);
          }
          if (ratio > bestRatio) {
            bestRatio = ratio;
            bestPage = p;
          }
        });

        if (active.size > 0) {
          setVisiblePages(active);
        }
        if (bestPage > 0 && !continuousScrollLockRef.current) {
          setCurrentPage(bestPage);
        }
      },
      { root, rootMargin: '250px 0px', threshold: [0, 0.15, 0.4, 0.7] }
    );

    pageSlotRefs.current.forEach((el) => io.observe(el));
    return () => io.disconnect();
  }, [effectiveLayout, doc, numPages, initialPageApplied]);

  // Navigation helpers
  const goToPage = useCallback(
    (target: number) => {
      if (!numPages) return;
      const clamped = clamp(Math.round(target), 1, numPages);
      setCurrentPage(clamped);

      if (effectiveLayout === 'continuous') {
        continuousScrollLockRef.current = true;
        setVisiblePages(new Set([Math.max(1, clamped - 1), clamped, Math.min(numPages, clamped + 1)]));
        const slot = pageSlotRefs.current.get(clamped);
        slot?.scrollIntoView({ behavior: 'auto', block: 'start' });
        window.setTimeout(() => {
          continuousScrollLockRef.current = false;
        }, 250);
      } else if (viewportRef.current) {
        viewportRef.current.scrollTo({ top: 0, left: 0 });
      }
    },
    [numPages, effectiveLayout]
  );

  const stepPage = useCallback(
    (dir: -1 | 1) => {
      const step = effectiveLayout === 'spread' ? 2 : 1;
      goToPage(currentPage + dir * step);
    },
    [effectiveLayout, currentPage, goToPage]
  );

  // Fullscreen toggle
  useEffect(() => {
    const onChange = () => setIsFullscreen(Boolean(document.fullscreenElement));
    document.addEventListener('fullscreenchange', onChange);
    return () => document.removeEventListener('fullscreenchange', onChange);
  }, []);

  const toggleFullscreen = useCallback(() => {
    if (document.fullscreenElement) {
      document.exitFullscreen().catch(() => undefined);
    } else {
      document.documentElement.requestFullscreen?.().catch(() => undefined);
    }
  }, []);

  const {
    bookmarks,
    notes,
    currentBookmark,
    toggleBookmark,
    addBookmarkMutation,
    deleteBookmarkMutation,
    addNoteMutation,
    updateNoteMutation,
    deleteNoteMutation,
  } = useAnnotations(bookId, currentPage);

  const marks = useHighlights(bookId!, rotation);

  // Keyboard shortcuts
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName)) return;

      switch (e.key) {
        case 'ArrowRight':
        case 'PageDown':
        case 'j':
          e.preventDefault();
          stepPage(1);
          break;
        case 'ArrowLeft':
        case 'PageUp':
        case 'k':
          e.preventDefault();
          stepPage(-1);
          break;
        case '+':
        case '=':
          e.preventDefault();
          setFitMode('manual');
          setZoom((z) => clamp(Number((z + 0.15).toFixed(2)), 0.5, 3));
          break;
        case '-':
          e.preventDefault();
          setFitMode('manual');
          setZoom((z) => clamp(Number((z - 0.15).toFixed(2)), 0.5, 3));
          break;
        case '0':
          e.preventDefault();
          setFitMode('width');
          setZoom(1);
          break;
        case 'b':
          e.preventDefault();
          toggleBookmark();
          break;
        case 'f':
          e.preventDefault();
          toggleFullscreen();
          break;
        case 't':
          e.preventDefault();
          setSidebarOpen((v) => !v);
          break;
        case 'r':
          e.preventDefault();
          rotateBy(e.shiftKey ? -90 : 90);
          break;
        case 'Escape':
          if (displayOpen) setDisplayOpen(false);
          else if (pageInputOpen) setPageInputOpen(false);
          else if (sidebarOpen) setSidebarOpen(false);
          else if (!toolbarVisible) setToolbarVisible(true);
          break;
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [stepPage, toggleBookmark, toggleFullscreen, rotateBy, displayOpen, pageInputOpen, sidebarOpen, toolbarVisible]);

  const isQuarterTurn = rotation === 90 || rotation === 270;
  const effectiveRatio = useCallback(
    (p: number) => {
      const natural = pageRatios[p] ?? defaultRatioRef.current;
      return isQuarterTurn ? 1 / Math.max(0.2, natural) : natural;
    },
    [pageRatios, isQuarterTurn]
  );
  const currentRatio = effectiveRatio(currentPage);

  const baseFitWidth = useMemo(() => {
    const padX = isNarrow ? 24 : 64;
    const availW = Math.max(200, stageSize.width - padX);
    if (effectiveLayout === 'spread') {
      return Math.floor(Math.min((availW - 16) / 2, 740));
    }
    return Math.floor(Math.min(availW, isNarrow ? availW : 920));
  }, [stageSize.width, isNarrow, effectiveLayout]);

  const computedPageWidth = useMemo(() => {
    const padX = isNarrow ? 24 : 64;
    const padY = isNarrow ? 128 : 136;
    const availW = Math.max(200, stageSize.width - padX);
    const availH = Math.max(220, stageSize.height - padY);

    if (effectiveLayout === 'spread') {
      const slotW = (availW - 16) / 2;
      if (fitMode === 'page') {
        return Math.floor(Math.min(slotW, availH * currentRatio));
      }
      if (fitMode === 'width') {
        return baseFitWidth;
      }
      return Math.floor(baseFitWidth * zoom);
    }

    if (fitMode === 'page') {
      return Math.floor(Math.min(availW, availH * currentRatio));
    }
    if (fitMode === 'width') {
      return baseFitWidth;
    }
    return Math.floor(baseFitWidth * zoom);
  }, [stageSize, isNarrow, effectiveLayout, fitMode, currentRatio, baseFitWidth, zoom]);

  const { stageRef, zoomBadgeRef, handleStageClick } = useZoomGestures({
    viewportRef,
    computedPageWidth,
    baseFitWidth,
    effectiveLayout,
    isNarrow,
    fitMode,
    zoom,
    setFitMode,
    setZoom,
    stepPage,
    displayOpen,
    setDisplayOpen,
    setToolbarVisible,
  });

  const displayPage = scrubPreview ?? currentPage;
  const pct = numPages > 0 ? Math.round((displayPage / numPages) * 100) : 0;

  const displayedPages = useMemo(() => {
    if (effectiveLayout === 'spread') {
      const left = currentPage % 2 === 0 && currentPage > 1 ? currentPage - 1 : currentPage;
      const right = left + 1;
      return right <= numPages ? [left, right] : [left];
    }
    return [currentPage];
  }, [effectiveLayout, currentPage, numPages]);

  // Two pages ahead and one back (a full spread each way in spread layout).
  const neighbourPages = useMemo(() => {
    const first = displayedPages[0] ?? currentPage;
    const last = displayedPages[displayedPages.length - 1] ?? currentPage;
    const back = effectiveLayout === 'spread' ? [first - 2, first - 1] : [first - 1];
    return [last + 1, last + 2, ...back].filter((p) => p >= 1 && p <= numPages);
  }, [displayedPages, currentPage, effectiveLayout, numPages]);

  const setSlotRef = useCallback((p: number, el: HTMLDivElement | null) => {
    if (el) pageSlotRefs.current.set(p, el);
    else pageSlotRefs.current.delete(p);
  }, []);

  const canFullscreen = typeof document !== 'undefined' && Boolean(document.documentElement.requestFullscreen);

  return (
    <div className="h-[100dvh] w-full flex bg-[var(--reader-stage-bg)] text-fg overflow-hidden">
      {/* Sidebar (desktop inline collapsible / mobile drawer) */}
      {doc && (
        <ReaderSidebar
          open={sidebarOpen}
          width={sidebarWidth}
          onWidthChange={setSidebarWidth}
          onClose={() => setSidebarOpen(false)}
          activeTab={sidebarTab}
          onTabChange={setSidebarTab}
          doc={doc}
          currentPage={currentPage}
          totalPages={numPages}
          outline={outline}
          bookmarks={bookmarks}
          notes={notes}
          bookTitle={bookQuery.data?.title ?? 'Book'}
          book={bookQuery.data}
          highlights={marks.highlights}
          onHighlightNote={(id, note) => marks.setNote.mutate({ id, note })}
          onDeleteHighlight={(id) => marks.remove.mutate(id)}
          onGoToPage={goToPage}
          onAddBookmark={(label) => addBookmarkMutation.mutate(label)}
          onDeleteBookmark={(id) => deleteBookmarkMutation.mutate(id)}
          onAddNote={(content) => addNoteMutation.mutate(content)}
          onUpdateNote={(id, content) => updateNoteMutation.mutate({ id, content })}
          onDeleteNote={(id) => deleteNoteMutation.mutate(id)}
        />
      )}

      {/* Main reader canvas container with floating overlay chrome (zero page jump!) */}
      <div className="relative flex-1 min-w-0 h-full overflow-hidden">
        <ReaderTopBar
          title={bookQuery.data?.title}
          toolbarVisible={toolbarVisible}
          sidebarOpen={sidebarOpen}
          setSidebarOpen={setSidebarOpen}
          displayMenuRef={displayMenuRef}
          displayOpen={displayOpen}
          isBookmarked={Boolean(currentBookmark)}
          toggleBookmark={toggleBookmark}
          displayMenu={{
            layout,
            setLayout,
            theme,
            onSetTheme,
            invertPdfInDark,
            onToggleInvertPdf,
            fitMode,
            setFitMode,
            zoom,
            setZoom,
            rotation,
            rotateBy,
            canFullscreen,
            isFullscreen,
            toggleFullscreen,
            setDisplayOpen,
          }}
        />

        {/* Transient live zoom % indicator (updated via DOM ref for 0 React re-renders during pinch) */}
        <div
          ref={zoomBadgeRef}
          aria-hidden="true"
          className="absolute top-16 left-1/2 -translate-x-1/2 z-40 pointer-events-none bg-btn-primary-bg text-btn-primary-fg border border-border-strong text-[11px] font-medium tabular-nums px-2.5 py-1 rounded-sm transition-opacity duration-150"
          style={{ opacity: 0 }}
        />

        {/* Scrollable PDF Stage — native 1-finger momentum scroll, GPU 2-finger pinch-zoom, overscroll-contain */}
        <div
          ref={viewportRef}
          onClick={handleStageClick}
          className="h-full w-full overflow-auto overscroll-contain"
          style={{ touchAction: 'pan-x pan-y' }}
        >
          {pdfError ? (
            <div className="min-h-full flex items-center justify-center p-4">
              <div className="max-w-md w-full bg-bg border border-border p-6 text-center space-y-3 rounded-sm">
                <h2 className="text-base font-medium text-fg">Unable to load book</h2>
                <p className="text-xs text-fg-secondary leading-relaxed">{pdfError}</p>
                <div className="flex justify-center gap-2 pt-2">
                  <button
                    type="button"
                    onClick={reload}
                    className="btn-primary text-xs"
                  >
                    Retry
                  </button>
                  <Link to="/" className="btn-secondary text-xs">
                    Back to Library
                  </Link>
                </div>
              </div>
            </div>
          ) : !doc ? (
            <div className="min-h-full flex flex-col items-center justify-center gap-3 text-fg-secondary p-4">
              <Loader2 className="w-5 h-5 animate-spin" strokeWidth={1.75} />
              <div className="text-xs tabular-nums">
                {loadProgress > 0 ? `Streaming book... ${loadProgress}%` : 'Opening book...'}
              </div>
            </div>
          ) : effectiveLayout === 'continuous' ? (
            <div
              ref={stageRef}
              className="w-max min-w-full flex flex-col items-center gap-3 sm:gap-5 px-3 sm:px-8 pt-16 pb-28"
            >
              {Array.from({ length: numPages }, (_, i) => i + 1).map((p) => (
                <div
                  key={p}
                  ref={(el) => setSlotRef(p, el)}
                  data-page={p}
                  className="flex justify-center"
                >
                  <PdfPageCanvas
                    doc={doc}
                    pageNumber={p}
                    targetWidth={computedPageWidth}
                    aspectRatio={effectiveRatio(p)}
                    rotationOffset={rotation}
                    active={visiblePages.has(p) || Math.abs(p - currentPage) <= 2}
                    onPageSize={handlePageSize}
                    className="book-cover-frame"
                    highlights={marks.byPage.get(p)}
                  />
                </div>
              ))}
            </div>
          ) : (
            <div
              ref={stageRef}
              className="relative w-max min-w-full min-h-full flex items-center justify-center gap-4 px-3 sm:px-8 pt-16 pb-24"
            >
              {/* Neighbouring pages are drawn hidden, so turning to them is instant. */}
              {[...displayedPages, ...neighbourPages].map((p) => (
                <PdfPageCanvas
                  key={p}
                  doc={doc}
                  pageNumber={p}
                  targetWidth={computedPageWidth}
                  aspectRatio={effectiveRatio(p)}
                  rotationOffset={rotation}
                  active
                  onPageSize={handlePageSize}
                  className={
                    displayedPages.includes(p)
                      ? 'book-cover-frame'
                      : '!absolute top-0 left-0 invisible pointer-events-none'
                  }
                  highlights={marks.byPage.get(p)}
                />
              ))}
            </div>
          )}
        </div>

        {marks.selected && (
          <button
            type="button"
            onPointerDown={(e) => e.preventDefault()}
            onClick={() => marks.add.mutate(marks.selected!)}
            disabled={marks.add.isPending}
            className="btn-primary text-xs absolute bottom-24 left-1/2 -translate-x-1/2 z-50"
          >
            Highlight
          </button>
        )}

        {/* Quiet persistent reading indicator when chrome is hidden (Apple Books / Kindle pattern) */}
        {!toolbarVisible && numPages > 0 && (
          <div className="absolute bottom-0 left-0 right-0 z-20 pointer-events-none pb-safe">
            <div className="px-4 py-1.5 flex items-center justify-center">
              <span className="text-[11px] text-fg-muted tabular-nums tracking-wide bg-bg/75 backdrop-blur-[2px] px-2.5 py-0.5 rounded-sm">
                Page {currentPage} of {numPages} · {pct}%
              </span>
            </div>
            <div className="h-[2px] w-full bg-surface-muted/70">
              <div className="h-full bg-fg/60 transition-[width] duration-150" style={{ width: `${pct}%` }} />
            </div>
          </div>
        )}

        <ReaderBottomBar
          toolbarVisible={toolbarVisible}
          numPages={numPages}
          currentPage={currentPage}
          displayPage={displayPage}
          pct={pct}
          scrubPreview={scrubPreview}
          setScrubPreview={setScrubPreview}
          pageInputOpen={pageInputOpen}
          setPageInputOpen={setPageInputOpen}
          goToPage={goToPage}
          stepPage={stepPage}
        />
      </div>
    </div>
  );
}
