package bookmarks

import (
	"net/http"
	"strings"
	"time"

	"github.com/booksgravity/bookreader/backend/internal/auth"
	"github.com/booksgravity/bookreader/backend/internal/httpx"
	"github.com/go-chi/chi/v5"
)

// Rect is a highlighted area as fractions of the unrotated page.
type Rect struct {
	X float64 `json:"x"`
	Y float64 `json:"y"`
	W float64 `json:"w"`
	H float64 `json:"h"`
}

// Highlight is marked text with an optional note.
type Highlight struct {
	ID           string    `json:"id"`
	PageNumber   int       `json:"pageNumber"`
	Rects        []Rect    `json:"rects"`
	SelectedText string    `json:"selectedText"`
	Note         string    `json:"note"`
	CreatedAt    time.Time `json:"createdAt"`
}

func validRects(rects []Rect) bool {
	if len(rects) == 0 || len(rects) > 200 {
		return false
	}
	for _, r := range rects {
		for _, v := range []float64{r.X, r.Y, r.W, r.H} {
			if v < 0 || v > 1 {
				return false
			}
		}
	}
	return true
}

func (h *Handlers) fail(w http.ResponseWriter, msg string, err error) {
	h.logger.Error(msg, "err", err)
	httpx.WriteError(w, http.StatusInternalServerError, "internal_error", "Highlight request failed")
}

// ListHighlights handles GET /api/books/{id}/highlights.
func (h *Handlers) ListHighlights(w http.ResponseWriter, r *http.Request) {
	sess, _ := auth.FromContext(r.Context())
	bookID := chi.URLParam(r, "id")
	if !httpx.IsValidUUID(bookID) {
		httpx.WriteError(w, http.StatusBadRequest, "invalid_id", "Invalid book ID")
		return
	}
	rows, err := h.pool.Query(r.Context(), `
		SELECT id, page_number, rects, selected_text, note, created_at FROM highlights
		WHERE user_id = $1 AND book_id = $2 ORDER BY page_number, created_at`, sess.UserID, bookID)
	if err != nil {
		h.fail(w, "list highlights", err)
		return
	}
	defer rows.Close()
	list := []Highlight{}
	for rows.Next() {
		var x Highlight
		if err := rows.Scan(&x.ID, &x.PageNumber, &x.Rects, &x.SelectedText, &x.Note, &x.CreatedAt); err != nil {
			h.fail(w, "scan highlight", err)
			return
		}
		list = append(list, x)
	}
	if err := rows.Err(); err != nil {
		h.fail(w, "list highlights", err)
		return
	}
	httpx.WriteJSON(w, http.StatusOK, map[string]any{"highlights": list})
}

// CreateHighlight handles POST /api/books/{id}/highlights.
func (h *Handlers) CreateHighlight(w http.ResponseWriter, r *http.Request) {
	sess, _ := auth.FromContext(r.Context())
	bookID := chi.URLParam(r, "id")
	var x Highlight
	var req struct {
		PageNumber   int    `json:"pageNumber"`
		Rects        []Rect `json:"rects"`
		SelectedText string `json:"selectedText"`
	}
	if !httpx.IsValidUUID(bookID) || httpx.DecodeJSON(w, r, &req, 64*1024) != nil ||
		req.PageNumber < 1 || req.PageNumber > 50000 || !validRects(req.Rects) ||
		strings.TrimSpace(req.SelectedText) == "" || len(req.SelectedText) > 10000 {
		httpx.WriteError(w, http.StatusBadRequest, "invalid_request", "Invalid highlight")
		return
	}
	// Inserting through books enforces ownership.
	err := h.pool.QueryRow(r.Context(), `
		INSERT INTO highlights (user_id, book_id, page_number, rects, selected_text)
		SELECT user_id, id, $3, $4, $5 FROM books WHERE id = $1 AND user_id = $2 AND is_deleted = FALSE
		RETURNING id, page_number, rects, selected_text, note, created_at`,
		bookID, sess.UserID, req.PageNumber, req.Rects, strings.TrimSpace(req.SelectedText)).
		Scan(&x.ID, &x.PageNumber, &x.Rects, &x.SelectedText, &x.Note, &x.CreatedAt)
	if err != nil {
		h.fail(w, "create highlight", err)
		return
	}
	httpx.WriteJSON(w, http.StatusCreated, x)
}

// UpdateHighlight handles PATCH /api/highlights/{id}.
func (h *Handlers) UpdateHighlight(w http.ResponseWriter, r *http.Request) {
	sess, _ := auth.FromContext(r.Context())
	id := chi.URLParam(r, "id")
	var req struct {
		Note string `json:"note"`
	}
	if !httpx.IsValidUUID(id) || httpx.DecodeJSON(w, r, &req, 64*1024) != nil || len(req.Note) > 10000 {
		httpx.WriteError(w, http.StatusBadRequest, "invalid_request", "Invalid note")
		return
	}
	tag, err := h.pool.Exec(r.Context(), `UPDATE highlights SET note = $1 WHERE id = $2 AND user_id = $3`,
		strings.TrimSpace(req.Note), id, sess.UserID)
	if err != nil {
		h.fail(w, "update highlight", err)
		return
	}
	if tag.RowsAffected() == 0 {
		httpx.WriteError(w, http.StatusNotFound, "not_found", "Highlight not found")
		return
	}
	httpx.WriteJSON(w, http.StatusOK, map[string]bool{"ok": true})
}

// DeleteHighlight handles DELETE /api/highlights/{id}.
func (h *Handlers) DeleteHighlight(w http.ResponseWriter, r *http.Request) {
	sess, _ := auth.FromContext(r.Context())
	id := chi.URLParam(r, "id")
	if !httpx.IsValidUUID(id) {
		httpx.WriteError(w, http.StatusBadRequest, "invalid_id", "Invalid highlight ID")
		return
	}
	if _, err := h.pool.Exec(r.Context(), `DELETE FROM highlights WHERE id = $1 AND user_id = $2`, id, sess.UserID); err != nil {
		h.fail(w, "delete highlight", err)
		return
	}
	httpx.WriteJSON(w, http.StatusOK, map[string]bool{"deleted": true})
}
