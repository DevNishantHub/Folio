/** Text around the first case-insensitive match, or null. */
export function findSnippet(text: string, term: string, context = 40): string | null {
  const clean = text.replace(/\s+/g, ' ');
  const needle = term.replace(/\s+/g, ' ');
  const at = clean.toLowerCase().indexOf(needle.toLowerCase());
  if (at < 0) return null;
  const start = Math.max(0, at - context);
  const end = Math.min(clean.length, at + needle.length + context);
  return `${start > 0 ? '…' : ''}${clean.slice(start, end).trim()}${end < clean.length ? '…' : ''}`;
}
