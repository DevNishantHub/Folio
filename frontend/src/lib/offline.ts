import { QUERY_CACHE_KEY } from './queryCache';

/** Books saved on this device, and reading progress waiting to be sent. */
const CACHE = 'folio-offline-books';
const PROFILE = 'folio_offline_profile';
const PENDING = 'folio_pending_progress';

const key = (id: string, kind: 'pdf' | 'json') => `/offline-books/${id}.${kind}`;

function read<T>(name: string): T | null {
  try {
    return JSON.parse(localStorage.getItem(name) ?? 'null') as T | null;
  } catch {
    return null;
  }
}
function write(name: string, value: unknown) {
  try {
    localStorage.setItem(name, JSON.stringify(value));
  } catch {
    // storage full or blocked
  }
}

/** fetch() rejects with TypeError when the network is unreachable. */
export const isNetworkError = (err: unknown) => err instanceof TypeError;

export async function savedBook<T>(id: string): Promise<T | null> {
  if (!('caches' in window)) return null;
  const res = await (await caches.open(CACHE)).match(key(id, 'json'));
  return res ? ((await res.json()) as T) : null;
}

export async function savedPdf(id: string): Promise<ArrayBuffer | null> {
  if (!('caches' in window)) return null;
  const res = await (await caches.open(CACHE)).match(key(id, 'pdf'));
  return res ? res.arrayBuffer() : null;
}

export async function listSaved<T>(): Promise<T[]> {
  if (!('caches' in window)) return [];
  const cache = await caches.open(CACHE);
  const out: T[] = [];
  for (const req of await cache.keys()) {
    if (req.url.endsWith('.json')) out.push((await (await cache.match(req))!.json()) as T);
  }
  return out;
}

export async function saveBook(id: string, book: unknown, pdfUrl: string, headers: HeadersInit) {
  const res = await fetch(pdfUrl, { headers, credentials: 'include' });
  if (res.status !== 200) throw new Error('Download failed');
  const cache = await caches.open(CACHE);
  await cache.put(key(id, 'pdf'), res);
  await cache.put(key(id, 'json'), new Response(JSON.stringify(book)));
  // The app's own files must be available too, including ones loaded before
  // the service worker took control.
  const assets = performance
    .getEntriesByType('resource')
    .map((e) => e.name)
    .filter((u) => u.startsWith(`${location.origin}/assets/`));
  const shell = await caches.open('folio-static-v3');
  await shell.addAll(['/', ...new Set(assets)]).catch(() => undefined);
}

export async function removeBook(id: string) {
  const cache = await caches.open(CACHE);
  await cache.delete(key(id, 'pdf'));
  await cache.delete(key(id, 'json'));
}

/** Called on sign-out and account deletion. */
export async function clearOfflineData() {
  localStorage.removeItem(PROFILE);
  localStorage.removeItem(PENDING);
  localStorage.removeItem(QUERY_CACHE_KEY);
  if ('caches' in window) await caches.delete(CACHE);
}

/** Session ended: drop cached account data but keep downloaded books. */
export function forgetProfile() {
  try {
    localStorage.removeItem(PROFILE);
    localStorage.removeItem(QUERY_CACHE_KEY);
  } catch {
    // storage blocked
  }
}

export const cachedProfile = <T>() => read<T>(PROFILE);

export async function rememberProfile(profile: { id: string }) {
  const previous = read<{ id: string }>(PROFILE);
  if (previous && previous.id !== profile.id) await clearOfflineData();
  write(PROFILE, profile);
}

export interface Pending { currentPage: number; totalPages: number; at: string }
export const pendingProgress = () => read<Record<string, Pending>>(PENDING) ?? {};
export function setPending(bookId: string, value: Pending | null) {
  const all = pendingProgress();
  if (value) all[bookId] = value;
  else delete all[bookId];
  write(PENDING, all);
}
