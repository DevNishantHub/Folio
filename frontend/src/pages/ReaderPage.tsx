import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ArrowLeft,
  Bookmark as BookmarkIcon,
  ChevronLeft,
  ChevronRight,
  Columns2,
  Loader2,
  Maximize2,
  Minimize2,
  Minus,
  PanelLeft,
  Plus,
  RotateCcw,
  RotateCw,
  Rows3,
  SlidersHorizontal,
  Square,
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

export function ReaderPage({
  theme,
  onSetTheme,
  invertPdfInDark,
  onToggleInvertPdf,
}: ReaderPageProps) {
  const { bookId } = useParams<{ bookId: string }>();
  const queryClient = useQueryClient();
  const { notify } = useToast();

  // Viewport sizing (stable — toolbars float as overlays so pages never jump)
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
  const defaultRatioRef = useRef(0.707);

  // Reading state
  const [currentPage, setCurrentPage] = useState(1);
  const [pageInputOpen, setPageInputOpen] = useState(false);
  const [pageInput, setPageInput] = useState('1');
  const [scrubPreview, setScrubPreview] = useState<number | null>(null);
  const [initialPageApplied, setInitialPageApplied] = useState(false);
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

  // Touch gestures: GPU CSS-transform pinch-zoom (zero React re-renders during pinch!),
  // double-tap zoom, and horizontal swipe page turns.
  const stageRef = useRef<HTMLDivElement | null>(null);
  const zoomBadgeRef = useRef<HTMLDivElement | null>(null);
  const zoomBadgeTimerRef = useRef<number | null>(null);
  const tapTimerRef = useRef<number | null>(null);
  const lastTapRef = useRef<{ time: number; x: number; y: number } | null>(null);
  const pendingScrollRef = useRef<{ left: number; top: number } | null>(null);
  const pinchStateRef = useRef<{
    startDist: number;
    baseZoom: number;
    nextZoom: number;
    baseScrollLeft: number;
    baseScrollTop: number;
    cx: number;
    cy: number;
    curMx: number;
    curMy: number;
    factor: number;
  } | null>(null);
  const swipeRef = useRef<{ x: number; y: number; canSwipe: boolean; moved: boolean } | null>(null);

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

        loadPdfOutline(pdf).then((nodes) => {
          if (active) setOutline(nodes);
        });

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

  useEffect(() => {
    setPageInput(String(currentPage));
  }, [currentPage]);

  // Debounced progress persistence + flush on pagehide/unmount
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

  // Bookmarks & Notes mutations
  const bookmarks = bookmarksQuery.data?.bookmarks ?? [];
  const notes = notesQuery.data?.notes ?? [];
  const currentBookmark = bookmarks.find((bm) => bm.pageNumber === currentPage) ?? null;

  const addBookmarkMutation = useMutation({
    mutationFn: (label: string) => api.createBookmark(bookId!, currentPage, label),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['bookmarks', bookId] });
      notify(`Bookmarked page ${currentPage}`);
    },
  });

  const deleteBookmarkMutation = useMutation({
    mutationFn: api.deleteBookmark,
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['bookmarks', bookId] });
      notify('Bookmark removed');
    },
  });

  const addNoteMutation = useMutation({
    mutationFn: (content: string) => api.createNote(bookId!, currentPage, content),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['notes', bookId] });
      notify('Note saved');
    },
  });

  const updateNoteMutation = useMutation({
    mutationFn: ({ id, content }: { id: string; content: string }) => api.updateNote(id, content),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['notes', bookId] });
      notify('Note updated');
    },
  });

  const deleteNoteMutation = useMutation({
    mutationFn: api.deleteNote,
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['notes', bookId] });
      notify('Note deleted');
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

  const handlePageSize = useCallback((p: number, w: number, h: number) => {
    if (w > 0 && h > 0) {
      const ratio = w / h;
      setPageRatios((prev) => {
        if (Math.abs((prev[p] ?? 0) - ratio) < 0.005) return prev;
        return { ...prev, [p]: ratio };
      });
    }
  }, []);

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

  // Keep latest values in refs for native non-passive touch listeners (avoids re-binding mid-gesture)
  const zoomMetricsRef = useRef({ computedPageWidth, baseFitWidth, effectiveLayout });
  zoomMetricsRef.current = { computedPageWidth, baseFitWidth, effectiveLayout };
  const stepPageRef = useRef(stepPage);
  stepPageRef.current = stepPage;

  // Helper to show transient monochrome zoom % pill directly via DOM ref (zero re-renders)
  const showZoomBadge = useCallback((pctValue: number, autoHideMs?: number) => {
    const el = zoomBadgeRef.current;
    if (!el) return;
    el.textContent = `${Math.round(pctValue)}%`;
    el.style.opacity = '1';
    if (zoomBadgeTimerRef.current !== null) {
      window.clearTimeout(zoomBadgeTimerRef.current);
      zoomBadgeTimerRef.current = null;
    }
    if (autoHideMs) {
      zoomBadgeTimerRef.current = window.setTimeout(() => {
        if (zoomBadgeRef.current) zoomBadgeRef.current.style.opacity = '0';
      }, autoHideMs);
    }
  }, []);

  // Apply scroll compensation synchronously BEFORE paint when React commits a new zoom width,
  // so transitioning from GPU transform -> real high-res canvas has ZERO visual jump.
  useLayoutEffect(() => {
    const pending = pendingScrollRef.current;
    const viewport = viewportRef.current;
    const stage = stageRef.current;
    if (!pending || !viewport) return;

    if (stage) {
      stage.style.transform = '';
      stage.style.transformOrigin = '';
      stage.style.willChange = '';
    }
    viewport.scrollLeft = Math.max(0, pending.left);
    viewport.scrollTop = Math.max(0, pending.top);
    pendingScrollRef.current = null;
  }, [computedPageWidth, zoom, fitMode]);

  // Native non-passive touch listeners for silky 60-120fps GPU pinch-to-zoom, focal panning,
  // and Safari gesture blocking. Single-finger scrolling stays 100% native OS momentum!
  useEffect(() => {
    const viewport = viewportRef.current;
    if (!viewport) return;

    const getDist = (t: TouchList) =>
      Math.hypot(t[0].clientX - t[1].clientX, t[0].clientY - t[1].clientY);

    const onTouchStart = (e: TouchEvent) => {
      if (e.touches.length === 2) {
        swipeRef.current = null;
        if (tapTimerRef.current !== null) {
          window.clearTimeout(tapTimerRef.current);
          tapTimerRef.current = null;
        }
        const rect = viewport.getBoundingClientRect();
        const mx = (e.touches[0].clientX + e.touches[1].clientX) / 2 - rect.left;
        const my = (e.touches[0].clientY + e.touches[1].clientY) / 2 - rect.top;
        const { computedPageWidth: curW, baseFitWidth: fitW } = zoomMetricsRef.current;
        // Seamless starting zoom regardless of whether user was in fit-page, fit-width, or manual
        const baseZoom = Math.max(0.5, curW / Math.max(1, fitW));

        pinchStateRef.current = {
          startDist: Math.max(10, getDist(e.touches)),
          baseZoom,
          nextZoom: baseZoom,
          baseScrollLeft: viewport.scrollLeft,
          baseScrollTop: viewport.scrollTop,
          cx: viewport.scrollLeft + mx,
          cy: viewport.scrollTop + my,
          curMx: mx,
          curMy: my,
          factor: 1,
        };

        const stage = stageRef.current;
        if (stage) {
          stage.style.transformOrigin = '0 0';
          stage.style.willChange = 'transform';
        }
        showZoomBadge(baseZoom * 100);
        return;
      }

      if (e.touches.length === 1 && zoomMetricsRef.current.effectiveLayout !== 'continuous') {
        const canSwipe = viewport.scrollWidth <= viewport.clientWidth + 4;
        swipeRef.current = {
          x: e.touches[0].clientX,
          y: e.touches[0].clientY,
          canSwipe,
          moved: false,
        };
      }
    };

    const onTouchMove = (e: TouchEvent) => {
      if (e.touches.length === 2 && pinchStateRef.current) {
        // Non-passive listener: prevents mobile browser from pinch-zooming the whole app/toolbar!
        e.preventDefault();
        const ps = pinchStateRef.current;
        const stage = stageRef.current;
        if (!stage) return;

        const rect = viewport.getBoundingClientRect();
        const curMx = (e.touches[0].clientX + e.touches[1].clientX) / 2 - rect.left;
        const curMy = (e.touches[0].clientY + e.touches[1].clientY) / 2 - rect.top;
        const rawFactor = getDist(e.touches) / ps.startDist;
        const nextZoom = clamp(ps.baseZoom * rawFactor, 0.75, 4.0);
        const factor = nextZoom / ps.baseZoom;

        ps.nextZoom = nextZoom;
        ps.factor = factor;
        ps.curMx = curMx;
        ps.curMy = curMy;

        // Pin the content point (cx, cy) directly under the moving finger midpoint (curMx, curMy).
        const tx = curMx + ps.baseScrollLeft - ps.cx * factor;
        const ty = curMy + ps.baseScrollTop - ps.cy * factor;

        // Pure GPU compositor transform — zero React re-render, zero PDF.js re-render, locked 60fps!
        stage.style.transform = `translate3d(${tx}px, ${ty}px, 0) scale(${factor})`;
        showZoomBadge(nextZoom * 100);
        return;
      }

      if (e.touches.length === 1 && swipeRef.current) {
        const dx = e.touches[0].clientX - swipeRef.current.x;
        const dy = e.touches[0].clientY - swipeRef.current.y;
        if (Math.hypot(dx, dy) > 8) {
          swipeRef.current.moved = true;
        }
      }
    };

    const finishPinch = () => {
      const ps = pinchStateRef.current;
      if (!ps) return;
      pinchStateRef.current = null;

      const stage = stageRef.current;
      const finalZoom = Number(ps.nextZoom.toFixed(3));
      const changed = Math.abs(ps.factor - 1) > 0.015;

      if (!changed) {
        if (stage) {
          stage.style.transform = '';
          stage.style.transformOrigin = '';
          stage.style.willChange = '';
        }
        showZoomBadge(finalZoom * 100, 450);
        return;
      }

      // Snap cleanly back to fit-width if user pinched close to 100%
      if (Math.abs(finalZoom - 1) < 0.06) {
        const { computedPageWidth: curW, baseFitWidth: fitW } = zoomMetricsRef.current;
        if (Math.abs(curW - fitW) < 2) {
          // State won't change — clear transform immediately without waiting for useLayoutEffect.
          if (stage) {
            stage.style.transform = '';
            stage.style.transformOrigin = '';
            stage.style.willChange = '';
          }
          viewport.scrollLeft = 0;
          viewport.scrollTop = Math.max(0, ps.cy - ps.curMy);
        } else {
          pendingScrollRef.current = { left: 0, top: Math.max(0, ps.cy - ps.curMy) };
          setFitMode('width');
          setZoom(1);
        }
        showZoomBadge(100, 650);
        return;
      }

      pendingScrollRef.current = {
        left: Math.max(0, ps.cx * ps.factor - ps.curMx),
        top: Math.max(0, ps.cy * ps.factor - ps.curMy),
      };
      setFitMode('manual');
      setZoom(finalZoom);
      showZoomBadge(finalZoom * 100, 750);
    };

    const onTouchEnd = (e: TouchEvent) => {
      if (pinchStateRef.current && e.touches.length < 2) {
        finishPinch();
        return;
      }
      if (swipeRef.current && e.changedTouches.length === 1) {
        const s = swipeRef.current;
        swipeRef.current = null;
        // Don't flip pages while dragging mobile text selection handles.
        const hasSelection = Boolean(window.getSelection()?.toString());
        if (s.canSwipe && !hasSelection) {
          const dx = e.changedTouches[0].clientX - s.x;
          const dy = e.changedTouches[0].clientY - s.y;
          if (Math.abs(dx) >= 55 && Math.abs(dy) <= 45 && Math.abs(dx) > Math.abs(dy) * 1.4) {
            stepPageRef.current(dx < 0 ? 1 : -1);
          }
        }
      }
    };

    // Block iOS Safari proprietary gesture zoom on the reading surface
    const blockGesture = (e: Event) => e.preventDefault();

    viewport.addEventListener('touchstart', onTouchStart, { passive: true });
    viewport.addEventListener('touchmove', onTouchMove, { passive: false });
    viewport.addEventListener('touchend', onTouchEnd, { passive: true });
    viewport.addEventListener('touchcancel', finishPinch, { passive: true });
    viewport.addEventListener('gesturestart', blockGesture, { passive: false });
    viewport.addEventListener('gesturechange', blockGesture, { passive: false });

    return () => {
      viewport.removeEventListener('touchstart', onTouchStart);
      viewport.removeEventListener('touchmove', onTouchMove);
      viewport.removeEventListener('touchend', onTouchEnd);
      viewport.removeEventListener('touchcancel', finishPinch);
      viewport.removeEventListener('gesturestart', blockGesture);
      viewport.removeEventListener('gesturechange', blockGesture);
      if (zoomBadgeTimerRef.current !== null) window.clearTimeout(zoomBadgeTimerRef.current);
      if (tapTimerRef.current !== null) window.clearTimeout(tapTimerRef.current);
    };
  }, [showZoomBadge]);

  // Smart click/tap handler: distinguishes double-tap zoom (1x <-> 2x at tap spot)
  // from single center tap (toggle chrome) and desktop left/right edge page turn.
  const handleStageClick = useCallback(
    (e: React.MouseEvent<HTMLDivElement>) => {
      if ((e.target as HTMLElement).closest('button, a, input, textarea')) return;
      if (displayOpen) {
        setDisplayOpen(false);
        return;
      }
      // Don't toggle toolbars or turn pages when finishing a text selection drag.
      const sel = window.getSelection();
      if (sel && sel.toString().trim().length > 0) {
        return;
      }
      const viewport = viewportRef.current;
      if (!viewport) return;

      const rect = viewport.getBoundingClientRect();
      const localX = e.clientX - rect.left;
      const localY = e.clientY - rect.top;
      const relX = localX / Math.max(1, rect.width);

      const now = Date.now();
      const prevTap = lastTapRef.current;
      const isDoubleTap =
        prevTap &&
        now - prevTap.time < 280 &&
        Math.hypot(e.clientX - prevTap.x, e.clientY - prevTap.y) < 32;

      if (isDoubleTap) {
        lastTapRef.current = null;
        if (tapTimerRef.current !== null) {
          window.clearTimeout(tapTimerRef.current);
          tapTimerRef.current = null;
        }
        const curRatio = computedPageWidth / Math.max(1, baseFitWidth);
        if (curRatio > 1.2) {
          pendingScrollRef.current = { left: 0, top: Math.max(0, (viewport.scrollTop + localY) / curRatio - localY) };
          setFitMode('width');
          setZoom(1);
          showZoomBadge(100, 600);
        } else {
          const targetZoom = 2;
          const factor = targetZoom / Math.max(0.5, curRatio);
          const cx = viewport.scrollLeft + localX;
          const cy = viewport.scrollTop + localY;
          pendingScrollRef.current = {
            left: Math.max(0, cx * factor - localX),
            top: Math.max(0, cy * factor - localY),
          };
          setFitMode('manual');
          setZoom(targetZoom);
          showZoomBadge(targetZoom * 100, 650);
        }
        return;
      }

      lastTapRef.current = { time: now, x: e.clientX, y: e.clientY };

      if (tapTimerRef.current !== null) window.clearTimeout(tapTimerRef.current);
      tapTimerRef.current = window.setTimeout(() => {
        tapTimerRef.current = null;
        if (effectiveLayout !== 'continuous' && !isNarrow) {
          if (relX < 0.15) {
            stepPage(-1);
            return;
          }
          if (relX > 0.85) {
            stepPage(1);
            return;
          }
        }
        if (relX >= 0.2 && relX <= 0.8) {
          setToolbarVisible((v) => !v);
        }
      }, 240);
    },
    [displayOpen, computedPageWidth, baseFitWidth, effectiveLayout, isNarrow, stepPage, showZoomBadge]
  );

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
        {/* Overlaid Top Bar */}
        <header
          className={`absolute top-0 left-0 right-0 z-30 bg-bg/95 backdrop-blur-sm border-b border-border pt-safe transition-all duration-200 ${
            toolbarVisible
              ? 'opacity-100 translate-y-0'
              : 'opacity-0 -translate-y-full pointer-events-none'
          }`}
        >
          <div className="h-12 px-2 sm:px-3 flex items-center justify-between gap-2">
            <div className="flex items-center gap-0.5 min-w-0 flex-1">
              <Link to="/" className="btn-icon min-w-[44px] min-h-[44px]" aria-label="Back to library">
                <ArrowLeft className="w-[18px] h-[18px]" strokeWidth={1.7} />
              </Link>
              <button
                type="button"
                onClick={() => setSidebarOpen((v) => !v)}
                className={`btn-icon min-w-[44px] min-h-[44px] ${
                  sidebarOpen ? 'bg-surface-muted text-fg' : ''
                }`}
                aria-label="Toggle sidebar"
                title="Contents & Notes (T)"
              >
                <PanelLeft className="w-[18px] h-[18px]" strokeWidth={1.7} />
              </button>
              <h1 className="text-xs sm:text-sm font-medium text-fg truncate ml-1">
                {bookQuery.data?.title || 'Loading...'}
              </h1>
            </div>

            <div className="flex items-center gap-0.5 shrink-0" ref={displayMenuRef}>
              <button
                type="button"
                onClick={() => rotateBy(90)}
                className="btn-icon min-w-[42px] min-h-[44px]"
                aria-label={`Rotate page sideways (currently ${rotation} degrees)`}
                title="Rotate 90° (R)"
              >
                <RotateCw className="w-[17px] h-[17px]" strokeWidth={1.7} />
              </button>

              <button
                type="button"
                onClick={toggleBookmark}
                className="btn-icon min-w-[42px] min-h-[44px]"
                aria-label={currentBookmark ? 'Remove bookmark' : 'Bookmark page'}
                title="Bookmark (B)"
              >
                <BookmarkIcon
                  className="w-[18px] h-[18px]"
                  strokeWidth={1.7}
                  fill={currentBookmark ? 'currentColor' : 'none'}
                />
              </button>

              <button
                type="button"
                onClick={() => setDisplayOpen((v) => !v)}
                className={`btn-icon min-w-[44px] min-h-[44px] ${
                  displayOpen ? 'bg-surface-muted text-fg' : ''
                }`}
                aria-label="Display settings"
                aria-expanded={displayOpen}
                title="Layout, theme & zoom"
              >
                <SlidersHorizontal className="w-[18px] h-[18px]" strokeWidth={1.7} />
              </button>

              {/* Unified Display Popover (cleanly replaces cluttered toolbar icons) */}
              {displayOpen && (
                <div
                  className="absolute top-[calc(100%+6px)] right-2 sm:right-3 w-[276px] max-w-[calc(100vw-16px)] bg-bg border border-border rounded-sm p-4 space-y-4 z-40"
                  style={{ boxShadow: '0 8px 24px rgba(0, 0, 0, 0.16)' }}
                  role="dialog"
                  aria-label="Display settings"
                >
                  {/* Layout */}
                  <div className="space-y-2">
                    <div className="text-[11px] uppercase tracking-widest text-fg-muted">
                      Layout
                    </div>
                    <div className="grid grid-cols-2 sm:grid-cols-3 gap-1.5">
                      <button
                        type="button"
                        onClick={() => setLayout('single')}
                        className={`flex flex-col items-center gap-1 py-2 text-[11px] border rounded-sm transition-colors ${
                          layout === 'single'
                            ? 'bg-btn-primary-bg text-btn-primary-fg border-btn-primary-bg'
                            : 'border-border text-fg-secondary hover:border-border-strong'
                        }`}
                      >
                        <Square className="w-3.5 h-3.5" strokeWidth={1.75} />
                        Single
                      </button>
                      <button
                        type="button"
                        onClick={() => setLayout('spread')}
                        className={`hidden sm:flex flex-col items-center gap-1 py-2 text-[11px] border rounded-sm transition-colors ${
                          layout === 'spread'
                            ? 'bg-btn-primary-bg text-btn-primary-fg border-btn-primary-bg'
                            : 'border-border text-fg-secondary hover:border-border-strong'
                        }`}
                      >
                        <Columns2 className="w-3.5 h-3.5" strokeWidth={1.75} />
                        Spread
                      </button>
                      <button
                        type="button"
                        onClick={() => setLayout('continuous')}
                        className={`flex flex-col items-center gap-1 py-2 text-[11px] border rounded-sm transition-colors ${
                          layout === 'continuous'
                            ? 'bg-btn-primary-bg text-btn-primary-fg border-btn-primary-bg'
                            : 'border-border text-fg-secondary hover:border-border-strong'
                        }`}
                      >
                        <Rows3 className="w-3.5 h-3.5" strokeWidth={1.75} />
                        Scroll
                      </button>
                    </div>
                  </div>

                  {/* Theme */}
                  <div className="space-y-2 pt-3 border-t border-border">
                    <div className="text-[11px] uppercase tracking-widest text-fg-muted">
                      Theme
                    </div>
                    <div className="grid grid-cols-3 gap-1.5">
                      {(['light', 'comfort', 'dark'] as ThemeMode[]).map((t) => (
                        <button
                          key={t}
                          type="button"
                          onClick={() => onSetTheme(t)}
                          className={`py-2 text-xs capitalize border rounded-sm transition-colors ${
                            theme === t
                              ? 'bg-btn-primary-bg text-btn-primary-fg border-btn-primary-bg font-medium'
                              : 'border-border text-fg-secondary hover:border-border-strong'
                          }`}
                        >
                          {t}
                        </button>
                      ))}
                    </div>

                    {theme === 'dark' && (
                      <div className="flex items-center justify-between pt-2">
                        <span className="text-xs text-fg-secondary">Invert PDF pages</span>
                        <button
                          type="button"
                          role="switch"
                          aria-checked={invertPdfInDark}
                          onClick={onToggleInvertPdf}
                          className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full border transition-colors ${
                            invertPdfInDark
                              ? 'bg-btn-primary-bg border-btn-primary-bg'
                              : 'bg-surface-muted border-border-strong/30'
                          }`}
                        >
                          <span
                            className={`inline-block h-3.5 w-3.5 rounded-full transition-transform ${
                              invertPdfInDark
                                ? 'translate-x-[18px] bg-btn-primary-fg'
                                : 'translate-x-0.5 bg-fg'
                            }`}
                          />
                        </button>
                      </div>
                    )}
                  </div>

                  {/* Zoom & Fit */}
                  <div className="space-y-2 pt-3 border-t border-border">
                    <div className="flex items-center justify-between">
                      <span className="text-[11px] uppercase tracking-widest text-fg-muted">
                        Zoom
                      </span>
                      <span className="text-[11px] text-fg-secondary tabular-nums">
                        {fitMode === 'manual'
                          ? `${Math.round(zoom * 100)}%`
                          : fitMode === 'page'
                            ? 'Fit Page'
                            : 'Fit Width'}
                      </span>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => {
                          setFitMode('manual');
                          setZoom((z) => clamp(Number((z - 0.15).toFixed(2)), 0.5, 3));
                        }}
                        className="btn-secondary flex-1 min-h-[38px] py-0 px-2"
                        aria-label="Zoom out"
                      >
                        <Minus className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setFitMode('width');
                          setZoom(1);
                        }}
                        className={`flex-1 min-h-[38px] text-[11px] border rounded-sm px-2 ${
                          fitMode === 'width'
                            ? 'border-border-strong text-fg font-medium'
                            : 'border-border text-fg-secondary'
                        }`}
                      >
                        Width
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setFitMode('page');
                          setZoom(1);
                        }}
                        className={`flex-1 min-h-[38px] text-[11px] border rounded-sm px-2 ${
                          fitMode === 'page'
                            ? 'border-border-strong text-fg font-medium'
                            : 'border-border text-fg-secondary'
                        }`}
                      >
                        Page
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setFitMode('manual');
                          setZoom((z) => clamp(Number((z + 0.15).toFixed(2)), 0.5, 3));
                        }}
                        className="btn-secondary flex-1 min-h-[38px] py-0 px-2"
                        aria-label="Zoom in"
                      >
                        <Plus className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>

                  {/* Orientation / Rotation */}
                  <div className="space-y-2 pt-3 border-t border-border">
                    <div className="flex items-center justify-between">
                      <span className="text-[11px] uppercase tracking-widest text-fg-muted">
                        Rotation
                      </span>
                      <span className="text-[11px] text-fg-secondary tabular-nums">
                        {rotation}°
                      </span>
                    </div>
                    <div className="grid grid-cols-3 gap-1.5">
                      <button
                        type="button"
                        onClick={() => rotateBy(-90)}
                        className="btn-secondary min-h-[38px] py-0 px-2 text-xs gap-1"
                        aria-label="Rotate left 90 degrees"
                      >
                        <RotateCcw className="w-3.5 h-3.5" />
                        Left
                      </button>
                      <button
                        type="button"
                        onClick={() => rotateBy(-rotation)}
                        className={`min-h-[38px] text-[11px] border rounded-sm px-2 ${
                          rotation === 0
                            ? 'border-border-strong text-fg font-medium'
                            : 'border-border text-fg-secondary hover:border-border-strong'
                        }`}
                      >
                        Reset
                      </button>
                      <button
                        type="button"
                        onClick={() => rotateBy(90)}
                        className="btn-secondary min-h-[38px] py-0 px-2 text-xs gap-1"
                        aria-label="Rotate right 90 degrees"
                      >
                        <RotateCw className="w-3.5 h-3.5" />
                        Right
                      </button>
                    </div>
                  </div>

                  {/* Fullscreen */}
                  {canFullscreen && (
                    <button
                      type="button"
                      onClick={() => {
                        toggleFullscreen();
                        setDisplayOpen(false);
                      }}
                      className="btn-secondary w-full min-h-[38px] text-xs"
                    >
                      {isFullscreen ? (
                        <>
                          <Minimize2 className="w-3.5 h-3.5" />
                          Exit Fullscreen
                        </>
                      ) : (
                        <>
                          <Maximize2 className="w-3.5 h-3.5" />
                          Fullscreen
                        </>
                      )}
                    </button>
                  )}
                </div>
              )}
            </div>
          </div>
        </header>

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
                    active={visiblePages.has(p) || Math.abs(p - currentPage) <= 1}
                    onPageSize={handlePageSize}
                    className="book-cover-frame"
                  />
                </div>
              ))}
            </div>
          ) : (
            <div
              ref={stageRef}
              className="w-max min-w-full min-h-full flex items-center justify-center gap-4 px-3 sm:px-8 pt-16 pb-24"
            >
              {displayedPages.map((p) => (
                <PdfPageCanvas
                  key={p}
                  doc={doc}
                  pageNumber={p}
                  targetWidth={computedPageWidth}
                  aspectRatio={effectiveRatio(p)}
                  rotationOffset={rotation}
                  active
                  onPageSize={handlePageSize}
                  className="book-cover-frame"
                />
              ))}
            </div>
          )}
        </div>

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

        {/* Overlaid Bottom Navigation Bar — spacious 44px touch targets at 320px+ */}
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
      </div>
    </div>
  );
}
