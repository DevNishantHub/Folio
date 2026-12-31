import * as pdfjsLib from 'pdfjs-dist';
import type { PDFDocumentProxy } from 'pdfjs-dist';
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import { getSessionToken } from '../services/api';

pdfjsLib.GlobalWorkerOptions.workerSrc = workerUrl;

export type { PDFDocumentProxy };

export interface OutlineNode {
  title: string;
  pageNumber: number | null;
  items: OutlineNode[];
}

export interface ExtractedPdfMetadata {
  title?: string;
  author?: string;
  subject?: string;
  pageCount: number;
}

/**
 * Opens a remote PDF stream using HTTP Range requests so PDF.js only downloads
 * the byte ranges needed for the current view.
 */
export function openPdfStream(url: string, data?: ArrayBuffer) {
  if (data) return pdfjsLib.getDocument({ data, isEvalSupported: false });
  const token = getSessionToken();
  return pdfjsLib.getDocument({
    url,
    withCredentials: true,
    httpHeaders: token ? { Authorization: `Bearer ${token}` } : undefined,
    disableAutoFetch: true,
    disableStream: false,
    rangeChunkSize: 131072, // 128 KiB range chunks — fast on mobile & gentle on Drive API
    isEvalSupported: false,
  });
}

/**
 * Extracts standard PDF Info dictionary metadata without modifying the file.
 */
export async function extractPdfMetadata(doc: PDFDocumentProxy): Promise<ExtractedPdfMetadata> {
  const result: ExtractedPdfMetadata = { pageCount: doc.numPages };
  try {
    const meta = await doc.getMetadata();
    const info = meta?.info as Record<string, unknown> | undefined;
    if (info) {
      if (typeof info.Title === 'string' && info.Title.trim()) {
        result.title = info.Title.trim();
      }
      if (typeof info.Author === 'string' && info.Author.trim()) {
        result.author = info.Author.trim();
      }
      if (typeof info.Subject === 'string' && info.Subject.trim()) {
        result.subject = info.Subject.trim();
      }
    }
  } catch {
    // metadata dictionary is optional
  }
  return result;
}

/**
 * Renders page 1 onto a small offscreen canvas and encodes a compact JPEG thumbnail
 * suitable for storing in PostgreSQL (well under the 250 KB server limit).
 */
export async function renderCoverThumbnail(doc: PDFDocumentProxy, maxWidth = 360): Promise<Blob | null> {
  let page = null;
  try {
    page = await doc.getPage(1);
    const baseViewport = page.getViewport({ scale: 1 });
    const scale = Math.min(1.5, maxWidth / Math.max(baseViewport.width, 1));
    const viewport = page.getViewport({ scale });

    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.floor(viewport.width));
    canvas.height = Math.max(1, Math.floor(viewport.height));
    const ctx = canvas.getContext('2d', { alpha: false });
    if (!ctx) return null;

    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    await page.render({ canvasContext: ctx, viewport }).promise;

    const blob = await new Promise<Blob | null>((resolve) => {
      canvas.toBlob(resolve, 'image/jpeg', 0.72);
    });

    // Release canvas backing memory immediately.
    canvas.width = 0;
    canvas.height = 0;
    return blob && blob.size > 0 && blob.size <= 240 * 1024 ? blob : null;
  } catch {
    return null;
  } finally {
    page?.cleanup();
  }
}

/**
 * Resolves the PDF outline (Table of Contents) into page numbers.
 */
export async function loadPdfOutline(doc: PDFDocumentProxy): Promise<OutlineNode[]> {
  try {
    const raw = await doc.getOutline();
    if (!raw || raw.length === 0) return [];

    const resolveNodes = async (items: typeof raw): Promise<OutlineNode[]> => {
      const out: OutlineNode[] = [];
      for (const item of items) {
        let pageNumber: number | null = null;
        try {
          if (item.dest) {
            const dest =
              typeof item.dest === 'string' ? await doc.getDestination(item.dest) : item.dest;
            if (Array.isArray(dest) && dest[0]) {
              const pageIndex = await doc.getPageIndex(dest[0] as Parameters<PDFDocumentProxy['getPageIndex']>[0]);
              pageNumber = pageIndex + 1;
            }
          }
        } catch {
          pageNumber = null;
        }
        const children = item.items?.length ? await resolveNodes(item.items) : [];
        out.push({ title: item.title || 'Untitled section', pageNumber, items: children });
      }
      return out;
    };

    return await resolveNodes(raw);
  } catch {
    return [];
  }
}

export function isCancelledRenderError(err: unknown): boolean {
  return (
    err instanceof Error &&
    (err.name === 'RenderingCancelledException' ||
      err.message.toLowerCase().includes('cancelled'))
  );
}
