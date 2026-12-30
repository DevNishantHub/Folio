import React, { useState } from 'react';
import { api } from '../services/api';
import type { Book } from '../types';

interface BookCoverProps {
  book: Pick<Book, 'id' | 'title' | 'author' | 'hasCover' | 'coverVersion'>;
  className?: string;
  compact?: boolean;
}

/**
 * Renders a cached/proxied cover image with graceful fallback to a refined
 * monochrome editorial typographic cover.
 */
export const BookCover = React.memo(function BookCover({
  book,
  className = '',
  compact = false,
}: BookCoverProps) {
  const [failed, setFailed] = useState(false);

  if (book.hasCover && !failed) {
    return (
      <div
        className={`relative aspect-[2/3] w-full overflow-hidden bg-surface-muted border border-border book-cover-frame ${className}`}
      >
        <img
          src={api.bookCoverUrl(book.id, book.coverVersion)}
          alt={`Cover of ${book.title}`}
          loading="lazy"
          decoding="async"
          onError={() => setFailed(true)}
          className="h-full w-full object-cover"
        />
      </div>
    );
  }

  return (
    <div
      className={`relative aspect-[2/3] w-full overflow-hidden bg-surface border border-border book-cover-frame flex flex-col justify-between ${
        compact ? 'p-2.5' : 'p-4'
      } ${className}`}
      aria-hidden="true"
    >
      <div className="border-t border-fg/25 pt-2">
        <div
          className={`font-serif text-fg leading-snug line-clamp-4 break-words ${
            compact ? 'text-[11px]' : 'text-sm'
          }`}
        >
          {book.title}
        </div>
      </div>
      <div className="flex items-end justify-between gap-2 pt-2 border-t border-border">
        <span
          className={`text-fg-secondary truncate uppercase tracking-wider ${
            compact ? 'text-[9px]' : 'text-[10px]'
          }`}
        >
          {book.author || 'PDF'}
        </span>
      </div>
    </div>
  );
});
