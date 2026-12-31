# Folio — Personal Cloud Book Reader

A fast, mobile-first, strictly monochrome web-based PDF book reader backed by **Google Drive**. Built with **Go (Chi + pgx)**, **PostgreSQL**, **React**, **TypeScript**, **Vite**, **Tailwind CSS**, and **Mozilla PDF.js**, ready to deploy on **Render**.

## Highlights

- **Strict monochrome design system**: Pure black, white, and neutral grayscale (`R = G = B`) across every component, state, icon, progress bar, and theme (Light, Comfort, Dark).
- **Direct Google Drive streaming**: `GET /api/books/:id/content` forwards HTTP `Range` and conditional headers to Google Drive API v3 and streams chunks straight to PDF.js using a 32 KiB copy buffer—no PDF binaries are ever buffered in memory or saved to the server filesystem.
- **Mobile-first PDF.js reader**:
  - Code-split PDF.js worker loaded only when opening a book.
  - `disableAutoFetch: true` and 128 KiB byte-range chunks for fast startup on mobile connections.
  - Single-page, two-page spread (tablet/desktop), and continuous scrolling (windowed via `IntersectionObserver` with off-screen canvas memory release).
  - Pinch-to-zoom, fit width/page, fullscreen, keyboard shortcuts, and collapsible/resizable sidebar (Table of Contents, Thumbnails, Bookmarks, Notes).
  - Automatic metadata enrichment and first-page cover thumbnail caching (compact JPEG <= 250 KB stored in PostgreSQL; never overwrites manual user edits).
- **Installable PWA**: Web app manifest, monochrome icons, offline fallback page, and static-asset service worker (explicitly never caches `/api/*` or PDF byte streams).
- **Security**:
  - OAuth 2.0 with database-backed CSRF `state` validation (single-use atomic delete).
  - Read-only Drive scope (`https://www.googleapis.com/auth/drive.readonly`), plus `drive.file` for uploads.
  - Access and refresh tokens encrypted at rest with **AES-256-GCM**.
  - Opaque server-side sessions (SHA-256 hashed in PostgreSQL) with `HttpOnly`, `Secure`, configurable `SameSite` cookies.
  - `X-CSRF-Token` header enforcement and `Origin` allowlisting on state-changing routes.
  - Strict CORS allowlist, per-IP rate limiting (exempting PDF Range streaming paths), and parameterized SQL everywhere.

---

## Architecture & Key Decisions

```text
Booksgravity/
├── backend/
│   ├── cmd/server/          # Server entrypoint, Chi router, graceful shutdown
│   ├── internal/
│   │   ├── auth/            # OAuth 2.0 flow, sessions, CSRF, token refresh locking
│   │   ├── bookmarks/       # Bookmarks & Notes REST handlers
│   │   ├── books/           # Sync, CRUD, cover cache, Range PDF streaming proxy
│   │   ├── collections/     # Collections CRUD & membership
│   │   ├── config/          # Environment validation
│   │   ├── crypto/          # AES-256-GCM cipher & SHA-256 token hashing
│   │   ├── database/        # pgxpool & embedded SQL migration runner
│   │   ├── drive/           # Google Drive API v3 client (retry, backoff, walk, stream)
│   │   ├── httpx/           # Consistent JSON errors, strict decoder, UUID validation
│   │   ├── middleware/      # Security headers, CORS, Origin check, rate limiter, logs
│   │   └── reader/          # Reading progress & throttled reading history
│   └── migrations/          # Embedded PostgreSQL schema migrations
├── frontend/
│   ├── public/              # PWA manifest, service worker, offline page, icons
│   └── src/
│       ├── components/      # AppShell, BookCover, Modal, DriveFolderModal, Toast
│       ├── hooks/           # useAuth, useTheme
│       ├── library/         # BookCard (grid/list), BookEditModal
│       ├── pages/           # Login, Library, Recent, Collections, Settings, Reader
│       ├── reader/          # pdfEngine, PdfPageCanvas, ReaderSidebar
│       ├── services/        # Typed REST API client
│       └── styles/          # Strict monochrome CSS variables & Tailwind layers
├── render.yaml              # Render Blueprint (PostgreSQL + Go API + Static Site)
└── .env.example
```

### Important Architectural Decisions

1. **Why `drive.readonly` instead of `drive.file`?**
   `drive.file` only grants access to files created or explicitly picked via the Google Picker API. Because this app lets users select an existing Google Drive folder and automatically synchronize PDFs uploaded directly to Drive, `drive.readonly` is the narrowest scope that fulfills the workflow while while `drive.file` adds uploads. The backend cannot modify or delete books it did not upload.
2. **Why store compact cover thumbnails in PostgreSQL `BYTEA`?**
   Render's filesystem is ephemeral, and PDF binaries are never stored. Storing only the generated first-page JPEG thumbnail (capped at 250 KiB) eliminates repeated Drive thumbnail fetches and avoids needing an extra object storage bucket.
3. **Why server-side opaque sessions instead of JWTs?**
   Sessions stored in PostgreSQL (hashed with SHA-256) support instant logout revocation, clean CSRF token binding, and zero token-signing secret rotation complexity.
