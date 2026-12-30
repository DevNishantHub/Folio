import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { api } from '../services/api';
import { BookCover } from '../components/BookCover';
import { formatRelativeTime } from '../lib/format';

export function RecentPage() {
  const recentQuery = useQuery({
    queryKey: ['books', 'recent', 30],
    queryFn: () => api.recentBooks(30),
  });

  const historyQuery = useQuery({
    queryKey: ['reading', 'history'],
    queryFn: () => api.getHistory(30),
  });

  const recentBooks = recentQuery.data?.books ?? [];
  const history = historyQuery.data?.history ?? [];

  return (
    <div className="space-y-10 max-w-4xl">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight text-fg">Recent</h1>
        <p className="text-xs text-fg-secondary mt-1">Books you opened recently and reading history.</p>
      </div>

      <section className="space-y-4">
        <h2 className="text-xs uppercase tracking-widest text-fg-muted">In Progress</h2>
        {recentQuery.isLoading ? (
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
            {Array.from({ length: 4 }).map((_, i) => (
              <div key={i} className="aspect-[2/3] skeleton" />
            ))}
          </div>
        ) : recentBooks.length === 0 ? (
          <p className="text-sm text-fg-secondary border border-border p-6">
            Open any book from your library to track reading progress here.
          </p>
        ) : (
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-x-4 gap-y-6">
            {recentBooks.map((book) => (
              <Link key={book.id} to={`/read/${book.id}`} className="group min-w-0">
                <BookCover book={book} />
                <div className="mt-2 h-[2px] w-full bg-surface-muted overflow-hidden">
                  <div className="h-full bg-fg" style={{ width: `${Math.min(100, book.percentage || 0)}%` }} />
                </div>
                <div className="mt-2 text-sm font-medium text-fg truncate group-hover:underline underline-offset-2">
                  {book.title}
                </div>
                <div className="text-xs text-fg-muted tabular-nums">
                  Page {book.currentPage}
                  {book.pageCount > 0 ? ` / ${book.pageCount}` : ''} · {formatRelativeTime(book.lastOpenedAt)}
                </div>
              </Link>
            ))}
          </div>
        )}
      </section>

      <section className="space-y-3">
        <h2 className="text-xs uppercase tracking-widest text-fg-muted">Reading Log</h2>
        {historyQuery.isLoading ? (
          <div className="space-y-2">
            {Array.from({ length: 5 }).map((_, i) => (
              <div key={i} className="h-10 skeleton" />
            ))}
          </div>
        ) : history.length === 0 ? (
          <p className="text-sm text-fg-secondary border border-border p-6">No reading sessions logged yet.</p>
        ) : (
          <div className="border-t border-border divide-y divide-border">
            {history.map((entry) => (
              <Link
                key={entry.id}
                to={`/read/${entry.bookId}`}
                className="flex items-center justify-between gap-4 py-3 hover:bg-surface-muted/50 px-1 transition-colors"
              >
                <div className="min-w-0">
                  <div className="text-sm text-fg truncate">{entry.title}</div>
                  {entry.author && (
                    <div className="text-xs text-fg-secondary truncate">{entry.author}</div>
                  )}
                </div>
                <div className="text-right shrink-0 text-xs text-fg-muted tabular-nums">
                  <div>Page {entry.pageNumber}</div>
                  <div>{formatRelativeTime(entry.openedAt)}</div>
                </div>
              </Link>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
