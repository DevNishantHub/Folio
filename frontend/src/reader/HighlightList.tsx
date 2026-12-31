import { Trash2 } from 'lucide-react';
import type { Highlight } from '../types';

export function HighlightList({ highlights, onSelect, onNote, onDelete }: {
  highlights: Highlight[];
  onSelect: (page: number) => void;
  onNote: (id: string, note: string) => void;
  onDelete: (id: string) => void;
}) {
  if (!highlights.length) {
    return <p className="text-xs text-fg-muted py-3">Select text on a page to highlight it.</p>;
  }
  return (
    <ul className="space-y-2.5 mb-4">
      {highlights.map((h) => (
        <li key={h.id} className="border border-border rounded-sm p-3 space-y-2">
          <div className="flex items-center justify-between">
            <button type="button" onClick={() => onSelect(h.pageNumber)} className="text-[11px] text-fg-secondary">
              Page {h.pageNumber}
            </button>
            <button type="button" onClick={() => onDelete(h.id)} className="btn-icon min-w-[32px] min-h-[32px]" aria-label="Delete highlight">
              <Trash2 className="w-3.5 h-3.5" />
            </button>
          </div>
          <blockquote className="text-xs text-fg border-l-2 border-border-strong pl-2 break-words">{h.selectedText}</blockquote>
          <textarea
            defaultValue={h.note}
            placeholder="Add a note"
            aria-label="Highlight note"
            rows={2}
            className="input-field text-xs"
            onBlur={(e) => e.target.value.trim() !== h.note && onNote(h.id, e.target.value.trim())}
          />
        </li>
      ))}
    </ul>
  );
}