4. **Why `COOKIE_SAMESITE=none` on Render by default?**
   `.onrender.com` is on the Public Suffix List, so `bookreader-web.onrender.com` and `bookreader-api.onrender.com` are cross-site origins. Setting `COOKIE_SECURE=true` and `COOKIE_SAMESITE=none` allows credentialed `fetch` and PDF.js Range requests to transmit session cookies. If you later place both services under one custom domain (e.g., `books.example.com` and `api.books.example.com`), switch `COOKIE_SAMESITE` to `lax`.

---

## Local Development

### Prerequisites
- Go 1.24+
- Node.js 20+
- PostgreSQL 15+
- Google Cloud project with **Google Drive API** enabled and OAuth 2.0 Web Client credentials.

### 1. Google Cloud OAuth Setup
1. Open [Google Cloud Console](https://console.cloud.google.com/) → **APIs & Services** → **Library**.
2. Enable **Google Drive API**.
3. Configure **OAuth consent screen** (External or Internal) and add your Google account as a test user if in Testing mode.
4. Create **Credentials** → **OAuth client ID** → **Web application**:
   - Authorized JavaScript origins: `http://localhost:5173`
   - Authorized redirect URIs: `http://localhost:8080/api/auth/google/callback`

### 2. Run the Backend
```bash
cp .env.example backend/.env
# Edit backend/.env with DATABASE_URL, GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET,
# and generate TOKEN_ENCRYPTION_KEY: openssl rand -hex 32
cd backend
go run ./cmd/server
```
Migrations run automatically on startup.

### 3. Run the Frontend
```bash
cd frontend
npm install
npm run dev
```
Open `http://localhost:5173`. Vite proxies `/api` and `/healthz` to `http://localhost:8080`.

---

## Deploying to Render

1. Push this repository to GitHub or GitLab.
2. In the Render Dashboard, go to **Blueprints** → **New Blueprint Instance** and select this repository.
3. Render reads [`render.yaml`](./render.yaml) and provisions:
   - `bookreader-db` (PostgreSQL)
   - `bookreader-api` (Go Web Service)
   - `bookreader-web` (Static Site)
4. Once URLs are assigned, set the remaining environment variables in the Render Dashboard:
   - **`bookreader-api`**:
     - `FRONTEND_URL`: `https://<your-web-service>.onrender.com`
     - `ALLOWED_ORIGINS`: `https://<your-web-service>.onrender.com`
     - `BACKEND_URL`: `https://<your-api-service>.onrender.com`
     - `GOOGLE_CLIENT_ID`: your OAuth client ID
     - `GOOGLE_CLIENT_SECRET`: your OAuth client secret
     - `GOOGLE_REDIRECT_URL`: `https://<your-api-service>.onrender.com/api/auth/google/callback`
   - **`bookreader-web`**:
     - `VITE_API_BASE_URL`: `https://<your-api-service>.onrender.com`
5. Add `https://<your-api-service>.onrender.com/api/auth/google/callback` to your Google Cloud OAuth **Authorized redirect URIs** and `https://<your-web-service>.onrender.com` to **Authorized JavaScript origins**.
6. Trigger a redeploy on both services if you changed `VITE_API_BASE_URL` (Vite embeds it at build time).

---

## Testing Status & Verification

### Automated Unit & Mocked Tests
Run backend tests:
```bash
cd backend && go test -v ./...
```
Run frontend tests and production build:
```bash
cd frontend && npm test && npm run build
```

Integration tests (OAuth binding, Drive sync) need PostgreSQL and are skipped without it:

```bash
cd backend && TEST_DATABASE_URL='postgres://postgres:postgres@localhost:5432/bookreader_test?sslmode=disable' go test -p 1 ./...
```

### Deployment notes

- Deploy backend and frontend together: sign-in now sends a browser verifier.
- `BACKEND_URL`, `VITE_API_BASE_URL` and `GOOGLE_REDIRECT_URL` must use the same backend host, or the sign-in cookie is not returned.
- Check `TRUSTED_PROXY_HOPS` against the `forwarded_for` field in request logs. A wrong value can make all users share one rate limit.
- On a shared custom domain, set `COOKIE_SAMESITE=lax` and `VITE_COOKIE_ONLY=true` so no session token is kept in `localStorage`.

What is covered by **mocked/unit tests**:
- AES-256-GCM encryption/decryption round-trip, nonce uniqueness, tamper rejection, random/hash tokens.
- Google Drive client (`httptest.Server` mock): HTTP `Range` forwarding and `206 Partial Content` streaming, automatic token refresh on `401`, exponential retry on `503`, recursive nested subfolder PDF discovery.
- Filename-to-title normalization, UUID validation, safe redirect paths, CORS preflight allow/block, rate limiter bypass for `/content` Range paths.
- Frontend formatting utilities.

What requires **live credentials & deployment** (not mocked as passing):
- Real Google OAuth consent screen round-trip and live Drive folder sync.
- Real PostgreSQL migration execution and multi-book CRUD queries against a running database instance.
- End-to-end Lighthouse audit against a populated production Drive library on real mobile hardware.
