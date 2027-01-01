import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useWindowVirtualizer } from '@tanstack/react-virtual';
import {
  FolderOpen,
  LayoutGrid,
  List,
  RefreshCw,
  Search,
  X,
} from 'lucide-react';
import { api } from '../services/api';
import { BookCover } from '../components/BookCover';
import { DriveFolderModal } from '../components/DriveFolderModal';
import { useToast } from '../components/Toast';
import { BookGridCard, BookListRow } from '../library/BookCard';
import { BookEditModal } from '../library/BookEditModal';
import { UploadButton } from '../library/UploadButton';
import { formatRelativeTime } from '../lib/format';
import type { Book, SortOption, UserProfile, ViewMode } from '../types';

interface LibraryPageProps {
  user: UserProfile;
}

const VIEW_MODE_KEY = 'folio_view_mode';
const PAGE_SIZE = 100;

function useDebouncedValue(value: string, delayMs: number): string {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const id = window.setTimeout(() => setDebounced(value), delayMs);
    return () => window.clearTimeout(id);
  }, [value, delayMs]);
  return debounced;
}

function useGridColumns(): number {
  const getCols = () => {
    if (typeof window === 'undefined') return 5;
    const w = window.innerWidth;
    if (w >= 1280) return 6;
    if (w >= 1024) return 5;
    if (w >= 768) return 4;
    if (w >= 480) return 3;
    return 2;
  };
  const [cols, setCols] = useState(getCols);
  useEffect(() => {
    const onResize = () => setCols(getCols());
    window.addEventListener('resize', onResize, { passive: true });
    return () => window.removeEventListener('resize', onResize);
  }, []);
  return cols;
}

