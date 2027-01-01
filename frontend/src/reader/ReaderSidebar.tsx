import React, { useEffect, useRef, useState, type CSSProperties } from 'react';
import type { PDFDocumentProxy, RenderTask } from 'pdfjs-dist';
import {
  Bookmark as BookmarkIcon,
  Check,
  Download,
  Search,
  Grid,
  ListTree,
  Pencil,
  StickyNote,
  Trash2,
  X,
} from 'lucide-react';
import type { Bookmark, Note } from '../types';
import type { OutlineNode } from './pdfEngine';
import { isCancelledRenderError } from './pdfEngine';
import { SearchPanel } from './SearchPanel';
import { downloadAnnotations } from '../lib/exportNotes';
import { HighlightList } from './HighlightList';
import { OfflineButton } from './OfflineButton';
import type { Book, Highlight } from '../types';

export type SidebarTab = 'toc' | 'thumbs' | 'bookmarks' | 'notes' | 'search';

interface ReaderSidebarProps {
  open: boolean;
  width: number;
  onWidthChange: (w: number) => void;
  onClose: () => void;
  activeTab: SidebarTab;
  onTabChange: (tab: SidebarTab) => void;
  doc: PDFDocumentProxy;
  currentPage: number;
  totalPages: number;
  outline: OutlineNode[];
  bookmarks: Bookmark[];
  notes: Note[];
  bookTitle: string;
  book: Book | undefined;
  highlights: Highlight[];
  onHighlightNote: (id: string, note: string) => void;
  onDeleteHighlight: (id: string) => void;
  onGoToPage: (page: number) => void;
  onAddBookmark: (label: string) => void;
  onDeleteBookmark: (id: string) => void;
  onAddNote: (content: string) => void;
  onUpdateNote: (id: string, content: string) => void;
  onDeleteNote: (id: string) => void;
}

const TAB_TITLES: Record<SidebarTab, string> = {
  toc: 'Table of Contents',
  thumbs: 'Pages',
  bookmarks: 'Bookmarks',
  notes: 'Notes',
  search: 'Search',
};

const ThumbnailItem = React.memo(function ThumbnailItem({
  doc,
  pageNumber,
  active,
  onSelect,
}: {
  doc: PDFDocumentProxy;
  pageNumber: number;
  active: boolean;
  onSelect: (p: number) => void;
}) {
  const ref = useRef<HTMLButtonElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const io = new IntersectionObserver(
      ([entry]) => {
        if (entry.isIntersecting) {
          setVisible(true);
          io.disconnect();
        }
      },
      { rootMargin: '120px' }
    );
    io.observe(el);
    return () => io.disconnect();
  }, []);

  useEffect(() => {
    if (!visible) return;
    let cancelled = false;
    let task: RenderTask | null = null;
    let page: Awaited<ReturnType<PDFDocumentProxy['getPage']>> | null = null;

    (async () => {
      try {
        page = await doc.getPage(pageNumber);
        if (cancelled) return;
        const base = page.getViewport({ scale: 1 });
        const viewport = page.getViewport({ scale: 120 / Math.max(1, base.width) });
        const canvas = canvasRef.current;
        if (!canvas || cancelled) return;
        canvas.width = Math.max(1, Math.floor(viewport.width));
        canvas.height = Math.max(1, Math.floor(viewport.height));
        const ctx = canvas.getContext('2d', { alpha: false });
        if (!ctx) return;
        ctx.fillStyle = '#FFFFFF';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        task = page.render({ canvasContext: ctx, viewport });
        await task.promise;
      } catch (err) {
        if (!isCancelledRenderError(err)) {
          // leave clean placeholder
        }
      } finally {
        page?.cleanup();
      }
    })();

    return () => {
      cancelled = true;
      try {
        task?.cancel();
      } catch {
        // ignore
      }
    };
  }, [doc, pageNumber, visible]);

  return (
    <button
      ref={ref}
      type="button"
      onClick={() => onSelect(pageNumber)}
      className={`flex flex-col items-center gap-1.5 p-1.5 rounded-sm border transition-colors ${
        active
          ? 'border-border-strong bg-surface-muted'
          : 'border-transparent hover:bg-surface-muted/60'
      }`}
    >
      <div className="w-full aspect-[3/4] bg-white border border-border overflow-hidden flex items-center justify-center">
        <canvas ref={canvasRef} className="w-full h-full object-contain pdf-canvas" />
      </div>
      <span
        className={`text-[11px] tabular-nums ${
          active ? 'text-fg font-medium' : 'text-fg-secondary'
        }`}
      >
        {pageNumber}
      </span>
    </button>
  );
});

