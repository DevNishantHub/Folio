import type {
  Book,
  Bookmark,
  BooksResponse,
  Collection,
  DriveFolder,
  Highlight,
  HistoryEntry,
  Note,
  ReadingProgress,
  SortOption,
  SyncResult,
  UserProfile,
} from '../types';
import * as offline from '../lib/offline';
import type { Rect } from '../lib/geometry';
import { clearVerifier, createChallenge, readVerifier } from '../lib/pkce';

const RAW_BASE = (import.meta.env.VITE_API_BASE_URL as string | undefined) ?? '';
export const API_BASE = RAW_BASE.replace(/\/+$/, '');

const SESSION_TOKEN_KEY = 'folio_session_token';
// Set VITE_COOKIE_ONLY=true when frontend and API share a site: the session then
// lives only in the HttpOnly cookie and no script-readable token is kept.
const COOKIE_ONLY = import.meta.env.VITE_COOKIE_ONLY === 'true';
let csrfToken = '';
let sessionToken = (() => {
  try {
    if (COOKIE_ONLY) {
      localStorage.removeItem(SESSION_TOKEN_KEY);
      return '';
    }
    return localStorage.getItem(SESSION_TOKEN_KEY) ?? '';
  } catch {
    return '';
  }
})();

export function setCSRFToken(token: string) {
  csrfToken = token;
}

export function getSessionToken(): string {
  return sessionToken;
}

export function setSessionToken(token: string) {
  if (COOKIE_ONLY) return;
  sessionToken = token;
  try {
    if (token) {
      localStorage.setItem(SESSION_TOKEN_KEY, token);
    } else {
      localStorage.removeItem(SESSION_TOKEN_KEY);
    }
  } catch {
    // ignore storage errors
  }
}

export class ApiError extends Error {
  status: number;
  code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

export function apiUrl(path: string): string {
  return `${API_BASE}${path}`;
}

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers);
  const method = (init.method ?? 'GET').toUpperCase();

  if (sessionToken && !headers.has('Authorization')) {
    headers.set('Authorization', `Bearer ${sessionToken}`);
  }
  if (csrfToken && method !== 'GET' && method !== 'HEAD' && method !== 'OPTIONS') {
    headers.set('X-CSRF-Token', csrfToken);
  }
  if (init.body && !(init.body instanceof Blob) && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }

  const res = await fetch(apiUrl(path), {
    ...init,
    headers,
    credentials: 'include',
  });

  if (res.status === 204) {
    return undefined as T;
  }

  if (!res.ok) {
    let code = 'request_failed';
    let message = `Request failed (${res.status})`;
    try {
      const data = (await res.json()) as { error?: string; message?: string };
      if (data.error) code = data.error;
      if (data.message) message = data.message;
    } catch {
      // ignore non-JSON error bodies
    }
    throw new ApiError(res.status, code, message);
  }

  return (await res.json()) as T;
}

