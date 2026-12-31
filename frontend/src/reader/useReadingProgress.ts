import { useEffect, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { api } from '../services/api';
import { clamp } from '../lib/format';
import type { PDFDocumentProxy } from './pdfEngine';

interface Options {
  bookId: string | undefined;
  doc: PDFDocumentProxy | null;
  numPages: number;
  currentPage: number;
  setCurrentPage: (page: number) => void;
  savedPage: number | undefined;
  savedPageReady: boolean;
  onRestore: (page: number) => void;
}

/**
 * Restores the saved page, then persists later changes. Nothing is written
 * until the restore has happened, so page 1 can never overwrite real progress.
 */
export function useReadingProgress({
  bookId,
  doc,
  numPages,
  currentPage,
  setCurrentPage,
  savedPage,
  savedPageReady,
  onRestore,
}: Options) {
  const queryClient = useQueryClient();
  const [restoredDoc, setRestoredDoc] = useState<PDFDocumentProxy | null>(null);
  const restored = doc !== null && restoredDoc === doc;

  useEffect(() => {
    if (!bookId || !doc || restored || !savedPageReady) return;
    const page = clamp(savedPage ?? 1, 1, doc.numPages);
    setCurrentPage(page);
    setRestoredDoc(doc);
    api
      .saveProgress(bookId, { currentPage: page, totalPages: doc.numPages, logHistory: true })
      .catch(() => undefined);
    onRestore(page);
  }, [bookId, doc, restored, savedPage, savedPageReady, setCurrentPage, onRestore]);

  // Debounced persistence
  useEffect(() => {
    if (!bookId || !numPages || !restored) return;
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
  }, [bookId, currentPage, numPages, restored, queryClient]);

  // Flush on tab hide / page close / unmount
  const latestRef = useRef({ bookId, currentPage, numPages, restored });
  latestRef.current = { bookId, currentPage, numPages, restored };

  useEffect(() => {
    const flush = () => {
      const latest = latestRef.current;
      if (latest.restored && latest.bookId && latest.numPages > 0) {
        api
          .saveProgress(latest.bookId, { currentPage: latest.currentPage, totalPages: latest.numPages }, true)
          .catch(() => undefined);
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

  return { restored };
}
