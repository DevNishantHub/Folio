/** Keeps the last library lists on the device so pages draw before the server answers. */
import { dehydrate, hydrate, type QueryClient } from '@tanstack/react-query';

export const QUERY_CACHE_KEY = 'folio_query_cache';
const PERSISTED = ['books', 'collections', 'reading'];

export function persistQueries(client: QueryClient) {
  try {
    hydrate(client, JSON.parse(localStorage.getItem(QUERY_CACHE_KEY) ?? 'null'));
  } catch {
    // unreadable or blocked storage: start empty
  }
  const save = () => {
    const state = dehydrate(client, {
      shouldDehydrateQuery: (q) =>
        q.state.data !== undefined &&
        PERSISTED.includes(q.queryKey[0] as string) &&
        !(q.queryKey[1] as { q?: string } | undefined)?.q,
    });
    try {
      localStorage.setItem(QUERY_CACHE_KEY, JSON.stringify(state));
    } catch {
      // storage full or blocked
    }
  };
  // Phones often kill background tabs without firing unload.
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') save();
  });
  window.addEventListener('pagehide', save);
}
