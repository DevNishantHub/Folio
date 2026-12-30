package collections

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

// Collection represents a user-curated shelf of books.
type Collection struct {
	ID          string    `json:"id"`
	Name        string    `json:"name"`
	Description string    `json:"description"`
	BookCount   int       `json:"bookCount"`
	CreatedAt   time.Time `json:"createdAt"`
	UpdatedAt   time.Time `json:"updatedAt"`
}

// Handlers exposes collection CRUD and membership endpoints.
type Handlers struct {
	pool   *pgxpool.Pool
	logger *slog.Logger
}

// NewHandlers constructs collection HTTP handlers.
func NewHandlers(pool *pgxpool.Pool, logger *slog.Logger) *Handlers {
	return &Handlers{pool: pool, logger: logger}
}

// List handles GET /api/collections.
func (h *Handlers) List(w http.ResponseWriter, r *http.Request) {
	sess, _ := auth.FromContext(r.Context())
	rows, err := h.pool.Query(r.Context(), `
		SELECT
			c.id, c.name, c.description, c.created_at, c.updated_at,
			COUNT(b.id) AS book_count
		FROM collections c
		LEFT JOIN collection_books cb ON cb.collection_id = c.id
		LEFT JOIN books b ON b.id = cb.book_id AND b.is_deleted = FALSE
		WHERE c.user_id = $1
		GROUP BY c.id
		ORDER BY lower(c.name) ASC
	`, sess.UserID)
	if err != nil {
		h.logger.Error("list collections", "err", err)
		httpx.WriteError(w, http.StatusInternalServerError, "internal_error", "Failed to load collections")
		return
	}
	defer rows.Close()

	list := []Collection{}
	for rows.Next() {
		var c Collection
		if err := rows.Scan(&c.ID, &c.Name, &c.Description, &c.CreatedAt, &c.UpdatedAt, &c.BookCount); err != nil {
			httpx.WriteError(w, http.StatusInternalServerError, "internal_error", "Failed to scan collection")
			return
		}
		list = append(list, c)
	}
	httpx.WriteJSON(w, http.StatusOK, map[string]any{"collections": list})
}

// Create handles POST /api/collections.
func (h *Handlers) Create(w http.ResponseWriter, r *http.Request) {
	sess, _ := auth.FromContext(r.Context())
	var req struct {
		Name        string `json:"name"`
		Description string `json:"description"`
	}
	if err := httpx.DecodeJSON(w, r, &req, 16*1024); err != nil {
		httpx.WriteError(w, http.StatusBadRequest, "invalid_request", err.Error())
		return
	}
	name := strings.TrimSpace(req.Name)
	if name == "" || len(name) > 120 {
		httpx.WriteError(w, http.StatusBadRequest, "invalid_name", "Collection name must be between 1 and 120 characters")
		return
	}
	desc := strings.TrimSpace(req.Description)
	if len(desc) > 500 {
		desc = desc[:500]
	}

	var c Collection
	err := h.pool.QueryRow(r.Context(), `
		INSERT INTO collections (user_id, name, description)
		VALUES ($1, $2, $3)
		RETURNING id, name, description, created_at, updated_at
	`, sess.UserID, name, desc).Scan(&c.ID, &c.Name, &c.Description, &c.CreatedAt, &c.UpdatedAt)
	if err != nil {
		h.logger.Error("create collection", "err", err)
		httpx.WriteError(w, http.StatusInternalServerError, "internal_error", "Failed to create collection")
		return
	}
	httpx.WriteJSON(w, http.StatusCreated, c)
}

