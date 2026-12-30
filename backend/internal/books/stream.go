package books

import (
	"errors"
	"io"
	"net/http"
	"strings"

	"github.com/booksgravity/bookreader/backend/internal/auth"
	"github.com/booksgravity/bookreader/backend/internal/httpx"
	"github.com/go-chi/chi/v5"
)

const streamBufferSize = 32 * 1024 // 32 KiB per-request copy buffer; never loads whole PDF

// StreamContent handles GET and HEAD /api/books/:id/content.
// It streams PDF byte ranges directly from Google Drive API v3 without buffering
// the entire file in Go memory or exposing Google Drive credentials/URLs.
func (h *Handlers) StreamContent(w http.ResponseWriter, r *http.Request) {
	sess, ok := auth.FromContext(r.Context())
	if !ok {
		httpx.WriteError(w, http.StatusUnauthorized, "unauthorized", "Authentication required")
		return
	}

	bookID := chi.URLParam(r, "id")
	if !httpx.IsValidUUID(bookID) {
		httpx.WriteError(w, http.StatusBadRequest, "invalid_id", "Invalid book ID")
		return
	}

	target, err := h.service.GetStreamTarget(r.Context(), sess.UserID, bookID, false)
	if err != nil {
		if errors.Is(err, ErrNotFound) {
			httpx.WriteError(w, http.StatusNotFound, "not_found", "Book not found")
			return
		}
		h.logger.Error("lookup stream target", "err", err, "book_id", bookID)
		httpx.WriteError(w, http.StatusInternalServerError, "internal_error", "Failed to resolve book")
		return
	}

	// Forward safe conditional and byte-range headers to Google Drive.
	forward := make(http.Header)
	for _, name := range []string{"Range", "If-Range", "If-None-Match", "If-Modified-Since"} {
		if val := r.Header.Get(name); val != "" {
			forward.Set(name, val)
		}
	}

	upstream, err := h.drive.OpenMedia(r.Context(), sess.UserID, target.DriveFileID, r.Method, forward)
	if err != nil {
		if r.Context().Err() != nil {
			// Client disconnected while opening upstream stream.
			return
		}
		switch {
		case errors.Is(err, auth.ErrNoGoogleAccount):
			httpx.WriteError(w, http.StatusBadRequest, "drive_not_connected", "Google account is not connected")
		case errors.Is(err, auth.ErrReauthRequired):
			httpx.WriteError(w, http.StatusUnauthorized, "drive_reauth_required", "Google session expired. Please reconnect your account.")
		default:
			h.logger.Error("open drive pdf stream", "err", err, "book_id", bookID)
			httpx.WriteError(w, http.StatusBadGateway, "upstream_error", "Failed to stream PDF from Google Drive")
		}
		return
	}
	defer upstream.Body.Close()

	// Translate upstream errors cleanly without leaking raw Drive responses.
	if upstream.StatusCode >= 400 && upstream.StatusCode != http.StatusRequestedRangeNotSatisfiable {
		switch upstream.StatusCode {
		case http.StatusNotFound:
			httpx.WriteError(w, http.StatusNotFound, "drive_file_missing", "This PDF file was not found in Google Drive")
		case http.StatusForbidden:
			httpx.WriteError(w, http.StatusForbidden, "drive_access_denied", "Access to this PDF file was denied by Google Drive")
		case http.StatusTooManyRequests:
			w.Header().Set("Retry-After", "3")
			httpx.WriteError(w, http.StatusTooManyRequests, "drive_rate_limited", "Google Drive rate limit reached. Please retry shortly.")
		default:
			h.logger.Warn("drive media unexpected status", "status", upstream.StatusCode, "book_id", bookID)
			httpx.WriteError(w, http.StatusBadGateway, "upstream_error", "Unable to retrieve PDF from Google Drive")
		}
		return
	}

	dst := w.Header()
	// Always advertise byte-range support for PDF.js progressive streaming.
	acceptRanges := upstream.Header.Get("Accept-Ranges")
	if acceptRanges == "" {
		acceptRanges = "bytes"
	}
	dst.Set("Accept-Ranges", acceptRanges)

	ct := upstream.Header.Get("Content-Type")
	if ct == "" || strings.Contains(ct, "octet-stream") {
		ct = "application/pdf"
	}
	dst.Set("Content-Type", ct)
	dst.Set("Content-Disposition", `inline; filename="book.pdf"`)
	dst.Set("Cache-Control", "private, max-age=300")
	dst.Set("X-Content-Type-Options", "nosniff")

	for _, name := range []string{"Content-Length", "Content-Range", "ETag", "Last-Modified"} {
		if val := upstream.Header.Get(name); val != "" {
			dst.Set(name, val)
		}
	}

	w.WriteHeader(upstream.StatusCode)

	if r.Method == http.MethodHead || upstream.StatusCode == http.StatusNotModified {
		return
	}

	buf := make([]byte, streamBufferSize)
	if _, err := io.CopyBuffer(w, upstream.Body, buf); err != nil {
		// Client disconnecting mid-stream (e.g., rapid page scrubbing) is normal.
		if r.Context().Err() == nil {
			h.logger.Warn("pdf stream interrupted", "err", err, "book_id", bookID)
		}
	}
}