function OutlineTree({
  nodes,
  depth,
  currentPage,
  onSelect,
}: {
  nodes: OutlineNode[];
  depth: number;
  currentPage: number;
  onSelect: (p: number) => void;
}) {
  return (
    <ul className="space-y-0.5">
      {nodes.map((node, idx) => (
        <li key={`${depth}-${idx}-${node.title}`}>
          <button
            type="button"
            disabled={node.pageNumber === null}
            onClick={() => node.pageNumber && onSelect(node.pageNumber)}
            style={{ paddingLeft: `${12 + depth * 14}px` }}
            className={`w-full flex items-center justify-between gap-2 pr-3 py-2.5 min-h-[40px] text-left text-xs rounded-sm hover:bg-surface-muted disabled:opacity-50 ${
              node.pageNumber === currentPage
                ? 'bg-surface-muted text-fg font-medium'
                : 'text-fg-secondary'
            }`}
          >
            <span className="truncate">{node.title}</span>
            {node.pageNumber !== null && (
              <span className="text-[11px] text-fg-muted tabular-nums shrink-0">
                {node.pageNumber}
              </span>
            )}
          </button>
          {node.items.length > 0 && (
            <OutlineTree
              nodes={node.items}
              depth={depth + 1}
              currentPage={currentPage}
              onSelect={onSelect}
            />
          )}
        </li>
      ))}
    </ul>
  );
}