// Update handles PATCH /api/collections/:id.
func (h *Handlers) Update(w http.ResponseWriter, r *http.Request) {
	sess, _ := auth.FromContext(r.Context())
	id := chi.URLParam(r, "id")
	if !httpx.IsValidUUID(id) {
		httpx.WriteError(w, http.StatusBadRequest, "invalid_id", "Invalid collection ID")
		return
	}

	var req struct {
		Name        *string `json:"name"`
		Description *string `json:"description"`
	}
	if err := httpx.DecodeJSON(w, r, &req, 16*1024); err != nil {
		httpx.WriteError(w, http.StatusBadRequest, "invalid_request", err.Error())
		return
	}

	var name, desc string
	err := h.pool.QueryRow(r.Context(), `
		SELECT name, description FROM collections WHERE id = $1 AND user_id = $2
	`, id, sess.UserID).Scan(&name, &desc)
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			httpx.WriteError(w, http.StatusNotFound, "not_found", "Collection not found")
			return
		}
		httpx.WriteError(w, http.StatusInternalServerError, "internal_error", "Failed to load collection")
		return
	}

	if req.Name != nil {
		n := strings.TrimSpace(*req.Name)
		if n == "" || len(n) > 120 {
			httpx.WriteError(w, http.StatusBadRequest, "invalid_name", "Collection name must be between 1 and 120 characters")
			return
		}
		name = n
	}
	if req.Description != nil {
		d := strings.TrimSpace(*req.Description)
		if len(d) > 500 {
			d = d[:500]
		}
		desc = d
	}

	var c Collection
	err = h.pool.QueryRow(r.Context(), `
		UPDATE collections
		SET name = $1, description = $2, updated_at = NOW()
		WHERE id = $3 AND user_id = $4
		RETURNING id, name, description, created_at, updated_at
	`, name, desc, id, sess.UserID).Scan(&c.ID, &c.Name, &c.Description, &c.CreatedAt, &c.UpdatedAt)
	if err != nil {
		h.logger.Error("update collection", "err", err)
		httpx.WriteError(w, http.StatusInternalServerError, "internal_error", "Failed to update collection")
		return
	}
	_ = h.pool.QueryRow(r.Context(), `
		SELECT COUNT(b.id)
		FROM collection_books cb
		JOIN books b ON b.id = cb.book_id AND b.is_deleted = FALSE
		WHERE cb.collection_id = $1
	`, id).Scan(&c.BookCount)

	httpx.WriteJSON(w, http.StatusOK, c)
}

// Delete handles DELETE /api/collections/:id.
func (h *Handlers) Delete(w http.ResponseWriter, r *http.Request) {
	sess, _ := auth.FromContext(r.Context())
	id := chi.URLParam(r, "id")
	if !httpx.IsValidUUID(id) {
		httpx.WriteError(w, http.StatusBadRequest, "invalid_id", "Invalid collection ID")
		return
	}

	tag, err := h.pool.Exec(r.Context(), `DELETE FROM collections WHERE id = $1 AND user_id = $2`, id, sess.UserID)
	if err != nil {
		h.logger.Error("delete collection", "err", err)
		httpx.WriteError(w, http.StatusInternalServerError, "internal_error", "Failed to delete collection")
		return
	}
	if tag.RowsAffected() == 0 {
		httpx.WriteError(w, http.StatusNotFound, "not_found", "Collection not found")
		return
	}
	httpx.WriteJSON(w, http.StatusOK, map[string]bool{"deleted": true})
}

