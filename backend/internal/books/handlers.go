package books

import (
	"errors"
	"io"
	"log/slog"
	"net/http"
	"strconv"
	"strings"

	"github.com/booksgravity/bookreader/backend/internal/auth"
	"github.com/booksgravity/bookreader/backend/internal/drive"
	"github.com/booksgravity/bookreader/backend/internal/httpx"
	"github.com/go-chi/chi/v5"
)

const maxCoverBytes = 250 * 1024 // 250 KiB cap for generated thumbnail covers

// Handlers exposes REST handlers for books, sync, covers, and PDF streaming.
type Handlers struct {
	service *Service
	drive   *drive.Client
	logger  *slog.Logger
}

// NewHandlers constructs books HTTP handlers.
func NewHandlers(service *Service, driveClient *drive.Client, logger *slog.Logger) *Handlers {
	return &Handlers{service: service, drive: driveClient, logger: logger}
}

// List handles GET /api/books.
func (h *Handlers) List(w http.ResponseWriter, r *http.Request) {
	sess, _ := auth.FromContext(r.Context())
	q := r.URL.Query()

	limit, _ := strconv.Atoi(q.Get("limit"))
	offset, _ := strconv.Atoi(q.Get("offset"))
	cid := strings.TrimSpace(q.Get("collectionId"))
	if cid != "" && !httpx.IsValidUUID(cid) {
		httpx.WriteError(w, http.StatusBadRequest, "invalid_collection_id", "Invalid collection ID")
		return
	}

	res, err := h.service.List(r.Context(), sess.UserID, ListParams{
		Search:       q.Get("q"),
		Sort:         q.Get("sort"),
		CollectionID: cid,
		FolderPath:   q.Get("folder"),
		Limit:        limit,
		Offset:       offset,
	})
	if err != nil {
		h.logger.Error("list books", "err", err)
		httpx.WriteError(w, http.StatusInternalServerError, "internal_error", "Failed to load books")
		return
	}
	httpx.WriteJSON(w, http.StatusOK, res)
}

// Folders handles GET /api/books/folders.
func (h *Handlers) Folders(w http.ResponseWriter, r *http.Request) {
	sess, _ := auth.FromContext(r.Context())
	folders, err := h.service.ListFolders(r.Context(), sess.UserID)
	if err != nil {
		h.logger.Error("list book folders", "err", err)
		httpx.WriteError(w, http.StatusInternalServerError, "internal_error", "Failed to load folders")
		return
	}
	httpx.WriteJSON(w, http.StatusOK, map[string]any{"folders": folders})
}

// Recent handles GET /api/books/recent.
func (h *Handlers) Recent(w http.ResponseWriter, r *http.Request) {
	sess, _ := auth.FromContext(r.Context())
	limit, _ := strconv.Atoi(r.URL.Query().Get("limit"))
	books, err := h.service.Recent(r.Context(), sess.UserID, limit)
	if err != nil {
		h.logger.Error("list recent books", "err", err)
		httpx.WriteError(w, http.StatusInternalServerError, "internal_error", "Failed to load recent books")
		return
	}
	httpx.WriteJSON(w, http.StatusOK, map[string]any{"books": books})
}

// Get handles GET /api/books/:id.
func (h *Handlers) Get(w http.ResponseWriter, r *http.Request) {
	sess, _ := auth.FromContext(r.Context())
	bookID := chi.URLParam(r, "id")
	if !httpx.IsValidUUID(bookID) {
		httpx.WriteError(w, http.StatusBadRequest, "invalid_id", "Invalid book ID")
		return
	}
	book, err := h.service.Get(r.Context(), sess.UserID, bookID)
	if err != nil {
		if errors.Is(err, ErrNotFound) {
			httpx.WriteError(w, http.StatusNotFound, "not_found", "Book not found")
			return
		}
		h.logger.Error("get book", "err", err, "book_id", bookID)
		httpx.WriteError(w, http.StatusInternalServerError, "internal_error", "Failed to load book")
		return
	}
	httpx.WriteJSON(w, http.StatusOK, book)
}

// truncate shortens s to at most max bytes without splitting a rune.
func truncate(s *string, max int) {
	if s != nil && len(*s) > max {
		*s = strings.ToValidUTF8((*s)[:max], "")
	}
}

// Update handles PATCH /api/books/:id.
func (h *Handlers) Update(w http.ResponseWriter, r *http.Request) {
	sess, _ := auth.FromContext(r.Context())
	bookID := chi.URLParam(r, "id")
	if !httpx.IsValidUUID(bookID) {
		httpx.WriteError(w, http.StatusBadRequest, "invalid_id", "Invalid book ID")
		return
	}

	var in UpdateInput
	if err := httpx.DecodeJSON(w, r, &in, 32*1024); err != nil {
		httpx.WriteError(w, http.StatusBadRequest, "invalid_request", err.Error())
		return
	}
	// Auto-extracted PDF metadata is truncated instead of failing the whole update.
	if in.MarkEdited != nil && !*in.MarkEdited {
		truncate(in.Title, 500)
		truncate(in.Author, 300)
	}
	if in.Title != nil && len(*in.Title) > 500 {
		httpx.WriteError(w, http.StatusBadRequest, "invalid_title", "Title must be 500 characters or fewer")
		return
	}
	if in.Author != nil && len(*in.Author) > 300 {
		httpx.WriteError(w, http.StatusBadRequest, "invalid_author", "Author must be 300 characters or fewer")
		return
	}
	if in.PageCount != nil && (*in.PageCount < 0 || *in.PageCount > 50000) {
		httpx.WriteError(w, http.StatusBadRequest, "invalid_page_count", "Invalid page count")
		return
	}

	book, err := h.service.Update(r.Context(), sess.UserID, bookID, in)
	if err != nil {
		if errors.Is(err, ErrNotFound) {
			httpx.WriteError(w, http.StatusNotFound, "not_found", "Book not found")
			return
		}
		h.logger.Error("update book", "err", err, "book_id", bookID)
		httpx.WriteError(w, http.StatusInternalServerError, "internal_error", "Failed to update book")
		return
	}
	httpx.WriteJSON(w, http.StatusOK, book)
}

