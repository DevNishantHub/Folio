export type ThemeMode = 'light' | 'comfort' | 'dark';
export type ReaderLayout = 'single' | 'spread' | 'continuous';
export type SortOption = 'recent' | 'added' | 'title' | 'author';
export type ViewMode = 'grid' | 'list';

export interface UserProfile {
  id: string;
  email: string;
  displayName: string;
  avatarUrl: string;
  googleEmail?: string;
  driveConnected: boolean;
  rootFolderId?: string;
  rootFolderName?: string;
  lastSyncedAt?: string;
  csrfToken: string;
}

export interface Book {
  id: string;
  folderPath: string;
  originalFilename: string;
  title: string;
  author: string;
  subject: string;
  description: string;
  pageCount: number;
  fileSize: number;
  hasCover: boolean;
  coverVersion?: string;
  currentPage: number;
  percentage: number;
  lastOpenedAt?: string;
  driveModifiedAt?: string;
  addedAt: string;
  updatedAt: string;
  collectionIds?: string[];
}

export interface BooksResponse {
  books: Book[];
  total: number;
  limit: number;
  offset: number;
}

export interface SyncResult {
  added: number;
  updated: number;
  removed: number;
  totalFound: number;
  syncedAt: string;
  truncated: boolean;
}

export interface DriveFolder {
  id: string;
  name: string;
  mimeType: string;
  parents?: string[];
  modifiedTime?: string;
}

export interface ReadingProgress {
  bookId: string;
  currentPage: number;
  totalPages: number;
  percentage: number;
  scrollOffset: number;
  lastOpenedAt: string;
  updatedAt: string;
}

export interface HistoryEntry {
  id: string;
  bookId: string;
  title: string;
  author: string;
  pageNumber: number;
  openedAt: string;
}

export interface Bookmark {
  id: string;
  bookId: string;
  pageNumber: number;
  label: string;
  createdAt: string;
}

export interface Note {
  id: string;
  bookId: string;
  pageNumber: number;
  content: string;
  selectedText: string;
  createdAt: string;
  updatedAt: string;
}

export interface Highlight {
  id: string;
  pageNumber: number;
  rects: { x: number; y: number; w: number; h: number }[];
  selectedText: string;
  note: string;
  createdAt: string;
}

export interface Collection {
  id: string;
  name: string;
  description: string;
  bookCount: number;
  createdAt: string;
  updatedAt: string;
}
