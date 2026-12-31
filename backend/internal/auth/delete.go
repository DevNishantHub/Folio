package auth

import (
	"context"
	"net/http"
	"net/url"
	"strings"
	"time"

	"github.com/booksgravity/bookreader/backend/internal/httpx"
)

const googleRevokeURL = "https://oauth2.googleapis.com/revoke"

// revokeGoogle withdraws Drive access. Failure must not block account deletion.
func (s *Service) revokeGoogle(ctx context.Context, userID string) {
	ctx, cancel := context.WithTimeout(ctx, 10*time.Second)
	defer cancel()
	token, err := s.ValidAccessToken(ctx, userID, false)
	if err != nil {
		return
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, googleRevokeURL,
		strings.NewReader(url.Values{"token": {token}}.Encode()))
	if err != nil {
		return
	}
	req.Header.Set("Content-Type", "application/x-www-form-urlencoded")
	if resp, err := s.oauthHTTP.Do(req); err == nil {
		resp.Body.Close()
	}
}

// DeleteAccount handles DELETE /api/account. Related rows cascade.
func (h *Handlers) DeleteAccount(w http.ResponseWriter, r *http.Request) {
	sess, _ := FromContext(r.Context())
	h.service.revokeGoogle(r.Context(), sess.UserID)
	if _, err := h.service.pool.Exec(r.Context(), `DELETE FROM users WHERE id = $1`, sess.UserID); err != nil {
		h.logger.Error("delete account", "err", err)
		httpx.WriteError(w, http.StatusInternalServerError, "internal_error", "Failed to delete account")
		return
	}
	h.service.forgetAccessToken(sess.UserID)
	h.service.ClearSessionCookie(w)
	httpx.WriteJSON(w, http.StatusOK, map[string]bool{"deleted": true})
}