export const api = {
  // Auth
  me: async (): Promise<UserProfile> => {
    try {
      const profile = await request<UserProfile>('/api/auth/me');
      setCSRFToken(profile.csrfToken);
      await offline.rememberProfile(profile);
      void api.flushProgress();
      return profile;
    } catch (err) {
      const cached = offline.cachedProfile<UserProfile>();
      if (offline.isNetworkError(err) && cached) {
        setCSRFToken(cached.csrfToken);
        return cached;
      }
      if (err instanceof ApiError && err.status === 401) {
        setSessionToken('');
        setCSRFToken('');
        offline.forgetProfile();
      }
      throw err;
    }
  },
  exchangeCode: async (
    code: string
  ): Promise<{ token: string; user: UserProfile; returnTo: string }> => {
    const res = await request<{ token: string; user: UserProfile; returnTo: string }>(
      '/api/auth/exchange',
      {
        method: 'POST',
        body: JSON.stringify({ code, verifier: readVerifier() }),
      }
    );
    clearVerifier();
    if (res.token) setSessionToken(res.token);
    if (res.user?.csrfToken) setCSRFToken(res.user.csrfToken);
    return res;
  },
  logout: async (): Promise<void> => {
    try {
      await request('/api/auth/logout', { method: 'POST' });
    } finally {
      setSessionToken('');
      setCSRFToken('');
      await offline.clearOfflineData();
    }
  },
  deleteAccount: async (): Promise<void> => {
    await request('/api/account', { method: 'DELETE' });
    setSessionToken('');
    setCSRFToken('');
    await offline.clearOfflineData();
  },
  getStats: (tz: string) =>
    request<{
      currentStreak: number;
      longestStreak: number;
      daysRead: number;
      finished: { bookId: string; title: string; finishedAt: string }[];
    }>(`/api/reading/stats?tz=${encodeURIComponent(tz)}`),
  listHighlights: (bookId: string) =>
    request<{ highlights: Highlight[] }>(`/api/books/${bookId}/highlights`),
  createHighlight: (bookId: string, pageNumber: number, rects: Rect[], selectedText: string) =>
    request<Highlight>(`/api/books/${bookId}/highlights`, {
      method: 'POST',
      body: JSON.stringify({ pageNumber, rects, selectedText }),
    }),
  updateHighlight: (id: string, note: string) =>
    request(`/api/highlights/${id}`, { method: 'PATCH', body: JSON.stringify({ note }) }),
  deleteHighlight: (id: string) => request(`/api/highlights/${id}`, { method: 'DELETE' }),
  saveOffline: async (book: Book) =>
    offline.saveBook(book.id, book, apiUrl(`/api/books/${book.id}/content`),
      sessionToken ? { Authorization: `Bearer ${sessionToken}` } : {}),
  flushProgress: async () => {
    for (const [bookId, p] of Object.entries(offline.pendingProgress())) {
      try {
        // Another device may have read further since this was queued.
        const server = await request<ReadingProgress>(`/api/books/${bookId}/progress`);
        if (server.percentage === 0 || server.updatedAt < p.at) {
          await request(`/api/books/${bookId}/progress`, {
            method: 'PUT',
            body: JSON.stringify({ currentPage: p.currentPage, totalPages: p.totalPages }),
          });
        }
        offline.setPending(bookId, null);
      } catch (err) {
        if (err instanceof ApiError && err.status === 404) offline.setPending(bookId, null);
      }
    }
  },
  startGoogleLogin: async (returnTo = '/'): Promise<void> => {
    const challenge = await createChallenge();
    const qs = new URLSearchParams({ returnTo, challenge });
    window.location.assign(apiUrl(`/api/auth/google?${qs}`));
  },

  // Google Drive
  listDriveFolders: (parentId = 'root') =>
    request<{ parentId: string; folders: DriveFolder[] }>(
      `/api/drive/folders?parentId=${encodeURIComponent(parentId)}`
    ),
  selectDriveFolder: (folderId: string, folderName: string) =>
    request<{ rootFolderId: string; rootFolderName: string }>('/api/drive/folder', {
      method: 'PUT',
      body: JSON.stringify({ folderId, folderName }),
    }),

  // Books
  listBooks: (params: {
    q?: string;
    sort?: SortOption;
    collectionId?: string;
    folder?: string;
    limit?: number;
    offset?: number;
  }) => {
    const qs = new URLSearchParams();
    if (params.q) qs.set('q', params.q);
    if (params.sort) qs.set('sort', params.sort);
    if (params.collectionId) qs.set('collectionId', params.collectionId);
    if (params.folder) qs.set('folder', params.folder);
    if (params.limit) qs.set('limit', String(params.limit));
    if (params.offset) qs.set('offset', String(params.offset));
    return request<BooksResponse>(`/api/books?${qs.toString()}`);
  },
  listBookFolders: () => request<{ folders: string[] }>('/api/books/folders'),
  recentBooks: (limit = 10) =>
    request<{ books: Book[] }>(`/api/books/recent?limit=${limit}`),
  getBook: (id: string) =>
    request<Book>(`/api/books/${id}`).catch(async (err) => {
      const saved = offline.isNetworkError(err) ? await offline.savedBook<Book>(id) : null;
      if (!saved) throw err;
      return saved;
    }),
  updateBook: (
    id: string,
    payload: Partial<Pick<Book, 'title' | 'author' | 'subject' | 'description' | 'pageCount'>> & {
      markEdited?: boolean;
    }
  ) =>
    request<Book>(`/api/books/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),
  uploadBook: (file: File) =>
    request<{ ok: boolean }>(`/api/books/upload?name=${encodeURIComponent(file.name)}`, {
      method: 'POST',
      body: file,
      headers: { 'Content-Type': 'application/pdf' },
    }),
  // Sync runs in the background on the server; poll until it ends.
  syncBooks: async (): Promise<SyncResult> => {
    type Job = { running: boolean; result?: SyncResult; error?: string; message?: string; status?: number };
    let job = await request<Job>('/api/books/sync', { method: 'POST' });
    while (job.running) {
      await new Promise((resolve) => setTimeout(resolve, 2000));
      job = await request<Job>('/api/books/sync');
    }
    if (job.result) return job.result;
    throw new ApiError(
      job.status ?? 502,
      job.error ?? 'sync_failed',
      job.message ?? 'Sync was interrupted. Please try again.'
    );
  },
  bookContentUrl: (id: string) => apiUrl(`/api/books/${id}/content`),
  bookCoverUrl: (id: string, version?: string) =>
    apiUrl(`/api/books/${id}/cover${version ? `?v=${encodeURIComponent(version)}` : ''}`),
  uploadBookCover: (id: string, blob: Blob) =>
    request<{ coverVersion: string }>(`/api/books/${id}/cover`, {
      method: 'PUT',
      body: blob,
      headers: { 'Content-Type': blob.type || 'image/jpeg' },
    }),

  // Reading Progress
  getProgress: (bookId: string) =>
    request<ReadingProgress>(`/api/books/${bookId}/progress`).catch(async (err) => {
      const saved = offline.isNetworkError(err) ? await offline.savedBook<Book>(bookId) : null;
      if (!saved) throw err;
      const p = offline.pendingProgress()[bookId];
      return { bookId, currentPage: p?.currentPage ?? saved.currentPage } as ReadingProgress;
    }),
  saveProgress: (
    bookId: string,
    payload: { currentPage: number; totalPages: number; scrollOffset?: number; logHistory?: boolean },
    keepalive = false
  ) =>
    request<ReadingProgress>(`/api/books/${bookId}/progress`, {
      method: 'PUT',
      body: JSON.stringify(payload),
      keepalive,
    }).catch((err) => {
      if (offline.isNetworkError(err)) {
        offline.setPending(bookId, {
          currentPage: payload.currentPage,
          totalPages: payload.totalPages,
          at: new Date().toISOString(),
        });
      }
      throw err;
    }),
  getHistory: (limit = 30) =>
    request<{ history: HistoryEntry[] }>(`/api/reading/history?limit=${limit}`),

  // Bookmarks
  listBookmarks: (bookId: string) =>
    request<{ bookmarks: Bookmark[] }>(`/api/books/${bookId}/bookmarks`),
  createBookmark: (bookId: string, pageNumber: number, label: string) =>
    request<Bookmark>(`/api/books/${bookId}/bookmarks`, {
      method: 'POST',
      body: JSON.stringify({ pageNumber, label }),
    }),
  deleteBookmark: (id: string) =>
    request<{ deleted: boolean }>(`/api/bookmarks/${id}`, { method: 'DELETE' }),

  // Notes
  listNotes: (bookId: string) => request<{ notes: Note[] }>(`/api/books/${bookId}/notes`),
  createNote: (bookId: string, pageNumber: number, content: string, selectedText = '') =>
    request<Note>(`/api/books/${bookId}/notes`, {
      method: 'POST',
      body: JSON.stringify({ pageNumber, content, selectedText }),
    }),
  updateNote: (id: string, content: string) =>
    request<Note>(`/api/notes/${id}`, {
      method: 'PATCH',
      body: JSON.stringify({ content }),
    }),
  deleteNote: (id: string) =>
    request<{ deleted: boolean }>(`/api/notes/${id}`, { method: 'DELETE' }),

  // Collections
  listCollections: () => request<{ collections: Collection[] }>('/api/collections'),
  createCollection: (name: string, description = '') =>
    request<Collection>('/api/collections', {
      method: 'POST',
      body: JSON.stringify({ name, description }),
    }),
  updateCollection: (id: string, payload: { name?: string; description?: string }) =>
    request<Collection>(`/api/collections/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),
  deleteCollection: (id: string) =>
    request<{ deleted: boolean }>(`/api/collections/${id}`, { method: 'DELETE' }),
  setBookCollections: (bookId: string, collectionIds: string[]) =>
    request<{ collectionIds: string[] }>(`/api/books/${bookId}/collections`, {
      method: 'PUT',
      body: JSON.stringify({ collectionIds }),
    }),
};