export function LibraryPage({ user }: LibraryPageProps) {
  const [searchInput, setSearchInput] = useState('');
  const search = useDebouncedValue(searchInput, 250);
  const [sort, setSort] = useState<SortOption>('recent');
  const [collectionId, setCollectionId] = useState('');
  const [folderFilter, setFolderFilter] = useState('');
  const [viewMode, setViewMode] = useState<ViewMode>(() => {
    try {
      return localStorage.getItem(VIEW_MODE_KEY) === 'list' ? 'list' : 'grid';
    } catch {
      return 'grid';
    }
  });
  const [folderModalOpen, setFolderModalOpen] = useState(false);
  const [editingBook, setEditingBook] = useState<Book | null>(null);

  const queryClient = useQueryClient();
  const { notify } = useToast();
  const cols = useGridColumns();

  useEffect(() => {
    try {
      localStorage.setItem(VIEW_MODE_KEY, viewMode);
    } catch {
      // ignore
    }
  }, [viewMode]);

  const booksQuery = useInfiniteQuery({
    queryKey: ['books', { q: search, sort, collectionId, folder: folderFilter }],
    initialPageParam: 0,
    queryFn: ({ pageParam }) =>
      api.listBooks({
        q: search || undefined,
        sort,
        collectionId: collectionId || undefined,
        folder: folderFilter || undefined,
        limit: PAGE_SIZE,
        offset: pageParam,
      }),
    getNextPageParam: (last) => {
      const next = last.offset + last.books.length;
      return last.books.length > 0 && next < last.total ? next : undefined;
    },
    enabled: Boolean(user.rootFolderId),
  });

  const recentQuery = useQuery({
    queryKey: ['books', 'recent'],
    queryFn: () => api.recentBooks(8),
    enabled: Boolean(user.rootFolderId) && !search && !collectionId && !folderFilter,
  });

  const foldersQuery = useQuery({
    queryKey: ['books', 'folders'],
    queryFn: api.listBookFolders,
    enabled: Boolean(user.rootFolderId),
  });

  const collectionsQuery = useQuery({
    queryKey: ['collections'],
    queryFn: api.listCollections,
  });

  const syncMutation = useMutation({
    mutationFn: api.syncBooks,
    onSuccess: async (res) => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['books'] }),
        queryClient.invalidateQueries({ queryKey: ['auth', 'me'] }),
      ]);
      notify(
        res.truncated
          ? `Folder too large to scan fully. Synced ${res.totalFound} books; nothing was removed.`
          : `Synced ${res.totalFound} books (${res.added} added, ${res.updated} updated, ${res.removed} removed).`
      );
    },
    onError: (err) => {
      notify(err instanceof Error ? err.message : 'Sync failed.');
    },
  });

  // Offset paging can repeat a book if the order changes between pages.
  const books = useMemo(() => {
    const all = booksQuery.data?.pages.flatMap((p) => p.books) ?? [];
    return [...new Map(all.map((b) => [b.id, b])).values()];
  }, [booksQuery.data]);
  const total = booksQuery.data?.pages[0]?.total ?? 0;
  const recentBooks = recentQuery.data?.books ?? [];
  const continueBook = recentBooks.length > 0 ? recentBooks[0] : null;
  const folders = foldersQuery.data?.folders ?? [];
  const collections = collectionsQuery.data?.collections ?? [];

  const rowCount = viewMode === 'grid' ? Math.ceil(books.length / cols) : books.length;
  const listRef = useRef<HTMLDivElement>(null);

  const estimateRowHeight = useMemo(() => {
    if (viewMode === 'list') return 88;
    const containerW = listRef.current?.clientWidth || (typeof window !== 'undefined' ? Math.min(window.innerWidth - 32, 1232) : 1024);
    const gap = containerW >= 640 ? 20 : 16;
    const cardW = (containerW - gap * (cols - 1)) / Math.max(1, cols);
    // 2:3 cover height + progress bar + title/author/meta + row bottom padding
    return Math.round(cardW * 1.5 + 128);
  }, [viewMode, cols]);

  // Distance from the top of the document to the list, needed for window scrolling.
  const [scrollMargin, setScrollMargin] = useState(0);
  useLayoutEffect(() => {
    const el = listRef.current;
    if (!el) return;
    const top = Math.round(el.getBoundingClientRect().top + window.scrollY);
    if (top !== scrollMargin) setScrollMargin(top);
  });

  const rowVirtualizer = useWindowVirtualizer({
    count: rowCount,
    scrollMargin,
    estimateSize: () => estimateRowHeight,
    overscan: 3,
    enabled: books.length > 48,
  });

  // Re-measure when grid column count or view mode changes so rows never overlap
  useEffect(() => {
    if (books.length > 48) {
      rowVirtualizer.measure();
    }
  }, [cols, viewMode, books.length, rowVirtualizer]);

  const shouldVirtualize = books.length > 48;

  const { hasNextPage, isFetchingNextPage, isFetchNextPageError, fetchNextPage } = booksQuery;
  const loadMoreRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = loadMoreRef.current;
    if (!el || !hasNextPage || isFetchingNextPage || isFetchNextPageError) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries[0]?.isIntersecting) void fetchNextPage();
      },
      { rootMargin: '800px' }
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [hasNextPage, isFetchingNextPage, isFetchNextPageError, fetchNextPage, books.length]);
  const hasFilters = Boolean(search || collectionId || folderFilter);

  const activeFolderLabel = useMemo(
    () => user.rootFolderName || (user.rootFolderId ? 'Selected folder' : ''),
    [user.rootFolderId, user.rootFolderName]
  );

  // Onboarding state when no Drive folder is chosen yet
  if (!user.rootFolderId) {
    return (
      <div className="max-w-lg mx-auto py-16 text-center space-y-5">
        <FolderOpen className="w-8 h-8 mx-auto text-fg-secondary" strokeWidth={1.5} />
        <div className="space-y-2">
          <h1 className="text-xl font-semibold tracking-tight text-fg">
            Choose your Google Drive folder
          </h1>
          <p className="text-sm text-fg-secondary leading-relaxed">
            Select the folder in your Google Drive where you keep your PDF books. Folio will index
            metadata and stream pages securely on demand.
          </p>
        </div>
        <button type="button" onClick={() => setFolderModalOpen(true)} className="btn-primary">
          Select Library Folder
        </button>

        <DriveFolderModal
          open={folderModalOpen}
          onClose={() => setFolderModalOpen(false)}
          onSelected={() => syncMutation.mutate()}
        />
      </div>
    );
  }

  return (
    <div className="space-y-5 sm:space-y-8 min-w-0">
      {/* Header row */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div className="min-w-0">
          <h1 className="text-2xl font-semibold tracking-tight text-fg">Library</h1>
          <p className="text-xs text-fg-secondary mt-1 truncate">
            {activeFolderLabel}
            {user.lastSyncedAt ? ` · Synced ${formatRelativeTime(user.lastSyncedAt)}` : ''}
          </p>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => setFolderModalOpen(true)}
            className="btn-secondary text-xs px-3"
          >
            <FolderOpen className="w-3.5 h-3.5" strokeWidth={1.75} />
            <span className="hidden sm:inline">Change Folder</span>
            <span className="sm:hidden">Folder</span>
          </button>
          <UploadButton />
          <button
            type="button"
            onClick={() => syncMutation.mutate()}
            disabled={syncMutation.isPending}
            className="btn-primary text-xs px-3.5"
          >
            <RefreshCw
              className={`w-3.5 h-3.5 ${syncMutation.isPending ? 'animate-spin' : ''}`}
              strokeWidth={1.75}
            />
            <span>{syncMutation.isPending ? 'Syncing...' : 'Sync'}</span>
          </button>
        </div>
      </div>

      {/* Continue Reading spotlight */}
      {continueBook && !hasFilters && (
        <section aria-label="Continue reading" className="border-t border-b border-border py-4 sm:py-5">
          <div className="text-[11px] uppercase tracking-widest text-fg-muted mb-3">
            Continue Reading
          </div>
          <div className="flex items-center gap-4 sm:gap-6">
            <Link to={`/read/${continueBook.id}`} className="w-20 shrink-0">
              <BookCover book={continueBook} compact />
            </Link>
            <div className="min-w-0 flex-1 space-y-1.5">
              <Link to={`/read/${continueBook.id}`}>
                <h2 className="text-base sm:text-lg font-medium text-fg leading-snug line-clamp-2 hover:underline underline-offset-2">
                  {continueBook.title}
                </h2>
              </Link>
              {continueBook.author && (
                <p className="text-xs sm:text-sm text-fg-secondary truncate">{continueBook.author}</p>
              )}
              <div className="flex items-center gap-3 text-xs text-fg-muted pt-0.5 tabular-nums">
                <span>
                  Page {continueBook.currentPage}
                  {continueBook.pageCount > 0 ? ` of ${continueBook.pageCount}` : ''}
                </span>
                {continueBook.percentage > 0 && (
                  <span>{Math.round(continueBook.percentage)}%</span>
                )}
              </div>
              <div className="max-w-xs h-[2px] bg-surface-muted overflow-hidden" aria-hidden="true">
                <div
                  className="h-full bg-fg transition-[width]"
                  style={{ width: `${Math.min(100, Math.round(continueBook.percentage || 0))}%` }}
                />
              </div>
              <div className="pt-2">
                <Link to={`/read/${continueBook.id}`} className="btn-primary text-xs px-5 py-1.5 min-h-[44px]">
                  Resume
                </Link>
              </div>
            </div>
          </div>
        </section>
      )}

      {/* Recently opened horizontal strip */}
      {recentBooks.length > 1 && !hasFilters && (
        <section aria-label="Recently opened" className="space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="text-xs uppercase tracking-widest text-fg-muted">Recently Opened</h2>
            <Link to="/recent" className="text-xs text-fg-secondary hover:text-fg underline-offset-2 hover:underline">
              View all
            </Link>
          </div>
          <div className="flex gap-3 sm:gap-4 overflow-x-auto no-scrollbar pb-1 -mx-4 px-4 sm:mx-0 sm:px-0">
            {recentBooks.slice(1, 7).map((book) => (
              <Link
                key={book.id}
                to={`/read/${book.id}`}
                className="w-[104px] sm:w-[120px] shrink-0 group"
              >
                <BookCover book={book} compact />
                <div className="mt-1.5 text-xs text-fg truncate group-hover:underline underline-offset-2">
                  {book.title}
                </div>
                <div className="text-[11px] text-fg-muted tabular-nums">
                  {Math.round(book.percentage || 0)}%
                </div>
              </Link>
            ))}
          </div>
        </section>
      )}

      {/* Controls: search, filters, sort, view toggle */}
      <section className="space-y-3" aria-label="Library controls">
        <div className="flex flex-col sm:flex-row gap-2.5">
          <div className="relative flex-1 min-w-0">
            <Search
              className="w-4 h-4 text-fg-muted absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
              strokeWidth={1.75}
            />
            <input
              type="search"
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
              placeholder="Search title, author, or subject..."
              className="input-field pl-9 pr-9"
              aria-label="Search books"
            />
            {searchInput && (
              <button
                type="button"
                onClick={() => setSearchInput('')}
                className="absolute right-0 top-1/2 -translate-y-1/2 p-3.5 text-fg-muted hover:text-fg"
                aria-label="Clear search"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <select
              value={sort}
              onChange={(e) => setSort(e.target.value as SortOption)}
              className="select-field flex-1 sm:flex-initial min-w-[152px]"
              aria-label="Sort books"
            >
              <option value="recent">Recently opened</option>
              <option value="added">Recently added</option>
              <option value="title">Title</option>
              <option value="author">Author</option>
            </select>

            <div className="flex border border-border rounded-sm overflow-hidden shrink-0 h-11">
              <button
                type="button"
                onClick={() => setViewMode('grid')}
                className={`w-11 h-full flex items-center justify-center transition-colors ${
                  viewMode === 'grid' ? 'bg-btn-primary-bg text-btn-primary-fg' : 'text-fg-secondary hover:bg-surface-muted'
                }`}
                aria-label="Grid view"
                aria-pressed={viewMode === 'grid'}
              >
                <LayoutGrid className="w-4 h-4" strokeWidth={1.75} />
              </button>
              <button
                type="button"
                onClick={() => setViewMode('list')}
                className={`w-11 h-full flex items-center justify-center border-l border-border transition-colors ${
                  viewMode === 'list' ? 'bg-btn-primary-bg text-btn-primary-fg' : 'text-fg-secondary hover:bg-surface-muted'
                }`}
                aria-label="List view"
                aria-pressed={viewMode === 'list'}
              >
                <List className="w-4 h-4" strokeWidth={1.75} />
              </button>
            </div>
          </div>
        </div>

        {/* Optional Collection & Folder filter strip */}
        {(collections.length > 0 || folders.length > 1) && (
          <div className="flex items-center gap-2 overflow-x-auto no-scrollbar pb-0.5">
            <select
              value={collectionId}
              onChange={(e) => setCollectionId(e.target.value)}
              className="select-field py-1.5 text-xs shrink-0 max-w-[60vw]"
              aria-label="Filter by collection"
            >
              <option value="">All collections</option>
              {collections.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name} ({c.bookCount})
                </option>
              ))}
            </select>

            {folders.length > 1 && (
              <select
                value={folderFilter}
                onChange={(e) => setFolderFilter(e.target.value)}
                className="select-field py-1.5 text-xs shrink-0 max-w-[60vw]"
                aria-label="Filter by folder"
              >
                <option value="">All folders</option>
                {folders.map((f) => (
                  <option key={f} value={f}>
                    {f === '/' ? 'Root folder' : f}
                  </option>
                ))}
              </select>
            )}

            {hasFilters && (
              <button
                type="button"
                onClick={() => {
                  setSearchInput('');
                  setCollectionId('');
                  setFolderFilter('');
                }}
                className="text-xs text-fg-secondary hover:text-fg underline underline-offset-2 px-2 shrink-0"
              >
                Clear filters
              </button>
            )}

            <span className="ml-auto text-xs text-fg-muted shrink-0 tabular-nums">
              {total} {total === 1 ? 'book' : 'books'}
            </span>
          </div>
        )}
      </section>

      {/* Books Grid / List */}
      <section ref={listRef} aria-label="Books">
        {booksQuery.isLoading ? (
          <div className="grid grid-cols-2 min-[480px]:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 gap-x-4 gap-y-7 sm:gap-x-5 sm:gap-y-8">
            {Array.from({ length: 12 }).map((_, i) => (
              <div key={i} className="space-y-2">
                <div className="aspect-[2/3] w-full skeleton" />
                <div className="h-3.5 w-3/4 skeleton" />
                <div className="h-3 w-1/2 skeleton" />
              </div>
            ))}
          </div>
        ) : booksQuery.isError && books.length === 0 ? (
          <div className="border border-border py-12 px-4 text-center space-y-3">
            <p className="text-sm text-fg-secondary">Failed to load your library.</p>
            <button type="button" onClick={() => booksQuery.refetch()} className="btn-secondary">
              Retry
            </button>
          </div>
        ) : books.length === 0 ? (
          <div className="border border-border py-16 px-4 text-center space-y-3">
            <h3 className="text-base font-medium text-fg">
              {hasFilters ? 'No matching books' : 'No PDF books found'}
            </h3>
            <p className="text-sm text-fg-secondary max-w-md mx-auto">
              {hasFilters
                ? 'Try clearing your search or selecting a different collection or folder.'
                : 'Add PDF files to your selected Google Drive folder, then click Sync.'}
            </p>
            {!hasFilters && (
              <button
                type="button"
                onClick={() => syncMutation.mutate()}
                disabled={syncMutation.isPending}
                className="btn-primary mt-2"
              >
                {syncMutation.isPending ? 'Syncing...' : 'Sync Now'}
              </button>
            )}
          </div>
        ) : shouldVirtualize ? (
          <div
            style={{
              height: `${rowVirtualizer.getTotalSize()}px`,
              width: '100%',
              position: 'relative',
            }}
          >
            {rowVirtualizer.getVirtualItems().map((virtualRow) => {
              if (viewMode === 'list') {
                const book = books[virtualRow.index];
                if (!book) return null;
                return (
                  <div
                    key={book.id}
                    data-index={virtualRow.index}
                    ref={rowVirtualizer.measureElement}
                    style={{
                      position: 'absolute',
                      top: 0,
                      left: 0,
                      width: '100%',
                      transform: `translateY(${virtualRow.start - rowVirtualizer.options.scrollMargin}px)`,
                    }}
                  >
                    <BookListRow book={book} onEdit={setEditingBook} />
                  </div>
                );
              }
              const start = virtualRow.index * cols;
              const slice = books.slice(start, start + cols);
              return (
                <div
                  key={virtualRow.key}
                  data-index={virtualRow.index}
                  ref={rowVirtualizer.measureElement}
                  style={{
                    position: 'absolute',
                    top: 0,
                    left: 0,
                    width: '100%',
                    transform: `translateY(${virtualRow.start - rowVirtualizer.options.scrollMargin}px)`,
                    gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))`,
                  }}
                  className="grid gap-x-4 sm:gap-x-5 pb-8"
                >
                  {slice.map((book) => (
                    <BookGridCard key={book.id} book={book} onEdit={setEditingBook} />
                  ))}
                </div>
              );
            })}
          </div>
        ) : viewMode === 'grid' ? (
          <div className="grid grid-cols-2 min-[480px]:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 gap-x-4 gap-y-7 sm:gap-x-5 sm:gap-y-8">
            {books.map((book) => (
              <BookGridCard key={book.id} book={book} onEdit={setEditingBook} />
            ))}
          </div>
        ) : (
          <div className="border-t border-border">
            {books.map((book) => (
              <BookListRow key={book.id} book={book} onEdit={setEditingBook} />
            ))}
          </div>
        )}
        {hasNextPage && (
          <div ref={loadMoreRef} className="py-6 text-center">
            <button
              type="button"
              onClick={() => void fetchNextPage()}
              disabled={isFetchingNextPage}
              className="btn-secondary text-xs"
            >
              {isFetchingNextPage ? 'Loading...' : 'Load more'}
            </button>
          </div>
        )}
      </section>

      <DriveFolderModal
        open={folderModalOpen}
        onClose={() => setFolderModalOpen(false)}
        onSelected={() => syncMutation.mutate()}
      />

      <BookEditModal
        book={editingBook}
        open={Boolean(editingBook)}
        onClose={() => setEditingBook(null)}
      />
    </div>
  );
}
