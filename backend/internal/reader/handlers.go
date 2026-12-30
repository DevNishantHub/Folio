package reader

import (
	"errors"
	"log/slog"
	"math"
	"net/http"
	"strconv"
	"time"

	"github.com/booksgravity/bookreader/backend/internal/auth"
	"github.com/booksgravity/bookreader/backend/internal/httpx"
	"github.com/go-chi/chi/v5"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

// Progress represents a user's reading state for a specific book.
type Progress struct {
	BookID       string    `json:"bookId"`
	CurrentPage  int       `json:"currentPage"`
	TotalPages   int       `json:"totalPages"`
	Percentage   float32   `json:"percentage"`
	ScrollOffset float32   `json:"scrollOffset"`
	LastOpenedAt time.Time `json:"lastOpenedAt"`
	UpdatedAt    time.Time `json:"updatedAt"`
}

// HistoryEntry records a reading session event.
type HistoryEntry struct {
	ID         string    `json:"id"`
	BookID     string    `json:"bookId"`
	Title      string    `json:"title"`
	Author     string    `json:"author"`
	PageNumber int       `json:"pageNumber"`
	OpenedAt   time.Time `json:"openedAt"`
}

// Handlers exposes reading progress and history endpoints.
type Handlers struct {
	pool   *pgxpool.Pool
	logger *slog.Logger
}

// NewHandlers constructs reader HTTP handlers.
func NewHandlers(pool *pgxpool.Pool, logger *slog.Logger) *Handlers {
	return &Handlers{pool: pool, logger: logger}
}

// GetProgress handles GET /api/books/:id/progress.
func (h *Handlers) GetProgress(w http.ResponseWriter, r *http.Request) {
	sess, _ := auth.FromContext(r.Context())
	bookID := chi.URLParam(r, "id")
	if !httpx.IsValidUUID(bookID) {
		httpx.WriteError(w, http.StatusBadRequest, "invalid_id", "Invalid book ID")
		return
	}

	var p Progress
	err := h.pool.QueryRow(r.Context(), `
		SELECT book_id, current_page, total_pages, percentage, scroll_offset, last_opened_at, updated_at
		FROM reading_progress
		WHERE user_id = $1 AND book_id = $2
	`, sess.UserID, bookID).Scan(
		&p.BookID, &p.CurrentPage, &p.TotalPages, &p.Percentage, &p.ScrollOffset, &p.LastOpenedAt, &p.UpdatedAt,
	)
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			// Verify book belongs to user before returning default initial progress.
			var pageCount int
			if bErr := h.pool.QueryRow(r.Context(), `
				SELECT page_count FROM books WHERE id = $1 AND user_id = $2 AND is_deleted = FALSE
			`, bookID, sess.UserID).Scan(&pageCount); bErr != nil {
				httpx.WriteError(w, http.StatusNotFound, "not_found", "Book not found")
				return
			}
			now := time.Now().UTC()
			httpx.WriteJSON(w, http.StatusOK, Progress{
				BookID:       bookID,
				CurrentPage:  1,
				TotalPages:   pageCount,
				Percentage:   0,
				ScrollOffset: 0,
				LastOpenedAt: now,
				UpdatedAt:    now,
			})
			return
		}
		h.logger.Error("get reading progress", "err", err)
		httpx.WriteError(w, http.StatusInternalServerError, "internal_error", "Failed to load reading progress")
		return
	}

	httpx.WriteJSON(w, http.StatusOK, p)
}

