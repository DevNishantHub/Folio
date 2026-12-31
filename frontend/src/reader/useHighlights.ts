import { useEffect, useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../services/api';
import { useToast } from '../components/Toast';
import { rotateRect, type Rect } from '../lib/geometry';
import type { Highlight } from '../types';

interface Selected { page: number; text: string; rects: Rect[] }

/** Highlights of one book, plus the text selection that can become one. */
export function useHighlights(bookId: string, rotation: number) {
  const queryClient = useQueryClient();
  const { notify } = useToast();
  const queryKey = ['highlights', bookId];
  const query = useQuery({ queryKey, queryFn: () => api.listHighlights(bookId) });
  const highlights = useMemo(() => query.data?.highlights ?? [], [query.data]);
  const byPage = useMemo(() => {
    const map = new Map<number, Highlight[]>();
    for (const h of highlights) map.set(h.pageNumber, [...(map.get(h.pageNumber) ?? []), h]);
    return map;
  }, [highlights]);

  const [selected, setSelected] = useState<Selected | null>(null);
  useEffect(() => {
    const onChange = () => {
      const sel = window.getSelection();
      const text = sel?.toString().trim();
      const anchor = sel?.anchorNode?.parentElement?.closest<HTMLElement>('[data-pdf-page]');
      if (!sel || !text || !anchor || !sel.rangeCount) return setSelected(null);
      const box = anchor.getBoundingClientRect();
      const clamp = (v: number) => Math.min(1, Math.max(0, v));
      // A selection running onto the next page is cut at this page's edge.
      const rects = Array.from(sel.getRangeAt(0).getClientRects())
        .filter((r) => r.width > 1 && r.bottom > box.top && r.top < box.bottom)
        .slice(0, 200)
        .map((r) => {
          const x = clamp((r.left - box.left) / box.width);
          const y = clamp((r.top - box.top) / box.height);
          const shown = { x, y, w: clamp((r.right - box.left) / box.width) - x, h: clamp((r.bottom - box.top) / box.height) - y };
          return rotateRect(shown, -rotation);
        })
        // Rotation arithmetic can leave values like -1e-17.
        .map((r) => ({ x: clamp(r.x), y: clamp(r.y), w: clamp(r.w), h: clamp(r.h) }));
      setSelected(rects.length ? { page: Number(anchor.dataset.pdfPage), text: text.slice(0, 3000), rects } : null);
    };
    document.addEventListener('selectionchange', onChange);
    return () => document.removeEventListener('selectionchange', onChange);
  }, [rotation]);

  const refresh = () => queryClient.invalidateQueries({ queryKey });
  const onError = () => notify('Could not save the highlight. Check your connection.');
  const add = useMutation({
    mutationFn: (s: Selected) => api.createHighlight(bookId, s.page, s.rects, s.text),
    onSuccess: () => {
      window.getSelection()?.removeAllRanges();
      notify('Highlighted');
      return refresh();
    },
    onError,
  });
  const setNote = useMutation({
    mutationFn: ({ id, note }: { id: string; note: string }) => api.updateHighlight(id, note),
    onSuccess: refresh,
    onError,
  });
  const remove = useMutation({ mutationFn: api.deleteHighlight, onSuccess: refresh, onError });

  return { highlights, byPage, selected, add, setNote, remove };
}
