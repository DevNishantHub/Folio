import { useEffect, useRef, useState } from 'react';
import type { PDFDocumentProxy } from 'pdfjs-dist';
import { findSnippet } from '../lib/search';

/** Searches the open book page by page. Scanned pages have no text to find. */
export function SearchPanel({ doc, onSelect }: { doc: PDFDocumentProxy; onSelect: (p: number) => void }) {
  const [query, setQuery] = useState('');
  const [hits, setHits] = useState<{ page: number; snippet: string }[]>([]);
  const [status, setStatus] = useState('');
  const run = useRef(0);

  // Stops a running search when the reader closes.
  useEffect(() => () => void run.current++, []);

  const search = async () => {
    const id = ++run.current;
    const term = query.trim();
    setHits([]);
    setStatus('');
    if (!term) return;
    let found = 0;
    try {
      for (let p = 1; p <= doc.numPages; p++) {
        setStatus(`Searching page ${p} of ${doc.numPages}`);
        const content = await (await doc.getPage(p)).getTextContent();
        if (id !== run.current) return;
        const text = content.items
          .map((item) => ('str' in item ? item.str + (item.hasEOL ? ' ' : '') : ''))
          .join('');
        const snippet = findSnippet(text, term);
        if (snippet) {
          found++;
          setHits((prev) => [...prev, { page: p, snippet }]);
        }
      }
      setStatus(found ? `Found on ${found} ${found === 1 ? 'page' : 'pages'}` : 'No matches found');
    } catch {
      if (id === run.current) setStatus('Search stopped. Try again.');
    }
  };

  return (
    <div className="space-y-3">
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void search();
        }}
        className="flex gap-2"
      >
        <input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search this book"
          aria-label="Search this book"
          className="input-field text-xs min-h-[40px] py-1.5"
        />
        <button type="submit" className="btn-primary text-xs px-3.5 min-h-[40px] shrink-0">
          Find
        </button>
      </form>
      <p className="text-xs text-fg-muted" role="status">{status}</p>
      <ul className="divide-y divide-border">
        {hits.map((hit) => (
          <li key={hit.page}>
            <button type="button" onClick={() => onSelect(hit.page)} className="w-full text-left py-2.5">
              <span className="block text-[11px] text-fg-muted tabular-nums">Page {hit.page}</span>
              <span className="block text-xs text-fg break-words">{hit.snippet}</span>
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}