// UpdateProgress handles PUT /api/books/:id/progress.
func (h *Handlers) UpdateProgress(w http.ResponseWriter, r *http.Request) {
	sess, _ := auth.FromContext(r.Context())
	bookID := chi.URLParam(r, "id")
	if !httpx.IsValidUUID(bookID) {
		httpx.WriteError(w, http.StatusBadRequest, "invalid_id", "Invalid book ID")
		return
	}

	var req struct {
		CurrentPage  int     `json:"currentPage"`
		TotalPages   int     `json:"totalPages"`
		ScrollOffset float32 `json:"scrollOffset"`
		LogHistory   bool    `json:"logHistory"`
	}
	if err := httpx.DecodeJSON(w, r, &req, 16*1024); err != nil {
		httpx.WriteError(w, http.StatusBadRequest, "invalid_request", err.Error())
		return
	}

	if req.CurrentPage < 1 {
		req.CurrentPage = 1
	}
	if req.TotalPages < 0 || req.TotalPages > 50000 {
		httpx.WriteError(w, http.StatusBadRequest, "invalid_total_pages", "Invalid total pages")
		return
	}
	if req.ScrollOffset < 0 {
		req.ScrollOffset = 0
	} else if req.ScrollOffset > 1 {
		req.ScrollOffset = 1
	}

	var exists bool
	if err := h.pool.QueryRow(r.Context(), `
		SELECT EXISTS(SELECT 1 FROM books WHERE id = $1 AND user_id = $2 AND is_deleted = FALSE)
	`, bookID, sess.UserID).Scan(&exists); err != nil || !exists {
		httpx.WriteError(w, http.StatusNotFound, "not_found", "Book not found")
		return
	}

	pct := float32(0)
	if req.TotalPages > 0 {
		if req.CurrentPage > req.TotalPages {
			req.CurrentPage = req.TotalPages
		}
		if req.TotalPages == 1 {
			pct = 100
		} else {
			pct = float32(math.Round((float64(req.CurrentPage)/float64(req.TotalPages))*1000) / 10)
		}
	}

	var p Progress
	err := h.pool.QueryRow(r.Context(), `
		INSERT INTO reading_progress (user_id, book_id, current_page, total_pages, percentage, scroll_offset, last_opened_at, updated_at)
		VALUES ($1, $2, $3, $4, $5, $6, NOW(), NOW())
		ON CONFLICT (user_id, book_id) DO UPDATE SET
			current_page = EXCLUDED.current_page,
			total_pages = CASE WHEN EXCLUDED.total_pages > 0 THEN EXCLUDED.total_pages ELSE reading_progress.total_pages END,
			percentage = EXCLUDED.percentage,
			scroll_offset = EXCLUDED.scroll_offset,
			last_opened_at = NOW(),
			updated_at = NOW()
		RETURNING book_id, current_page, total_pages, percentage, scroll_offset, last_opened_at, updated_at
	`, sess.UserID, bookID, req.CurrentPage, req.TotalPages, pct, req.ScrollOffset).Scan(
		&p.BookID, &p.CurrentPage, &p.TotalPages, &p.Percentage, &p.ScrollOffset, &p.LastOpenedAt, &p.UpdatedAt,
	)
	if err != nil {
		h.logger.Error("upsert reading progress", "err", err)
		httpx.WriteError(w, http.StatusInternalServerError, "internal_error", "Failed to save reading progress")
		return
	}

	// Keep books.page_count in sync when totalPages becomes known.
	if req.TotalPages > 0 {
		_, _ = h.pool.Exec(r.Context(), `
			UPDATE books SET page_count = $1, updated_at = NOW()
			WHERE id = $2 AND user_id = $3 AND page_count = 0
		`, req.TotalPages, bookID, sess.UserID)
	}

	// Throttle reading history writes (explicit open or no entry within last 30 minutes).
	if req.LogHistory {
		_, _ = h.pool.Exec(r.Context(), `
			INSERT INTO reading_history (user_id, book_id, page_number)
			SELECT $1, $2, $3
			WHERE NOT EXISTS (
				SELECT 1 FROM reading_history
				WHERE user_id = $1 AND book_id = $2 AND opened_at > NOW() - INTERVAL '30 minutes'
			)
		`, sess.UserID, bookID, p.CurrentPage)
	}

	httpx.WriteJSON(w, http.StatusOK, p)
}

// History handles GET /api/reading/history.
func (h *Handlers) History(w http.ResponseWriter, r *http.Request) {
	sess, _ := auth.FromContext(r.Context())
	limit, _ := strconv.Atoi(r.URL.Query().Get("limit"))
	if limit <= 0 || limit > 100 {
		limit = 30
	}

	rows, err := h.pool.Query(r.Context(), `
		SELECT h.id, h.book_id, b.title, b.author, h.page_number, h.opened_at
		FROM reading_history h
		JOIN books b ON b.id = h.book_id
		WHERE h.user_id = $1 AND b.is_deleted = FALSE
		ORDER BY h.opened_at DESC
		LIMIT $2
	`, sess.UserID, limit)
	if err != nil {
		h.logger.Error("query reading history", "err", err)
		httpx.WriteError(w, http.StatusInternalServerError, "internal_error", "Failed to load reading history")
		return
	}
	defer rows.Close()

	entries := []HistoryEntry{}
	for rows.Next() {
		var e HistoryEntry
		if err := rows.Scan(&e.ID, &e.BookID, &e.Title, &e.Author, &e.PageNumber, &e.OpenedAt); err != nil {
			httpx.WriteError(w, http.StatusInternalServerError, "internal_error", "Failed to scan reading history")
			return
		}
		entries = append(entries, e)
	}
	httpx.WriteJSON(w, http.StatusOK, map[string]any{"history": entries})
}