// SetBookCollections handles PUT /api/books/:id/collections.
func (h *Handlers) SetBookCollections(w http.ResponseWriter, r *http.Request) {
	sess, _ := auth.FromContext(r.Context())
	bookID := chi.URLParam(r, "id")
	if !httpx.IsValidUUID(bookID) {
		httpx.WriteError(w, http.StatusBadRequest, "invalid_id", "Invalid book ID")
		return
	}

	var req struct {
		CollectionIDs []string `json:"collectionIds"`
	}
	if err := httpx.DecodeJSON(w, r, &req, 16*1024); err != nil {
		httpx.WriteError(w, http.StatusBadRequest, "invalid_request", err.Error())
		return
	}
	for _, cid := range req.CollectionIDs {
		if !httpx.IsValidUUID(cid) {
			httpx.WriteError(w, http.StatusBadRequest, "invalid_collection_id", "Invalid collection ID in list")
			return
		}
	}

	tx, err := h.pool.Begin(r.Context())
	if err != nil {
		httpx.WriteError(w, http.StatusInternalServerError, "internal_error", "Database error")
		return
	}
	defer func() { _ = tx.Rollback(r.Context()) }()

	var exists bool
	if err := tx.QueryRow(r.Context(), `
		SELECT EXISTS(SELECT 1 FROM books WHERE id = $1 AND user_id = $2 AND is_deleted = FALSE)
	`, bookID, sess.UserID).Scan(&exists); err != nil || !exists {
		httpx.WriteError(w, http.StatusNotFound, "not_found", "Book not found")
		return
	}

	if _, err := tx.Exec(r.Context(), `
		DELETE FROM collection_books
		WHERE book_id = $1 AND collection_id IN (SELECT id FROM collections WHERE user_id = $2)
	`, bookID, sess.UserID); err != nil {
		httpx.WriteError(w, http.StatusInternalServerError, "internal_error", "Failed to update collections")
		return
	}

	if len(req.CollectionIDs) > 0 {
		if _, err := tx.Exec(r.Context(), `
			INSERT INTO collection_books (collection_id, book_id)
			SELECT c.id, $1
			FROM collections c
			WHERE c.user_id = $2 AND c.id = ANY($3)
			ON CONFLICT DO NOTHING
		`, bookID, sess.UserID, req.CollectionIDs); err != nil {
			httpx.WriteError(w, http.StatusInternalServerError, "internal_error", "Failed to assign collections")
			return
		}
	}

	if err := tx.Commit(r.Context()); err != nil {
		httpx.WriteError(w, http.StatusInternalServerError, "internal_error", "Failed to save collections")
		return
	}

	httpx.WriteJSON(w, http.StatusOK, map[string]any{"collectionIds": req.CollectionIDs})
}

// AddBook handles POST /api/collections/:id/books.
func (h *Handlers) AddBook(w http.ResponseWriter, r *http.Request) {
	sess, _ := auth.FromContext(r.Context())
	cid := chi.URLParam(r, "id")
	if !httpx.IsValidUUID(cid) {
		httpx.WriteError(w, http.StatusBadRequest, "invalid_id", "Invalid collection ID")
		return
	}
	var req struct {
		BookID string `json:"bookId"`
	}
	if err := httpx.DecodeJSON(w, r, &req, 4*1024); err != nil || !httpx.IsValidUUID(req.BookID) {
		httpx.WriteError(w, http.StatusBadRequest, "invalid_book_id", "Valid bookId is required")
		return
	}

	tag, err := h.pool.Exec(r.Context(), `
		INSERT INTO collection_books (collection_id, book_id)
		SELECT c.id, b.id
		FROM collections c
		JOIN books b ON b.id = $2 AND b.user_id = $3 AND b.is_deleted = FALSE
		WHERE c.id = $1 AND c.user_id = $3
		ON CONFLICT DO NOTHING
	`, cid, req.BookID, sess.UserID)
	if err != nil {
		httpx.WriteError(w, http.StatusInternalServerError, "internal_error", "Failed to add book to collection")
		return
	}
	_ = tag
	httpx.WriteJSON(w, http.StatusOK, map[string]bool{"ok": true})
}

// RemoveBook handles DELETE /api/collections/:id/books/:bookId.
func (h *Handlers) RemoveBook(w http.ResponseWriter, r *http.Request) {
	sess, _ := auth.FromContext(r.Context())
	cid := chi.URLParam(r, "id")
	bookID := chi.URLParam(r, "bookId")
	if !httpx.IsValidUUID(cid) || !httpx.IsValidUUID(bookID) {
		httpx.WriteError(w, http.StatusBadRequest, "invalid_id", "Invalid ID")
		return
	}

	_, err := h.pool.Exec(r.Context(), `
		DELETE FROM collection_books
		WHERE collection_id = $1 AND book_id = $2
		  AND EXISTS(SELECT 1 FROM collections WHERE id = $1 AND user_id = $3)
	`, cid, bookID, sess.UserID)
	if err != nil {
		httpx.WriteError(w, http.StatusInternalServerError, "internal_error", "Failed to remove book from collection")
		return
	}
	httpx.WriteJSON(w, http.StatusOK, map[string]bool{"deleted": true})
}
