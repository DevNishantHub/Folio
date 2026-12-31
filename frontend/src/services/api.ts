import type {
  Book,
  Bookmark,
  BooksResponse,
  Collection,
  DriveFolder,
  HistoryEntry,
  Note,
  ReadingProgress,
  SortOption,
  SyncResult,
  UserProfile,
} from '../types';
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
      return profile;
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        setSessionToken('');
        setCSRFToken('');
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
  getBook: (id: string) => request<Book>(`/api/books/${id}`),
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
  syncBooks: () => request<SyncResult>('/api/books/sync', { method: 'POST' }),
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
  getProgress: (bookId: string) => request<ReadingProgress>(`/api/books/${bookId}/progress`),
  saveProgress: (
    bookId: string,
    payload: { currentPage: number; totalPages: number; scrollOffset?: number; logHistory?: boolean },
    keepalive = false
  ) =>
    request<ReadingProgress>(`/api/books/${bookId}/progress`, {
      method: 'PUT',
      body: JSON.stringify(payload),
      keepalive,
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
