import { useCallback, useEffect, useLayoutEffect, useRef, type Dispatch, type RefObject, type SetStateAction } from 'react';
import { clamp } from '../lib/format';
import type { ReaderLayout } from '../types';

export type FitMode = 'width' | 'page' | 'manual';

interface Options {
  viewportRef: RefObject<HTMLDivElement | null>;
  computedPageWidth: number;
  baseFitWidth: number;
  effectiveLayout: ReaderLayout;
  isNarrow: boolean;
  fitMode: FitMode;
  zoom: number;
  setFitMode: Dispatch<SetStateAction<FitMode>>;
  setZoom: Dispatch<SetStateAction<number>>;
  stepPage: (dir: -1 | 1) => void;
  displayOpen: boolean;
  setDisplayOpen: Dispatch<SetStateAction<boolean>>;
  setToolbarVisible: Dispatch<SetStateAction<boolean>>;
}

/** Pinch-zoom, double-tap zoom, swipe page turns and tap zones. */
export function useZoomGestures({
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
}: Options) {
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

  return { stageRef, zoomBadgeRef, handleStageClick };
}
