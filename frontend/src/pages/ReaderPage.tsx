import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ArrowLeft,
  Bookmark as BookmarkIcon,
  ChevronLeft,
  ChevronRight,
  Columns2,
  Contrast,
  Loader2,
  Maximize2,
  Minimize2,
  Minus,
  Moon,
  PanelLeft,
  Plus,
  Rows3,
  Square,
  Sun,
} from 'lucide-react';
import { api } from '../services/api';
import { useToast } from '../components/Toast';
import { clamp } from '../lib/format';
import {
  extractPdfMetadata,
  loadPdfOutline,
  openPdfStream,
  renderCoverThumbnail,
  type OutlineNode,
  type PDFDocumentProxy,
} from '../reader/pdfEngine';
import { PdfPageCanvas } from '../reader/PdfPageCanvas';
import { ReaderSidebar, type SidebarTab } from '../reader/ReaderSidebar';
import type { ReaderLayout, ThemeMode } from '../types';

interface ReaderPageProps {
  theme: ThemeMode;
  onSetTheme: (theme: ThemeMode) => void;
  invertPdfInDark: boolean;
  onToggleInvertPdf: () => void;
}

type FitMode = 'width' | 'page' | 'manual';

const SIDEBAR_WIDTH_KEY = 'folio_sidebar_width';
const LAYOUT_KEY = 'folio_reader_layout';