export function ReaderSidebar({
  open,
  width,
  onWidthChange,
  onClose,
  activeTab,
  onTabChange,
  doc,
  currentPage,
  totalPages,
  outline,
  bookmarks,
  notes,
  bookTitle,
  book,
  highlights,
  onHighlightNote,
  onDeleteHighlight,
  onGoToPage,
  onAddBookmark,
  onDeleteBookmark,
  onAddNote,
  onUpdateNote,
  onDeleteNote,
}: ReaderSidebarProps) {
  const [bookmarkLabel, setBookmarkLabel] = useState('');
  const [noteInput, setNoteInput] = useState('');
  const [editingNoteId, setEditingNoteId] = useState<string | null>(null);
  const [editingContent, setEditingContent] = useState('');

  if (!open) return null;

  const startResize = (e: React.MouseEvent) => {
    e.preventDefault();
    const startX = e.clientX;
    const startW = width;
    const onMove = (ev: MouseEvent) => {
      const next = Math.max(256, Math.min(480, startW + (ev.clientX - startX)));
      onWidthChange(next);
    };
    const onUp = () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  };

  const tabs: { id: SidebarTab; label: string; icon: typeof ListTree; count?: number }[] = [
    { id: 'toc', label: 'Contents', icon: ListTree },
    { id: 'thumbs', label: 'Pages', icon: Grid },
    { id: 'bookmarks', label: 'Marks', icon: BookmarkIcon, count: bookmarks.length || undefined },
    { id: 'notes', label: 'Notes', icon: StickyNote, count: notes.length || undefined },
    { id: 'search', label: 'Find', icon: Search },
  ];

  const handleSelectPage = (p: number) => {
    onGoToPage(p);
    if (window.innerWidth < 768) {
      onClose();
    }
  };

  const asideStyle = { '--sidebar-w': `${width}px` } as CSSProperties;

  return (
    <>
      {/* Backdrop on mobile */}
      <div
        className="md:hidden fixed inset-0 z-40 bg-black/50"
        onClick={onClose}
        aria-hidden="true"
      />

      <aside
        style={asideStyle}
        className="fixed md:relative inset-y-0 left-0 z-50 md:z-30 w-[86vw] max-w-[340px] md:w-[var(--sidebar-w)] md:max-w-none bg-bg border-r border-border flex flex-col shrink-0 h-full pt-safe pb-safe"
        aria-label="Reader sidebar"
      >
        {/* Clean top title row */}
        <div className="flex items-center justify-between px-4 h-12 border-b border-border shrink-0">
          <h2 className="text-sm font-semibold tracking-tight text-fg truncate">
            {TAB_TITLES[activeTab]}
          </h2>
          <button
            type="button"
            onClick={onClose}
            className="btn-icon -mr-2"
            aria-label="Close sidebar"
          >
            <X className="w-4 h-4" strokeWidth={1.75} />
          </button>
        </div>

        {/* Balanced 5-column icon-over-label segmented tabs (zero truncation at 256px) */}
        <div
          className="grid grid-cols-5 border-b border-border shrink-0"
          role="tablist"
          aria-label="Sidebar sections"
        >
          {tabs.map((tab) => {
            const Icon = tab.icon;
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => onTabChange(tab.id)}
                className={`relative flex flex-col items-center justify-center gap-1 py-2.5 min-h-[52px] text-[10px] tracking-wide transition-colors ${
                  active
                    ? 'text-fg font-medium bg-surface-muted/70 after:absolute after:bottom-0 after:left-0 after:right-0 after:h-[2px] after:bg-fg'
                    : 'text-fg-secondary hover:text-fg hover:bg-surface-muted/40'
                }`}
              >
                <Icon className="w-4 h-4 shrink-0" strokeWidth={1.65} />
                <span>
                  {tab.label}
                  {tab.count ? ` (${tab.count})` : ''}
                </span>
              </button>
            );
          })}
        </div>

        {/* Tab content */}
        <div className="flex-1 overflow-y-auto p-3">
          {activeTab === 'toc' &&
            (outline.length > 0 ? (
              <OutlineTree
                nodes={outline}
                depth={0}
                currentPage={currentPage}
                onSelect={handleSelectPage}
              />
            ) : (
              <p className="text-xs text-fg-muted p-6 text-center leading-relaxed">
                No table of contents found in this PDF. Use Pages or Marks to jump around.
              </p>
            ))}

          {activeTab === 'thumbs' && (
            <div className="grid grid-cols-2 gap-2.5">
              {Array.from({ length: totalPages }, (_, i) => i + 1).map((p) => (
                <ThumbnailItem
                  key={p}
                  doc={doc}
                  pageNumber={p}
                  active={p === currentPage}
                  onSelect={handleSelectPage}
                />
              ))}
            </div>
          )}

          {/* Stays mounted so results survive switching tabs */}
          <div hidden={activeTab !== 'search'}>
            <SearchPanel key={doc.fingerprints[0]} doc={doc} onSelect={handleSelectPage} />
          </div>

          {(activeTab === 'bookmarks' || activeTab === 'notes') && bookmarks.length + notes.length + highlights.length > 0 && (
            <button
              type="button"
              onClick={() => downloadAnnotations(bookTitle, bookmarks, notes, highlights)}
              className="btn-secondary text-xs w-full min-h-[40px] mb-3 gap-2"
            >
              <Download className="w-3.5 h-3.5" strokeWidth={1.6} />
              Export notes and bookmarks
            </button>
          )}

          {activeTab === 'notes' && (
            <HighlightList
              highlights={highlights}
              onSelect={handleSelectPage}
              onNote={onHighlightNote}
              onDelete={onDeleteHighlight}
            />
          )}

          {activeTab === 'bookmarks' && (
            <div className="space-y-4">
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  onAddBookmark(bookmarkLabel.trim() || `Page ${currentPage}`);
                  setBookmarkLabel('');
                }}
                className="flex gap-2"
              >
                <input
                  value={bookmarkLabel}
                  onChange={(e) => setBookmarkLabel(e.target.value)}
                  placeholder={`Label for page ${currentPage}...`}
                  className="input-field text-xs min-h-[40px] py-1.5"
                />
                <button type="submit" className="btn-primary text-xs px-3.5 min-h-[40px] shrink-0">
                  Add
                </button>
              </form>

              {bookmarks.length === 0 ? (
                <p className="text-xs text-fg-muted text-center py-6">No bookmarks yet.</p>
              ) : (
                <ul className="divide-y divide-border border-t border-border">
                  {bookmarks.map((bm) => (
                    <li key={bm.id} className="flex items-center justify-between gap-2 py-2.5">
                      <button
                        type="button"
                        onClick={() => handleSelectPage(bm.pageNumber)}
                        className="text-left min-w-0 flex-1 py-1 hover:underline underline-offset-2"
                      >
                        <div className="text-xs font-medium text-fg truncate">
                          {bm.label || `Page ${bm.pageNumber}`}
                        </div>
                        <div className="text-[11px] text-fg-muted tabular-nums mt-0.5">
                          Page {bm.pageNumber}
                        </div>
                      </button>
                      <button
                        type="button"
                        onClick={() => onDeleteBookmark(bm.id)}
                        className="btn-icon min-w-[44px] min-h-[44px] md:min-w-[32px] md:min-h-[32px]"
                        aria-label="Delete bookmark"
                      >
                        <Trash2 className="w-3.5 h-3.5" strokeWidth={1.6} />
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}

          {activeTab === 'notes' && (
            <div className="space-y-4">
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  if (!noteInput.trim()) return;
                  onAddNote(noteInput.trim());
                  setNoteInput('');
                }}
                className="space-y-2"
              >
                <textarea
                  value={noteInput}
                  onChange={(e) => setNoteInput(e.target.value)}
                  rows={3}
                  placeholder={`Write a note for page ${currentPage}...`}
                  className="input-field text-xs resize-y"
                />
                <button
                  type="submit"
                  disabled={!noteInput.trim()}
                  className="btn-primary text-xs w-full min-h-[40px]"
                >
                  Save Note (Page {currentPage})
                </button>
              </form>

              {notes.length === 0 ? (
                <p className="text-xs text-fg-muted text-center py-6">No notes yet.</p>
              ) : (
                <ul className="space-y-2.5">
                  {notes.map((n) => {
                    const isEditing = editingNoteId === n.id;
                    return (
                      <li key={n.id} className="border border-border rounded-sm p-3 space-y-2">
                        <div className="flex items-center justify-between gap-2">
                          <button
                            type="button"
                            onClick={() => handleSelectPage(n.pageNumber)}
                            className="text-[11px] font-medium text-fg-secondary hover:text-fg tabular-nums"
                          >
                            Page {n.pageNumber}
                          </button>
                          <div className="flex items-center gap-0.5 -mr-1">
                            {isEditing ? (
                              <button
                                type="button"
                                onClick={() => {
                                  if (editingContent.trim()) {
                                    onUpdateNote(n.id, editingContent.trim());
                                  }
                                  setEditingNoteId(null);
                                }}
                                className="btn-icon min-w-[44px] min-h-[44px] md:min-w-[32px] md:min-h-[32px]"
                                aria-label="Save edited note"
                              >
                                <Check className="w-3.5 h-3.5" />
                              </button>
                            ) : (
                              <button
                                type="button"
                                onClick={() => {
                                  setEditingNoteId(n.id);
                                  setEditingContent(n.content);
                                }}
                                className="btn-icon min-w-[44px] min-h-[44px] md:min-w-[32px] md:min-h-[32px]"
                                aria-label="Edit note"
                              >
                                <Pencil className="w-3.5 h-3.5" />
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => onDeleteNote(n.id)}
                              className="btn-icon min-w-[44px] min-h-[44px] md:min-w-[32px] md:min-h-[32px]"
                              aria-label="Delete note"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </div>

                        {isEditing ? (
                          <textarea
                            value={editingContent}
                            onChange={(e) => setEditingContent(e.target.value)}
                            rows={3}
                            className="input-field text-xs"
                          />
                        ) : (
                          <p className="text-xs text-fg whitespace-pre-wrap leading-relaxed">
                            {n.content}
                          </p>
                        )}
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>
          )}
        </div>

        {book && <OfflineButton book={book} />}

        {/* Desktop resize handle */}
        <div
          onMouseDown={startResize}
          className="hidden md:block absolute top-0 bottom-0 -right-1 w-2 cursor-col-resize hover:bg-fg/15 transition-colors"
          role="separator"
          aria-orientation="vertical"
          aria-label="Resize sidebar"
        />
      </aside>
    </>
  );
}
