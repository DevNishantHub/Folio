import {
  Columns2,
  Maximize2,
  Minimize2,
  Minus,
  Plus,
  RotateCcw,
  RotateCw,
  Rows3,
  Square,
} from 'lucide-react';
import type { Dispatch, SetStateAction } from 'react';
import { clamp } from '../lib/format';
import type { ReaderLayout, ThemeMode } from '../types';
import type { FitMode } from './useZoomGestures';

export interface DisplayMenuProps {
  layout: ReaderLayout;
  setLayout: (layout: ReaderLayout) => void;
  theme: ThemeMode;
  onSetTheme: (theme: ThemeMode) => void;
  invertPdfInDark: boolean;
  onToggleInvertPdf: () => void;
  fitMode: FitMode;
  setFitMode: (mode: FitMode) => void;
  zoom: number;
  setZoom: Dispatch<SetStateAction<number>>;
  rotation: number;
  rotateBy: (delta: number) => void;
  canFullscreen: boolean;
  isFullscreen: boolean;
  toggleFullscreen: () => void;
  setDisplayOpen: (open: boolean) => void;
}

export function DisplayMenu({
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
}: DisplayMenuProps) {
  return (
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
  );
}