// Sync handles POST /api/books/sync.
func (h *Handlers) Sync(w http.ResponseWriter, r *http.Request) {
	sess, _ := auth.FromContext(r.Context())
	res, err := h.service.Sync(r.Context(), sess.UserID)
	if err != nil {
		switch {
		case errors.Is(err, auth.ErrNoGoogleAccount):
			httpx.WriteError(w, http.StatusBadRequest, "drive_not_connected", "Connect your Google account first")
		case errors.Is(err, ErrFolderNotSelected):
			httpx.WriteError(w, http.StatusBadRequest, "folder_not_selected", "Select a Google Drive library folder first")
		case errors.Is(err, auth.ErrReauthRequired):
			httpx.WriteError(w, http.StatusUnauthorized, "drive_reauth_required", "Google session expired. Please reconnect your account.")
		default:
			h.logger.Error("sync books", "err", err, "user_id", sess.UserID)
			httpx.WriteError(w, http.StatusBadGateway, "sync_failed", "Failed to synchronize books from Google Drive")
		}
		return
	}
	httpx.WriteJSON(w, http.StatusOK, res)
}

// GetCover handles GET /api/books/:id/cover.
// Serves locally cached generated thumbnail bytes if available, otherwise proxies
// the Google Drive thumbnail securely without exposing Drive URLs to the client.
func (h *Handlers) GetCover(w http.ResponseWriter, r *http.Request) {
	sess, _ := auth.FromContext(r.Context())
	bookID := chi.URLParam(r, "id")
	if !httpx.IsValidUUID(bookID) {
		httpx.WriteError(w, http.StatusBadRequest, "invalid_id", "Invalid book ID")
		return
	}

	target, err := h.service.GetStreamTarget(r.Context(), sess.UserID, bookID, true)
	if err != nil {
		if errors.Is(err, ErrNotFound) {
			httpx.WriteError(w, http.StatusNotFound, "not_found", "Book not found")
			return
		}
		h.logger.Error("get cover target", "err", err)
		httpx.WriteError(w, http.StatusInternalServerError, "internal_error", "Failed to load cover")
		return
	}

	if len(target.CoverData) > 0 {
		etag := `"` + target.CoverETag + `"`
		if r.Header.Get("If-None-Match") == etag {
			w.WriteHeader(http.StatusNotModified)
			return
		}
		mime := target.CoverMimeType
		if mime == "" {
			mime = "image/jpeg"
		}
		w.Header().Set("Content-Type", mime)
		w.Header().Set("ETag", etag)
		w.Header().Set("Cache-Control", "private, max-age=604800")
		w.Header().Set("Content-Length", strconv.Itoa(len(target.CoverData)))
		w.WriteHeader(http.StatusOK)
		_, _ = w.Write(target.CoverData)
		return
	}

	if target.ThumbnailLink != "" {
		resp, err := h.drive.FetchThumbnail(r.Context(), sess.UserID, target.ThumbnailLink)
		if err == nil {
			defer resp.Body.Close()
			if resp.StatusCode == http.StatusOK {
				ct := resp.Header.Get("Content-Type")
				if strings.HasPrefix(ct, "image/") {
					w.Header().Set("Content-Type", ct)
					w.Header().Set("Cache-Control", "private, max-age=3600")
					w.WriteHeader(http.StatusOK)
					_, _ = io.Copy(w, io.LimitReader(resp.Body, 2<<20))
					return
				}
			}
		}
	}

	w.WriteHeader(http.StatusNotFound)
}

// UploadCover handles PUT /api/books/:id/cover for storing a compact first-page thumbnail
// generated client-side by PDF.js (JPEG, PNG, or WebP, max 250 KiB).
func (h *Handlers) UploadCover(w http.ResponseWriter, r *http.Request) {
	sess, _ := auth.FromContext(r.Context())
	bookID := chi.URLParam(r, "id")
	if !httpx.IsValidUUID(bookID) {
		httpx.WriteError(w, http.StatusBadRequest, "invalid_id", "Invalid book ID")
		return
	}

	r.Body = http.MaxBytesReader(w, r.Body, maxCoverBytes)
	data, err := io.ReadAll(r.Body)
	if err != nil {
		httpx.WriteError(w, http.StatusRequestEntityTooLarge, "cover_too_large", "Cover thumbnail exceeds 250 KB limit")
		return
	}
	if len(data) < 64 {
		httpx.WriteError(w, http.StatusBadRequest, "invalid_cover", "Cover image is empty or invalid")
		return
	}

	detected := http.DetectContentType(data)
	switch detected {
	case "image/jpeg", "image/png", "image/webp":
	default:
		httpx.WriteError(w, http.StatusUnsupportedMediaType, "invalid_cover_type", "Cover must be JPEG, PNG, or WebP")
		return
	}

	etag, err := h.service.SaveCover(r.Context(), sess.UserID, bookID, detected, data)
	if err != nil {
		if errors.Is(err, ErrNotFound) {
			httpx.WriteError(w, http.StatusNotFound, "not_found", "Book not found")
			return
		}
		h.logger.Error("save cover", "err", err)
		httpx.WriteError(w, http.StatusInternalServerError, "internal_error", "Failed to save cover")
		return
	}

	httpx.WriteJSON(w, http.StatusOK, map[string]string{
		"coverVersion": etag,
	})
}
