import React from 'react';
import { Link } from 'react-router-dom';
import { MoreHorizontal } from 'lucide-react';
import { BookCover } from '../components/BookCover';
import { formatBytes, formatRelativeTime } from '../lib/format';
import type { Book } from '../types';

interface BookCardProps {
  book: Book;
  onEdit: (book: Book) => void;
}

/**
 * Flush-aligned bookshelf grid card inspired by Apple Books & Kavita:
 * - Title and author span the exact width of the cover image (no reserved gutter).
 * - Hairline monochrome reading progress bar sits cleanly between cover and text.
 * - Metadata + edit menu align horizontally along a consistent baseline row.
 */
export const BookGridCard = React.memo(function BookGridCard({ book, onEdit }: BookCardProps) {
  const pct = Math.round(book.percentage || 0);

  return (
    <article className="group flex flex-col h-full min-w-0">
      <Link to={`/read/${book.id}`} className="block focus-visible:outline-2">
        <BookCover book={book} />
      </Link>

      {/* Hairline progress rule flush with cover width */}
      <div className="mt-2 h-[2px] w-full bg-surface-muted overflow-hidden" aria-hidden="true">
        {pct > 0 && (
          <div
            className="h-full bg-fg transition-[width]"
            style={{ width: `${Math.min(100, pct)}%` }}
          />
        )}
      </div>

      <Link to={`/read/${book.id}`} className="mt-2 block min-w-0">
        <h3 className="text-[13px] sm:text-sm font-medium text-fg leading-snug line-clamp-2 break-words group-hover:underline underline-offset-2">
          {book.title}
        </h3>
        <p className="mt-0.5 text-xs text-fg-secondary truncate">
          {book.author || (book.pageCount > 0 ? `${book.pageCount} pages` : formatBytes(book.fileSize))}
        </p>
      </Link>

      <div className="mt-auto pt-1 flex items-center justify-between gap-2 min-h-[28px]">
        <div className="text-[11px] text-fg-muted flex items-center gap-1.5 tabular-nums truncate">
          {pct > 0 ? <span>{pct}%</span> : <span>Unread</span>}
          {book.author && book.pageCount > 0 && <span>· {book.pageCount}p</span>}
        </div>
        <button
          type="button"
          onClick={() => onEdit(book)}
          className="inline-flex items-center justify-center w-11 h-11 sm:w-7 sm:h-7 -mr-3 sm:-mr-1.5 text-fg-muted hover:text-fg hover:bg-surface-muted rounded-sm transition-colors sm:opacity-0 sm:group-hover:opacity-100 focus:opacity-100 shrink-0"
          aria-label={`Edit details for ${book.title}`}
          title="Edit details"
        >
          <MoreHorizontal className="w-4 h-4" strokeWidth={1.75} />
        </button>
      </div>
    </article>
  );
});

export const BookListRow = React.memo(function BookListRow({ book, onEdit }: BookCardProps) {
  const pct = Math.round(book.percentage || 0);

  return (
    <article className="flex items-center gap-3.5 sm:gap-4 py-3.5 border-b border-border group min-w-0">
      <Link to={`/read/${book.id}`} className="w-11 sm:w-12 shrink-0">
        <BookCover book={book} compact />
      </Link>

      <Link to={`/read/${book.id}`} className="min-w-0 flex-1">
        <h3 className="text-sm font-medium text-fg truncate group-hover:underline underline-offset-2">
          {book.title}
        </h3>
        <p className="text-xs text-fg-secondary truncate mt-0.5">
          {book.author || 'Unknown author'}
          {book.folderPath && book.folderPath !== '/' ? ` · ${book.folderPath}` : ''}
        </p>
        <div className="mt-1.5 flex items-center gap-2.5 text-[11px] text-fg-muted tabular-nums">
          {book.pageCount > 0 && <span>{book.pageCount}p</span>}
          <span>{formatBytes(book.fileSize)}</span>
          {book.lastOpenedAt && (
            <span className="hidden sm:inline">· Opened {formatRelativeTime(book.lastOpenedAt)}</span>
          )}
          <span className="sm:hidden">· {pct > 0 ? `${pct}%` : 'Unread'}</span>
        </div>
      </Link>

      <div className="hidden sm:flex flex-col items-end gap-1.5 w-24 shrink-0">
        <span className="text-xs text-fg-secondary tabular-nums">
          {pct > 0 ? `${pct}%` : 'Unread'}
        </span>
        <div className="h-[2px] w-full bg-surface-muted overflow-hidden">
          <div className="h-full bg-fg" style={{ width: `${Math.min(100, pct)}%` }} />
        </div>
      </div>

      <button
        type="button"
        onClick={() => onEdit(book)}
        className="btn-icon -mr-1.5 shrink-0"
        aria-label={`Edit details for ${book.title}`}
        title="Edit details"
      >
        <MoreHorizontal className="w-4 h-4" strokeWidth={1.75} />
      </button>
    </article>
  );
});
