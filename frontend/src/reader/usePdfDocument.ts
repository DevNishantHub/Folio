import { useCallback, useEffect, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { api } from '../services/api';
import type { Book } from '../types';
import {
  extractPdfMetadata,
  loadPdfOutline,
  openPdfStream,
  renderCoverThumbnail,
  type OutlineNode,
  type PDFDocumentProxy,
} from './pdfEngine';
import { savedPdf } from '../lib/offline';

/** Streams the PDF and exposes its outline, page ratios and load state. */
export function usePdfDocument(bookId: string | undefined) {
  const queryClient = useQueryClient();
  const [doc, setDoc] = useState<PDFDocumentProxy | null>(null);
  const [numPages, setNumPages] = useState(0);
  const [loadProgress, setLoadProgress] = useState(0);
  const [pdfError, setPdfError] = useState<string | null>(null);
  const [reloadNonce, setReloadNonce] = useState(0);
  const [outline, setOutline] = useState<OutlineNode[]>([]);
  const [pageRatios, setPageRatios] = useState<Record<number, number>>({});
  const defaultRatioRef = useRef(0.707);
  const reload = useCallback(() => setReloadNonce((n) => n + 1), []);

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

    const open = async () => {
      const saved = await savedPdf(bookId).catch(() => null);
      if (!active) return;
      loadingTask = openPdfStream(api.bookContentUrl(bookId), saved ?? undefined);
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

        const currentBook = queryClient.getQueryData<Book>(['book', bookId]);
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

        if (!currentBook?.coverVersion) {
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
    };
    void open();

    return () => {
      active = false;
      if (loadingTask) {
        loadingTask.destroy().catch(() => undefined);
      } else if (openedDoc) {
        openedDoc.destroy().catch(() => undefined);
      }
    };
  }, [bookId, reloadNonce, queryClient]);

  const handlePageSize = useCallback((p: number, w: number, h: number) => {
    if (w > 0 && h > 0) {
      const ratio = w / h;
      setPageRatios((prev) => {
        if (Math.abs((prev[p] ?? 0) - ratio) < 0.005) return prev;
        return { ...prev, [p]: ratio };
      });
    }
  }, []);

  return { doc, numPages, loadProgress, pdfError, reload, outline, pageRatios, defaultRatioRef, handlePageSize };
}