export function ReaderPage({ theme, onSetTheme, invertPdfInDark, onToggleInvertPdf }: ReaderPageProps) {
  const { bookId } = useParams<{ bookId: string }>();
  const queryClient = useQueryClient();
  const { notify } = useToast();

  // Viewport sizing
  const viewportRef = useRef<HTMLDivElement | null>(null);
  const [stageSize, setStageSize] = useState({ width: 800, height: 600 });
  const isNarrow = stageSize.width < 768;

  // PDF document state
  const [doc, setDoc] = useState<PDFDocumentProxy | null>(null);
  const [numPages, setNumPages] = useState(0);
  const [loadProgress, setLoadProgress] = useState(0);
  const [pdfError, setPdfError] = useState<string | null>(null);
  const [reloadNonce, setReloadNonce] = useState(0);
  const [outline, setOutline] = useState<OutlineNode[]>([]);
  const [pageRatios, setPageRatios] = useState<Record<number, number>>({});
  const defaultRatioRef = useRef(0.707); // A4-ish fallback until page 1 loads

  // Reading state
  const [currentPage, setCurrentPage] = useState(1);
  const [pageInput, setPageInput] = useState('1');
  const [initialPageApplied, setInitialPageApplied] = useState(false);
  const [fitMode, setFitMode] = useState<FitMode>('width');
  const [zoom, setZoom] = useState(1);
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
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [sidebarTab, setSidebarTab] = useState<SidebarTab>('toc');
  const [sidebarWidth, setSidebarWidth] = useState(() => {
    try {
      const n = Number(localStorage.getItem(SIDEBAR_WIDTH_KEY));
      return Number.isFinite(n) && n >= 240 && n <= 480 ? n : 296;
    } catch {
      return 296;
    }
  });
  const [isFullscreen, setIsFullscreen] = useState(false);

  // Continuous-mode visible pages set (windowed rendering)
  const [visiblePages, setVisiblePages] = useState<Set<number>>(() => new Set([1, 2]));
  const pageSlotRefs = useRef<Map<number, HTMLDivElement>>(new Map());
  const continuousScrollLockRef = useRef(false);

  // Pinch-to-zoom tracking
  const pinchRef = useRef<{ dist: number; startZoom: number } | null>(null);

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
  const bookmarksQuery = useQuery({
    queryKey: ['bookmarks', bookId],
    queryFn: () => api.listBookmarks(bookId!),
    enabled: Boolean(bookId),
  });
  const notesQuery = useQuery({
    queryKey: ['notes', bookId],
    queryFn: () => api.listNotes(bookId!),
    enabled: Boolean(bookId),
  });

  const effectiveLayout: ReaderLayout = isNarrow && layout === 'spread' ? 'single' : layout;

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

  // Observe reader viewport size (preserves reading position on rotation/resize)
  useEffect(() => {
    const el = viewportRef.current;
    if (!el) return;
    const ro = new ResizeObserver((entries) => {
      const rect = entries[0]?.contentRect;
      if (rect) {
        setStageSize({
          width: Math.max(200, Math.floor(rect.width)),
          height: Math.max(200, Math.floor(rect.height)),
        });
      }
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // Load PDF document via HTTP Range streaming endpoint
  useEffect(() => {
    if (!bookId) return;
    let active = true;
    let loadingTask: ReturnType<typeof openPdfStream> | null = null;
    let openedDoc: PDFDocumentProxy | null = null;

    setDoc(null);
    setNumPages(0);
    setOutline([]);
    setPdfError(null);
    setLoadProgress(0);
    setInitialPageApplied(false);

    loadingTask = openPdfStream(api.bookContentUrl(bookId));
    loadingTask.onProgress = (p: { loaded: number; total: number }) => {
      if (!active || !p.total) return;
      setLoadProgress(Math.min(100, Math.round((p.loaded / p.total) * 100)));
    };

    loadingTask.promise
      .then(async (pdf) => {
        if (!active) {
          await pdf.destroy();
          return;
        }
        openedDoc = pdf;
        setDoc(pdf);
        setNumPages(pdf.numPages);

        // Grab page 1 dimensions quickly so placeholders have exact aspect ratio
        try {
          const p1 = await pdf.getPage(1);
          const vp = p1.getViewport({ scale: 1 });
          if (vp.width > 0 && vp.height > 0) {
            defaultRatioRef.current = vp.width / vp.height;
            setPageRatios((prev) => ({ ...prev, 1: vp.width / vp.height }));
          }
          p1.cleanup();
        } catch {
          // fallback ratio remains
        }

        // Load outline asynchronously
        loadPdfOutline(pdf).then((nodes) => {
          if (active) setOutline(nodes);
        });

        // Enrich metadata & generate cover thumbnail if missing (non-blocking)
        const currentBook = queryClient.getQueryData<typeof bookQuery.data>(['book', bookId]);
        extractPdfMetadata(pdf).then((meta) => {
          if (!active) return;
          api
            .updateBook(bookId, {
              title: meta.title,
              author: meta.author,
              subject: meta.subject,
              pageCount: meta.pageCount,
              markEdited: false,
            })
            .then(() => {
              queryClient.invalidateQueries({ queryKey: ['books'] });
            })
            .catch(() => undefined);
        });

        if (!currentBook?.hasCover) {
          renderCoverThumbnail(pdf, 360).then((blob) => {
            if (!active || !blob) return;
            api
              .uploadBookCover(bookId, blob)
              .then(() => {
                queryClient.invalidateQueries({ queryKey: ['books'] });
                queryClient.invalidateQueries({ queryKey: ['book', bookId] });
              })
              .catch(() => undefined);
          });
        }
      })
      .catch((err) => {
        if (!active) return;
        const message = err instanceof Error ? err.message : 'Unable to open PDF.';
        setPdfError(message);
      });

    return () => {
      active = false;
      if (loadingTask) {
        loadingTask.destroy().catch(() => undefined);
      } else if (openedDoc) {
        openedDoc.destroy().catch(() => undefined);
      }
    };
  }, [bookId, reloadNonce, queryClient]);

  // Restore saved reading position once both PDF and progress are ready
  useEffect(() => {
    if (!doc || initialPageApplied || !progressQuery.isFetched) return;
    const saved = progressQuery.data?.currentPage ?? bookQuery.data?.currentPage ?? 1;
    const clamped = clamp(saved, 1, doc.numPages);
    setCurrentPage(clamped);
    setPageInput(String(clamped));
    setInitialPageApplied(true);

    // Log session open immediately once
    if (bookId) {
      api
        .saveProgress(bookId, { currentPage: clamped, totalPages: doc.numPages, logHistory: true })
        .catch(() => undefined);
    }

    if (effectiveLayout === 'continuous' && clamped > 1) {
      requestAnimationFrame(() => {
        const slot = pageSlotRefs.current.get(clamped);
        slot?.scrollIntoView({ behavior: 'auto', block: 'start' });
      });
    }
  }, [doc, initialPageApplied, progressQuery.isFetched, progressQuery.data, bookQuery.data, bookId, effectiveLayout]);

  // Keep page input synchronized with current page
  useEffect(() => {
    setPageInput(String(currentPage));
  }, [currentPage]);

  // Debounced reading progress persistence + flush on pagehide/unmount
  const latestProgressRef = useRef({ bookId, currentPage, numPages });
  latestProgressRef.current = { bookId, currentPage, numPages };

  useEffect(() => {
    if (!bookId || !numPages || !initialPageApplied) return;
    const timer = window.setTimeout(() => {
      api
        .saveProgress(bookId, { currentPage, totalPages: numPages })
        .then((saved) => {
          queryClient.setQueryData(['progress', bookId], saved);
          queryClient.invalidateQueries({ queryKey: ['books', 'recent'] });
        })
        .catch(() => undefined);
    }, 600);
    return () => window.clearTimeout(timer);
  }, [bookId, currentPage, numPages, initialPageApplied, queryClient]);

  useEffect(() => {
    const flush = () => {
      const { bookId: id, currentPage: pg, numPages: total } = latestProgressRef.current;
      if (id && total > 0) {
        api.saveProgress(id, { currentPage: pg, totalPages: total }, true).catch(() => undefined);
      }
    };
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') flush();
    };
    window.addEventListener('pagehide', flush);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      window.removeEventListener('pagehide', flush);
      document.removeEventListener('visibilitychange', onVisibility);
      flush();
    };
  }, []);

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
        viewportRef.current.scrollTop = 0;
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

  // Bookmarks & Notes mutations
  const bookmarks = bookmarksQuery.data?.bookmarks ?? [];
  const notes = notesQuery.data?.notes ?? [];
  const currentBookmark = bookmarks.find((bm) => bm.pageNumber === currentPage) ?? null;

  const addBookmarkMutation = useMutation({
    mutationFn: (label: string) => api.createBookmark(bookId!, currentPage, label),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['bookmarks', bookId] });
      notify(`Bookmarked page ${currentPage}.`);
    },
  });

  const deleteBookmarkMutation = useMutation({
    mutationFn: api.deleteBookmark,
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['bookmarks', bookId] });
      notify('Bookmark removed.');
    },
  });

  const addNoteMutation = useMutation({
    mutationFn: (content: string) => api.createNote(bookId!, currentPage, content),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['notes', bookId] });
      notify('Note saved.');
    },
  });

  const updateNoteMutation = useMutation({
    mutationFn: ({ id, content }: { id: string; content: string }) => api.updateNote(id, content),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['notes', bookId] });
      notify('Note updated.');
    },
  });

  const deleteNoteMutation = useMutation({
    mutationFn: api.deleteNote,
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['notes', bookId] });
      notify('Note deleted.');
    },
  });

  const toggleBookmark = useCallback(() => {
    if (currentBookmark) {
      deleteBookmarkMutation.mutate(currentBookmark.id);
    } else {
      addBookmarkMutation.mutate(`Page ${currentPage}`);
    }
  }, [currentBookmark, currentPage, addBookmarkMutation, deleteBookmarkMutation]);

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
        case 'Escape':
          if (sidebarOpen) setSidebarOpen(false);
          else if (!toolbarVisible) setToolbarVisible(true);
          break;
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [stepPage, toggleBookmark, toggleFullscreen, sidebarOpen, toolbarVisible]);

  // Compute rendered page width cleanly for every layout & fit mode
  const handlePageSize = useCallback((p: number, w: number, h: number) => {
    if (w > 0 && h > 0) {
      const ratio = w / h;
      setPageRatios((prev) => {
        if (Math.abs((prev[p] ?? 0) - ratio) < 0.005) return prev;
        return { ...prev, [p]: ratio };
      });
    }
  }, []);

  const currentRatio = pageRatios[currentPage] ?? defaultRatioRef.current;

  const computedPageWidth = useMemo(() => {
    const padX = isNarrow ? 12 : 40;
    const padY = isNarrow ? 16 : 36;
    const availW = Math.max(200, stageSize.width - padX);
    const availH = Math.max(200, stageSize.height - padY);

    if (effectiveLayout === 'spread') {
      const slotW = (availW - 12) / 2;
      if (fitMode === 'page') {
        return Math.floor(Math.min(slotW, availH * currentRatio));
      }
      if (fitMode === 'width') {
        return Math.floor(Math.min(slotW, 760));
      }
      return Math.floor(Math.min(slotW, 760) * zoom);
    }

    const fitW = Math.min(availW, isNarrow ? availW : 960);
    if (fitMode === 'page') {
      return Math.floor(Math.min(availW, availH * currentRatio));
    }
    if (fitMode === 'width') {
      return Math.floor(fitW);
    }
    return Math.floor(fitW * zoom);
  }, [stageSize, isNarrow, effectiveLayout, fitMode, currentRatio, zoom]);

  // Touch handlers for pinch-to-zoom without interfering with normal scrolling
  const onTouchStart = (e: React.TouchEvent) => {
    if (e.touches.length === 2) {
      const dx = e.touches[0].clientX - e.touches[1].clientX;
      const dy = e.touches[0].clientY - e.touches[1].clientY;
      pinchRef.current = { dist: Math.hypot(dx, dy), startZoom: zoom };
    }
  };

  const onTouchMove = (e: React.TouchEvent) => {
    if (e.touches.length === 2 && pinchRef.current) {
      const dx = e.touches[0].clientX - e.touches[1].clientX;
      const dy = e.touches[0].clientY - e.touches[1].clientY;
      const dist = Math.hypot(dx, dy);
      const factor = dist / Math.max(1, pinchRef.current.dist);
      setFitMode('manual');
      setZoom(clamp(Number((pinchRef.current.startZoom * factor).toFixed(2)), 0.6, 3));
    }
  };

  const onTouchEnd = () => {
    pinchRef.current = null;
  };

  // Cycle theme directly in reader
  const cycleTheme = () => {
    onSetTheme(theme === 'light' ? 'comfort' : theme === 'comfort' ? 'dark' : 'light');
  };
  const ThemeIcon = theme === 'dark' ? Moon : theme === 'comfort' ? Contrast : Sun;

  const pct = numPages > 0 ? Math.round((currentPage / numPages) * 100) : 0;

  // Spread pages array
  const displayedPages = useMemo(() => {
    if (effectiveLayout === 'spread') {
      const left = currentPage % 2 === 0 && currentPage > 1 ? currentPage - 1 : currentPage;
      const right = left + 1;
      return right <= numPages ? [left, right] : [left];
    }
    return [currentPage];
  }, [effectiveLayout, currentPage, numPages]);

  const setSlotRef = useCallback((p: number, el: HTMLDivElement | null) => {
    if (el) pageSlotRefs.current.set(p, el);
    else pageSlotRefs.current.delete(p);
  }, []);

  return (
    <div className="h-[100dvh] w-full flex flex-col bg-[var(--reader-stage-bg)] text-fg overflow-hidden">
      {/* Top minimal toolbar */}
      <header
        className={`z-30 bg-bg border-b border-border pt-safe transition-all duration-150 shrink-0 ${
          toolbarVisible ? 'opacity-100 translate-y-0' : 'opacity-0 -translate-y-full h-0 overflow-hidden border-b-0 pointer-events-none'
        }`}
      >
        <div className="h-12 px-2 sm:px-3 flex items-center justify-between gap-2">
          <div className="flex items-center gap-1 min-w-0 flex-1">
            <Link to="/" className="btn-icon shrink-0" aria-label="Back to library">
              <ArrowLeft className="w-4 h-4" strokeWidth={1.75} />
            </Link>
            <button
              type="button"
              onClick={() => setSidebarOpen((v) => !v)}
              className={`btn-icon shrink-0 ${sidebarOpen ? 'bg-surface-muted text-fg' : ''}`}
              aria-label="Toggle sidebar"
              title="Sidebar (T)"
            >
              <PanelLeft className="w-4 h-4" strokeWidth={1.75} />
            </button>
            <h1 className="text-xs sm:text-sm font-medium text-fg truncate ml-1">
              {bookQuery.data?.title || 'Loading...'}
            </h1>
          </div>

          <div className="flex items-center gap-0.5 shrink-0">
            {/* Layout toggle */}
            <div className="hidden sm:flex items-center border border-border rounded-sm mr-1">
              <button
                type="button"
                onClick={() => setLayout('single')}
                className={`p-1.5 ${layout === 'single' ? 'bg-btn-primary-bg text-btn-primary-fg' : 'text-fg-secondary hover:bg-surface-muted'}`}
                aria-label="Single page layout"
                title="Single page"
              >
                <Square className="w-3.5 h-3.5" strokeWidth={1.75} />
              </button>
              <button
                type="button"
                onClick={() => setLayout('spread')}
                className={`p-1.5 ${layout === 'spread' ? 'bg-btn-primary-bg text-btn-primary-fg' : 'text-fg-secondary hover:bg-surface-muted'}`}
                aria-label="Two-page spread layout"
                title="Two-page spread"
              >
                <Columns2 className="w-3.5 h-3.5" strokeWidth={1.75} />
              </button>
              <button
                type="button"
                onClick={() => setLayout('continuous')}
                className={`p-1.5 ${layout === 'continuous' ? 'bg-btn-primary-bg text-btn-primary-fg' : 'text-fg-secondary hover:bg-surface-muted'}`}
                aria-label="Continuous scroll layout"
                title="Continuous scroll"
              >
                <Rows3 className="w-3.5 h-3.5" strokeWidth={1.75} />
              </button>
            </div>

            {/* Mobile layout toggle (single <-> continuous) */}
            <button
              type="button"
              onClick={() => setLayout((l) => (l === 'continuous' ? 'single' : 'continuous'))}
              className="sm:hidden btn-icon"
              aria-label="Toggle scroll mode"
              title={effectiveLayout === 'continuous' ? 'Switch to single page' : 'Switch to continuous scroll'}
            >
              {effectiveLayout === 'continuous' ? (
                <Rows3 className="w-4 h-4" strokeWidth={1.75} />
              ) : (
                <Square className="w-4 h-4" strokeWidth={1.75} />
              )}
            </button>

            <button
              type="button"
              onClick={toggleBookmark}
              className="btn-icon"
              aria-label={currentBookmark ? 'Remove bookmark' : 'Bookmark page'}
              title="Bookmark (B)"
            >
              <BookmarkIcon
                className="w-4 h-4"
                strokeWidth={1.75}
                fill={currentBookmark ? 'currentColor' : 'none'}
              />
            </button>

            <button
              type="button"
              onClick={cycleTheme}
              className="btn-icon"
              aria-label={`Switch theme (${theme})`}
              title={`Theme: ${theme}`}
            >
              <ThemeIcon className="w-4 h-4" strokeWidth={1.75} />
            </button>

            {theme === 'dark' && (
              <button
                type="button"
                onClick={onToggleInvertPdf}
                className={`hidden sm:inline-flex text-[11px] px-2 py-1 border rounded-sm ml-0.5 ${
                  invertPdfInDark ? 'border-border-strong bg-surface-muted text-fg' : 'border-border text-fg-secondary'
                }`}
                title="Invert PDF colors for night reading"
              >
                Invert
              </button>
            )}

            <button
              type="button"
              onClick={toggleFullscreen}
              className="hidden sm:inline-flex btn-icon"
              aria-label={isFullscreen ? 'Exit fullscreen' : 'Enter fullscreen'}
              title="Fullscreen (F)"
            >
              {isFullscreen ? (
                <Minimize2 className="w-4 h-4" strokeWidth={1.75} />
              ) : (
                <Maximize2 className="w-4 h-4" strokeWidth={1.75} />
              )}
            </button>
          </div>
        </div>
      </header>

      {/* Main reader workspace */}
      <div className="flex-1 flex min-h-0 relative overflow-hidden">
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
            onGoToPage={goToPage}
            onAddBookmark={(label) => addBookmarkMutation.mutate(label)}
            onDeleteBookmark={(id) => deleteBookmarkMutation.mutate(id)}
            onAddNote={(content) => addNoteMutation.mutate(content)}
            onUpdateNote={(id, content) => updateNoteMutation.mutate({ id, content })}
            onDeleteNote={(id) => deleteNoteMutation.mutate(id)}
          />
        )}

        {/* PDF Stage */}
        <div
          ref={viewportRef}
          onTouchStart={onTouchStart}
          onTouchMove={onTouchMove}
          onTouchEnd={onTouchEnd}
          onClick={(e) => {
            // Only toggle distraction-free chrome on deliberate center click/tap (never on buttons or text selection)
            if ((e.target as HTMLElement).closest('button, a, input, textarea')) return;
            const rect = e.currentTarget.getBoundingClientRect();
            const relX = (e.clientX - rect.left) / Math.max(1, rect.width);
            if (effectiveLayout !== 'continuous' && !isNarrow) {
              if (relX < 0.14) {
                stepPage(-1);
                return;
              }
              if (relX > 0.86) {
                stepPage(1);
                return;
              }
            }
            if (relX >= 0.25 && relX <= 0.75) {
              setToolbarVisible((v) => !v);
            }
          }}
          className="flex-1 overflow-auto flex flex-col items-center py-3 sm:py-5 px-2 sm:px-4 min-w-0"
        >
          {pdfError ? (
            <div className="my-auto max-w-md w-full bg-bg border border-border p-6 text-center space-y-3">
              <h2 className="text-base font-medium text-fg">Unable to load book</h2>
              <p className="text-xs text-fg-secondary leading-relaxed">{pdfError}</p>
              <div className="flex justify-center gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setReloadNonce((n) => n + 1)}
                  className="btn-primary text-xs"
                >
                  Retry
                </button>
                <Link to="/" className="btn-secondary text-xs">
                  Back to Library
                </Link>
              </div>
            </div>
          ) : !doc ? (
            <div className="my-auto flex flex-col items-center gap-3 text-fg-secondary">
              <Loader2 className="w-5 h-5 animate-spin" strokeWidth={1.75} />
              <div className="text-xs">
                {loadProgress > 0 ? `Streaming book... ${loadProgress}%` : 'Opening book...'}
              </div>
            </div>
          ) : effectiveLayout === 'continuous' ? (
            <div className="flex flex-col items-center gap-3 sm:gap-4 w-full">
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
                    aspectRatio={pageRatios[p] ?? defaultRatioRef.current}
                    active={visiblePages.has(p) || Math.abs(p - currentPage) <= 1}
                    onPageSize={handlePageSize}
                    className="book-cover-frame"
                  />
                </div>
              ))}
            </div>
          ) : (
            <div className="my-auto flex items-center justify-center gap-3">
              {displayedPages.map((p) => (
                <PdfPageCanvas
                  key={p}
                  doc={doc}
                  pageNumber={p}
                  targetWidth={computedPageWidth}
                  aspectRatio={pageRatios[p] ?? defaultRatioRef.current}
                  active
                  onPageSize={handlePageSize}
                  className="book-cover-frame"
                />
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Bottom compact controls bar */}
      <footer
        className={`z-30 bg-bg border-t border-border pb-safe transition-all duration-150 shrink-0 ${
          toolbarVisible ? 'opacity-100 translate-y-0' : 'opacity-0 translate-y-full h-0 overflow-hidden border-t-0 pointer-events-none'
        }`}
      >
        {/* Hairline reading progress indicator */}
        <div className="h-[2px] w-full bg-surface-muted">
          <div className="h-full bg-fg transition-[width] duration-150" style={{ width: `${pct}%` }} />
        </div>

        <div className="h-12 px-2 sm:px-4 flex items-center justify-between gap-2 text-xs">
          {/* Page navigation */}
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => stepPage(-1)}
              disabled={currentPage <= 1}
              className="btn-icon min-w-[36px] min-h-[36px]"
              aria-label="Previous page"
            >
              <ChevronLeft className="w-4 h-4" strokeWidth={1.75} />
            </button>

            <form
              onSubmit={(e) => {
                e.preventDefault();
                const parsed = parseInt(pageInput, 10);
                if (Number.isFinite(parsed)) goToPage(parsed);
                else setPageInput(String(currentPage));
              }}
              className="flex items-center gap-1.5"
            >
              <input
                type="text"
                inputMode="numeric"
                value={pageInput}
                onChange={(e) => setPageInput(e.target.value)}
                onBlur={() => setPageInput(String(currentPage))}
                className="w-11 text-center bg-bg border border-border rounded-sm py-1 text-xs tabular-nums focus:border-border-strong focus:outline-none"
                aria-label="Current page number"
              />
              <span className="text-fg-muted tabular-nums">/ {numPages || '—'}</span>
            </form>

            <button
              type="button"
              onClick={() => stepPage(1)}
              disabled={!numPages || currentPage >= numPages}
              className="btn-icon min-w-[36px] min-h-[36px]"
              aria-label="Next page"
            >
              <ChevronRight className="w-4 h-4" strokeWidth={1.75} />
            </button>
          </div>

          {/* Range scrubber (tablet/desktop) */}
          {numPages > 1 && (
            <input
              type="range"
              min={1}
              max={numPages}
              value={currentPage}
              onChange={(e) => goToPage(Number(e.target.value))}
              className="hidden md:block flex-1 max-w-md mx-4 accent-black h-1 cursor-pointer"
              aria-label="Jump to page"
            />
          )}

          {/* Zoom & fit controls */}
          <div className="flex items-center gap-1">
            <span className="hidden sm:inline text-fg-muted tabular-nums mr-1">{pct}%</span>

            <button
              type="button"
              onClick={() => {
                setFitMode('manual');
                setZoom((z) => clamp(Number((z - 0.15).toFixed(2)), 0.5, 3));
              }}
              className="btn-icon min-w-[34px] min-h-[34px]"
              aria-label="Zoom out"
            >
              <Minus className="w-3.5 h-3.5" strokeWidth={1.75} />
            </button>
            <button
              type="button"
              onClick={() => {
                setFitMode((m) => (m === 'width' ? 'page' : 'width'));
                setZoom(1);
              }}
              className="px-2 py-1 text-[11px] border border-border rounded-sm text-fg-secondary hover:text-fg hover:border-border-strong min-h-[30px]"
              title="Toggle Fit Width / Fit Page"
            >
              {fitMode === 'manual' ? `${Math.round(zoom * 100)}%` : fitMode === 'page' ? 'Page' : 'Width'}
            </button>
            <button
              type="button"
              onClick={() => {
                setFitMode('manual');
                setZoom((z) => clamp(Number((z + 0.15).toFixed(2)), 0.5, 3));
              }}
              className="btn-icon min-w-[34px] min-h-[34px]"
              aria-label="Zoom in"
            >
              <Plus className="w-3.5 h-3.5" strokeWidth={1.75} />
            </button>
          </div>
        </div>
      </footer>
    </div>
  );
}
