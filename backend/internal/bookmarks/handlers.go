package bookmarks

import (
	"errors"
	"log/slog"
	"net/http"
	"strings"
	"time"

	"github.com/booksgravity/bookreader/backend/internal/auth"
	"github.com/booksgravity/bookreader/backend/internal/httpx"
	"github.com/go-chi/chi/v5"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

// Bookmark represents a saved page marker.
type Bookmark struct {
	ID         string    `json:"id"`
	BookID     string    `json:"bookId"`
	PageNumber int       `json:"pageNumber"`
	Label      string    `json:"label"`
	CreatedAt  time.Time `json:"createdAt"`
}

// Note represents a user annotation tied to a page.
type Note struct {
	ID           string    `json:"id"`
	BookID       string    `json:"bookId"`
	PageNumber   int       `json:"pageNumber"`
	Content      string    `json:"content"`
	SelectedText string    `json:"selectedText"`
	CreatedAt    time.Time `json:"createdAt"`
	UpdatedAt    time.Time `json:"updatedAt"`
}

// Handlers exposes bookmark and note REST endpoints.
type Handlers struct {
	pool   *pgxpool.Pool
	logger *slog.Logger
}

// NewHandlers constructs bookmark and note handlers.
func NewHandlers(pool *pgxpool.Pool, logger *slog.Logger) *Handlers {
	return &Handlers{pool: pool, logger: logger}
}

// ListBookmarks handles GET /api/books/:id/bookmarks.
func (h *Handlers) ListBookmarks(w http.ResponseWriter, r *http.Request) {
	sess, _ := auth.FromContext(r.Context())
	bookID := chi.URLParam(r, "id")
	if !httpx.IsValidUUID(bookID) {
		httpx.WriteError(w, http.StatusBadRequest, "invalid_id", "Invalid book ID")
		return
	}

	rows, err := h.pool.Query(r.Context(), `
		SELECT id, book_id, page_number, label, created_at
		FROM bookmarks
		WHERE user_id = $1 AND book_id = $2
		ORDER BY page_number ASC, created_at ASC
	`, sess.UserID, bookID)
	if err != nil {
		h.logger.Error("list bookmarks", "err", err)
		httpx.WriteError(w, http.StatusInternalServerError, "internal_error", "Failed to load bookmarks")
		return
	}
	defer rows.Close()

	list := []Bookmark{}
	for rows.Next() {
		var bm Bookmark
		if err := rows.Scan(&bm.ID, &bm.BookID, &bm.PageNumber, &bm.Label, &bm.CreatedAt); err != nil {
			httpx.WriteError(w, http.StatusInternalServerError, "internal_error", "Failed to scan bookmark")
			return
		}
		list = append(list, bm)
	}
	httpx.WriteJSON(w, http.StatusOK, map[string]any{"bookmarks": list})
}

// CreateBookmark handles POST /api/books/:id/bookmarks.
func (h *Handlers) CreateBookmark(w http.ResponseWriter, r *http.Request) {
	sess, _ := auth.FromContext(r.Context())
	bookID := chi.URLParam(r, "id")
	if !httpx.IsValidUUID(bookID) {
		httpx.WriteError(w, http.StatusBadRequest, "invalid_id", "Invalid book ID")
		return
	}

	var req struct {
		PageNumber int    `json:"pageNumber"`
		Label      string `json:"label"`
	}
	if err := httpx.DecodeJSON(w, r, &req, 16*1024); err != nil {
		httpx.WriteError(w, http.StatusBadRequest, "invalid_request", err.Error())
		return
	}
	if req.PageNumber < 1 || req.PageNumber > 50000 {
		httpx.WriteError(w, http.StatusBadRequest, "invalid_page", "Page number must be >= 1")
		return
	}
	label := strings.TrimSpace(req.Label)
	if len(label) > 200 {
		label = label[:200]
	}

	var exists bool
	if err := h.pool.QueryRow(r.Context(), `
		SELECT EXISTS(SELECT 1 FROM books WHERE id = $1 AND user_id = $2 AND is_deleted = FALSE)
	`, bookID, sess.UserID).Scan(&exists); err != nil || !exists {
		httpx.WriteError(w, http.StatusNotFound, "not_found", "Book not found")
		return
	}

	var bm Bookmark
	err := h.pool.QueryRow(r.Context(), `
		INSERT INTO bookmarks (user_id, book_id, page_number, label)
		VALUES ($1, $2, $3, $4)
		RETURNING id, book_id, page_number, label, created_at
	`, sess.UserID, bookID, req.PageNumber, label).Scan(&bm.ID, &bm.BookID, &bm.PageNumber, &bm.Label, &bm.CreatedAt)
	if err != nil {
		h.logger.Error("create bookmark", "err", err)
		httpx.WriteError(w, http.StatusInternalServerError, "internal_error", "Failed to create bookmark")
		return
	}
	httpx.WriteJSON(w, http.StatusCreated, bm)
}

// DeleteBookmark handles DELETE /api/bookmarks/:id.
func (h *Handlers) DeleteBookmark(w http.ResponseWriter, r *http.Request) {
	sess, _ := auth.FromContext(r.Context())
	id := chi.URLParam(r, "id")
	if !httpx.IsValidUUID(id) {
		httpx.WriteError(w, http.StatusBadRequest, "invalid_id", "Invalid bookmark ID")
		return
	}

	tag, err := h.pool.Exec(r.Context(), `DELETE FROM bookmarks WHERE id = $1 AND user_id = $2`, id, sess.UserID)
	if err != nil {
		h.logger.Error("delete bookmark", "err", err)
		httpx.WriteError(w, http.StatusInternalServerError, "internal_error", "Failed to delete bookmark")
		return
	}
	if tag.RowsAffected() == 0 {
		httpx.WriteError(w, http.StatusNotFound, "not_found", "Bookmark not found")
		return
	}
	httpx.WriteJSON(w, http.StatusOK, map[string]bool{"deleted": true})
}

// ListNotes handles GET /api/books/:id/notes.
func (h *Handlers) ListNotes(w http.ResponseWriter, r *http.Request) {
	sess, _ := auth.FromContext(r.Context())
	bookID := chi.URLParam(r, "id")
	if !httpx.IsValidUUID(bookID) {
		httpx.WriteError(w, http.StatusBadRequest, "invalid_id", "Invalid book ID")
		return
	}

	rows, err := h.pool.Query(r.Context(), `
		SELECT id, book_id, page_number, content, selected_text, created_at, updated_at
		FROM notes
		WHERE user_id = $1 AND book_id = $2
		ORDER BY page_number ASC, created_at DESC
	`, sess.UserID, bookID)
	if err != nil {
		h.logger.Error("list notes", "err", err)
		httpx.WriteError(w, http.StatusInternalServerError, "internal_error", "Failed to load notes")
		return
	}
	defer rows.Close()

	list := []Note{}
	for rows.Next() {
		var n Note
		if err := rows.Scan(&n.ID, &n.BookID, &n.PageNumber, &n.Content, &n.SelectedText, &n.CreatedAt, &n.UpdatedAt); err != nil {
			httpx.WriteError(w, http.StatusInternalServerError, "internal_error", "Failed to scan note")
			return
		}
		list = append(list, n)
	}
	httpx.WriteJSON(w, http.StatusOK, map[string]any{"notes": list})
}

// CreateNote handles POST /api/books/:id/notes.
func (h *Handlers) CreateNote(w http.ResponseWriter, r *http.Request) {
	sess, _ := auth.FromContext(r.Context())
	bookID := chi.URLParam(r, "id")
	if !httpx.IsValidUUID(bookID) {
		httpx.WriteError(w, http.StatusBadRequest, "invalid_id", "Invalid book ID")
		return
	}

	var req struct {
		PageNumber   int    `json:"pageNumber"`
		Content      string `json:"content"`
		SelectedText string `json:"selectedText"`
	}
	if err := httpx.DecodeJSON(w, r, &req, 64*1024); err != nil {
		httpx.WriteError(w, http.StatusBadRequest, "invalid_request", err.Error())
		return
	}
	content := strings.TrimSpace(req.Content)
	if content == "" {
		httpx.WriteError(w, http.StatusBadRequest, "empty_note", "Note content is required")
		return
	}
	if len(content) > 10000 {
		httpx.WriteError(w, http.StatusBadRequest, "note_too_long", "Note content exceeds 10,000 characters")
		return
	}
	if req.PageNumber < 1 {
		req.PageNumber = 1
	}

	var exists bool
	if err := h.pool.QueryRow(r.Context(), `
		SELECT EXISTS(SELECT 1 FROM books WHERE id = $1 AND user_id = $2 AND is_deleted = FALSE)
	`, bookID, sess.UserID).Scan(&exists); err != nil || !exists {
		httpx.WriteError(w, http.StatusNotFound, "not_found", "Book not found")
		return
	}

	var n Note
	err := h.pool.QueryRow(r.Context(), `
		INSERT INTO notes (user_id, book_id, page_number, content, selected_text)
		VALUES ($1, $2, $3, $4, $5)
		RETURNING id, book_id, page_number, content, selected_text, created_at, updated_at
	`, sess.UserID, bookID, req.PageNumber, content, strings.TrimSpace(req.SelectedText)).Scan(
		&n.ID, &n.BookID, &n.PageNumber, &n.Content, &n.SelectedText, &n.CreatedAt, &n.UpdatedAt,
	)
	if err != nil {
		h.logger.Error("create note", "err", err)
		httpx.WriteError(w, http.StatusInternalServerError, "internal_error", "Failed to save note")
		return
	}
	httpx.WriteJSON(w, http.StatusCreated, n)
}

// UpdateNote handles PATCH /api/notes/:id.
func (h *Handlers) UpdateNote(w http.ResponseWriter, r *http.Request) {
	sess, _ := auth.FromContext(r.Context())
	id := chi.URLParam(r, "id")
	if !httpx.IsValidUUID(id) {
		httpx.WriteError(w, http.StatusBadRequest, "invalid_id", "Invalid note ID")
		return
	}

	var req struct {
		Content *string `json:"content"`
	}
	if err := httpx.DecodeJSON(w, r, &req, 64*1024); err != nil {
		httpx.WriteError(w, http.StatusBadRequest, "invalid_request", err.Error())
		return
	}
	if req.Content == nil || strings.TrimSpace(*req.Content) == "" {
		httpx.WriteError(w, http.StatusBadRequest, "empty_note", "Note content is required")
		return
	}
	content := strings.TrimSpace(*req.Content)
	if len(content) > 10000 {
		httpx.WriteError(w, http.StatusBadRequest, "note_too_long", "Note content exceeds 10,000 characters")
		return
	}

	var n Note
	err := h.pool.QueryRow(r.Context(), `
		UPDATE notes
		SET content = $1, updated_at = NOW()
		WHERE id = $2 AND user_id = $3
		RETURNING id, book_id, page_number, content, selected_text, created_at, updated_at
	`, content, id, sess.UserID).Scan(
		&n.ID, &n.BookID, &n.PageNumber, &n.Content, &n.SelectedText, &n.CreatedAt, &n.UpdatedAt,
	)
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			httpx.WriteError(w, http.StatusNotFound, "not_found", "Note not found")
			return
		}
		h.logger.Error("update note", "err", err)
		httpx.WriteError(w, http.StatusInternalServerError, "internal_error", "Failed to update note")
		return
	}
	httpx.WriteJSON(w, http.StatusOK, n)
}

// DeleteNote handles DELETE /api/notes/:id.
func (h *Handlers) DeleteNote(w http.ResponseWriter, r *http.Request) {
	sess, _ := auth.FromContext(r.Context())
	id := chi.URLParam(r, "id")
	if !httpx.IsValidUUID(id) {
		httpx.WriteError(w, http.StatusBadRequest, "invalid_id", "Invalid note ID")
		return
	}

	tag, err := h.pool.Exec(r.Context(), `DELETE FROM notes WHERE id = $1 AND user_id = $2`, id, sess.UserID)
	if err != nil {
		h.logger.Error("delete note", "err", err)
		httpx.WriteError(w, http.StatusInternalServerError, "internal_error", "Failed to delete note")
		return
	}
	if tag.RowsAffected() == 0 {
		httpx.WriteError(w, http.StatusNotFound, "not_found", "Note not found")
		return
	}
	httpx.WriteJSON(w, http.StatusOK, map[string]bool{"deleted": true})
}
