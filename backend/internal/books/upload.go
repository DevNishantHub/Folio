package books

import (
	"bufio"
	"context"
	"errors"
	"io"
	"net/http"
	"path"
	"strings"
	"unicode/utf8"

	"github.com/booksgravity/bookreader/backend/internal/auth"
	"github.com/booksgravity/bookreader/backend/internal/drive"
	"github.com/booksgravity/bookreader/backend/internal/httpx"
)

const maxUploadBytes = 100 << 20

var errNoWriteScope = errors.New("drive write access not granted")

// Upload stores a PDF in the user's library folder and adds it to the library.
func (s *Service) Upload(ctx context.Context, userID, name string, size int64, body io.Reader) error {
	ga, err := s.auth.GetGoogleAccount(ctx, userID)
	if err != nil {
		return err
	}
	if ga.RootFolderID == "" {
		return ErrFolderNotSelected
	}
	if ok, err := s.auth.CanUpload(ctx, userID); err != nil {
		return err
	} else if !ok {
		return errNoWriteScope
	}
	file, err := s.drive.UploadPDF(ctx, userID, ga.RootFolderID, name, size, body)
	if err != nil {
		return err
	}
	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return err
	}
	defer func() { _ = tx.Rollback(ctx) }()
	item := drive.DiscoveredPDF{File: *file, FolderID: ga.RootFolderID, FolderPath: "/"}
	if err := upsertBook(ctx, tx, userID, item, &SyncResult{}); err != nil {
		return err
	}
	return tx.Commit(ctx)
}

// Upload handles POST /api/books/upload?name=file.pdf with the PDF as the body.
func (h *Handlers) Upload(w http.ResponseWriter, r *http.Request) {
	sess, _ := auth.FromContext(r.Context())
	name := strings.TrimSpace(path.Base(r.URL.Query().Get("name")))
	if len(name) > 255 || !utf8.ValidString(name) || !strings.EqualFold(path.Ext(name), ".pdf") {
		httpx.WriteError(w, http.StatusBadRequest, "invalid_name", "Choose a file ending in .pdf")
		return
	}
	if r.ContentLength > maxUploadBytes {
		httpx.WriteError(w, http.StatusRequestEntityTooLarge, "too_large", "PDF must be 100 MB or smaller")
		return
	}
	body := bufio.NewReader(http.MaxBytesReader(w, r.Body, maxUploadBytes))
	if head, _ := body.Peek(5); r.ContentLength <= 0 || string(head) != "%PDF-" {
		httpx.WriteError(w, http.StatusBadRequest, "not_pdf", "That file is not a PDF")
		return
	}

	err := h.service.Upload(r.Context(), sess.UserID, name, r.ContentLength, body)
	switch {
	case err == nil:
		httpx.WriteJSON(w, http.StatusCreated, map[string]bool{"ok": true})
	case errors.Is(err, errNoWriteScope):
		httpx.WriteError(w, http.StatusForbidden, "drive_write_required", "Allow uploads by reconnecting Google Drive")
	case errors.Is(err, ErrFolderNotSelected):
		httpx.WriteError(w, http.StatusBadRequest, "folder_not_selected", "Select a library folder first")
	case errors.Is(err, auth.ErrReauthRequired), errors.Is(err, auth.ErrNoGoogleAccount):
		httpx.WriteError(w, http.StatusUnauthorized, "drive_reauth_required", "Please reconnect your Google account")
	case errors.Is(err, drive.ErrForbidden):
		h.logger.Warn("upload refused", "err", err)
		httpx.WriteError(w, http.StatusForbidden, "upload_refused", "Google Drive refused the upload. Check you can edit this folder.")
	default:
		h.logger.Error("upload book", "err", err)
		httpx.WriteError(w, http.StatusBadGateway, "upload_failed", "Upload failed. Sync to check whether the file arrived.")
	}
}
