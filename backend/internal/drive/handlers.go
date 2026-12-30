package drive

import (
	"errors"
	"log/slog"
	"net/http"
	"strings"

	"github.com/booksgravity/bookreader/backend/internal/auth"
	"github.com/booksgravity/bookreader/backend/internal/httpx"
)

// Handlers exposes Drive folder browsing and library folder selection endpoints.
type Handlers struct {
	auth   *auth.Service
	client *Client
	logger *slog.Logger
}

// NewHandlers creates Drive HTTP handlers.
func NewHandlers(authSvc *auth.Service, client *Client, logger *slog.Logger) *Handlers {
	return &Handlers{auth: authSvc, client: client, logger: logger}
}

// ListFolders handles GET /api/drive/folders?parentId=...
func (h *Handlers) ListFolders(w http.ResponseWriter, r *http.Request) {
	sess, ok := auth.FromContext(r.Context())
	if !ok {
		httpx.WriteError(w, http.StatusUnauthorized, "unauthorized", "Authentication required")
		return
	}

	parentID := strings.TrimSpace(r.URL.Query().Get("parentId"))
	if parentID == "" {
		parentID = "root"
	}

	folders, err := h.client.ListFolders(r.Context(), sess.UserID, parentID)
	if err != nil {
		if errors.Is(err, auth.ErrNoGoogleAccount) {
			httpx.WriteError(w, http.StatusBadRequest, "drive_not_connected", "Connect your Google account first")
			return
		}
		if errors.Is(err, auth.ErrReauthRequired) {
			httpx.WriteError(w, http.StatusUnauthorized, "drive_reauth_required", "Google session expired. Please reconnect your account.")
			return
		}
		h.logger.Error("list drive folders", "err", err, "user_id", sess.UserID)
		httpx.WriteError(w, http.StatusBadGateway, "drive_error", "Failed to list Google Drive folders")
		return
	}

	if folders == nil {
		folders = []File{}
	}
	httpx.WriteJSON(w, http.StatusOK, map[string]any{
		"parentId": parentID,
		"folders":  folders,
	})
}

// SelectFolder handles PUT /api/drive/folder.
func (h *Handlers) SelectFolder(w http.ResponseWriter, r *http.Request) {
	sess, ok := auth.FromContext(r.Context())
	if !ok {
		httpx.WriteError(w, http.StatusUnauthorized, "unauthorized", "Authentication required")
		return
	}

	var req struct {
		FolderID   string `json:"folderId"`
		FolderName string `json:"folderName"`
	}
	if err := httpx.DecodeJSON(w, r, &req, 16*1024); err != nil {
		httpx.WriteError(w, http.StatusBadRequest, "invalid_request", err.Error())
		return
	}

	folderID := strings.TrimSpace(req.FolderID)
	if folderID == "" {
		httpx.WriteError(w, http.StatusBadRequest, "invalid_folder", "folderId is required")
		return
	}

	folderName := strings.TrimSpace(req.FolderName)
	if folderID == "root" && folderName == "" {
		folderName = "My Drive"
	} else {
		// Verify folder exists and is accessible using user's Drive token.
		meta, err := h.client.GetFile(r.Context(), sess.UserID, folderID)
		if err != nil {
			if errors.Is(err, ErrNotFound) {
				httpx.WriteError(w, http.StatusNotFound, "folder_not_found", "Selected Google Drive folder was not found")
				return
			}
			if errors.Is(err, auth.ErrReauthRequired) {
				httpx.WriteError(w, http.StatusUnauthorized, "drive_reauth_required", "Google session expired. Please reconnect your account.")
				return
			}
			h.logger.Error("verify drive folder", "err", err, "folder_id", folderID)
			httpx.WriteError(w, http.StatusBadGateway, "drive_error", "Could not verify Google Drive folder")
			return
		}
		if meta.MimeType != FolderMimeType {
			httpx.WriteError(w, http.StatusBadRequest, "not_a_folder", "Selected item is not a Google Drive folder")
			return
		}
		if folderName == "" {
			folderName = meta.Name
		}
	}

	if err := h.auth.UpdateRootFolder(r.Context(), sess.UserID, folderID, folderName); err != nil {
		if errors.Is(err, auth.ErrNoGoogleAccount) {
			httpx.WriteError(w, http.StatusBadRequest, "drive_not_connected", "Connect your Google account first")
			return
		}
		h.logger.Error("update root folder", "err", err)
		httpx.WriteError(w, http.StatusInternalServerError, "internal_error", "Failed to save library folder")
		return
	}

	httpx.WriteJSON(w, http.StatusOK, map[string]string{
		"rootFolderId":   folderID,
		"rootFolderName": folderName,
	})
}
