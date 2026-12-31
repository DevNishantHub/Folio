import type { Bookmark, Highlight, Note } from '../types';

export function annotationsMarkdown(title: string, bookmarks: Bookmark[], notes: Note[], highlights: Highlight[] = []): string {
  const byPage = <T extends { pageNumber: number }>(items: T[]) =>
    [...items].sort((a, b) => a.pageNumber - b.pageNumber);
  const out = [`# ${title}`];
  if (bookmarks.length) {
    out.push('## Bookmarks');
    out.push(byPage(bookmarks).map((b) => `- Page ${b.pageNumber}: ${b.label || 'Bookmark'}`).join('\n'));
  }
  if (notes.length) {
    out.push('## Notes');
    for (const n of byPage(notes)) out.push(`### Page ${n.pageNumber}`, n.content);
  }
  if (highlights.length) {
    out.push('## Highlights');
    for (const h of byPage(highlights)) {
      out.push(`### Page ${h.pageNumber}`, `> ${h.selectedText.replace(/\n/g, '\n> ')}`);
      if (h.note) out.push(h.note);
    }
  }
  return out.join('\n\n') + '\n';
}

export function downloadAnnotations(title: string, bookmarks: Bookmark[], notes: Note[], highlights: Highlight[]) {
  const blob = new Blob([annotationsMarkdown(title, bookmarks, notes, highlights)], { type: 'text/markdown' });
  const link = document.createElement('a');
  link.href = URL.createObjectURL(blob);
  link.download = `${title.replace(/[\\/:*?"<>|]+/g, ' ').trim() || 'notes'}.md`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
}
