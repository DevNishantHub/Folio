package auth

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"net/url"
	"regexp"
	"strings"
	"time"

	"github.com/booksgravity/bookreader/backend/internal/crypto"
	"github.com/booksgravity/bookreader/backend/internal/httpx"
	"github.com/jackc/pgx/v5"
)

const (
	googleAuthURL     = "https://accounts.google.com/o/oauth2/v2/auth"
	googleTokenURL    = "https://oauth2.googleapis.com/token"
	googleUserInfoURL = "https://openidconnect.googleapis.com/v1/userinfo"
)

type googleTokenResponse struct {
	AccessToken  string `json:"access_token"`
	RefreshToken string `json:"refresh_token"`
	ExpiresIn    int    `json:"expires_in"`
	Scope        string `json:"scope"`
	TokenType    string `json:"token_type"`
	Error        string `json:"error"`
	ErrorDesc    string `json:"error_description"`
}

type googleUserInfo struct {
	Sub     string `json:"sub"`
	Email   string `json:"email"`
	Name    string `json:"name"`
	Picture string `json:"picture"`
}

// Handlers exposes HTTP handlers for authentication endpoints.
type Handlers struct {
	service *Service
	logger  *slog.Logger
}

// NewHandlers constructs auth HTTP handlers.
func NewHandlers(service *Service, logger *slog.Logger) *Handlers {
	return &Handlers{service: service, logger: logger}
}

const oauthCookieName = "br_oauth"

var challengePattern = regexp.MustCompile(`^[0-9a-f]{64}$`)

// setOAuthCookie binds an OAuth attempt to the browser that started it.
// Lax is required so the cookie is sent on Google's top-level redirect back.
func (h *Handlers) setOAuthCookie(w http.ResponseWriter, value string, maxAge int) {
	http.SetCookie(w, &http.Cookie{
		Name:     oauthCookieName,
		Value:    value,
		Path:     "/api/auth",
		MaxAge:   maxAge,
		HttpOnly: true,
		Secure:   h.service.cfg.CookieSecure,
		SameSite: http.SameSiteLaxMode,
	})
}

// StartGoogleOAuth handles GET /api/auth/google.
func (h *Handlers) StartGoogleOAuth(w http.ResponseWriter, r *http.Request) {
	if h.service.cfg.GoogleClientID == "" || h.service.cfg.GoogleClientSecret == "" {
		httpx.WriteError(w, http.StatusServiceUnavailable, "oauth_not_configured", "Google OAuth credentials are not configured on the server")
		return
	}

	state, err := crypto.RandomToken(32)
	if err != nil {
		h.logger.Error("generate oauth state", "err", err)
		httpx.WriteError(w, http.StatusInternalServerError, "internal_error", "Failed to initiate authentication")
		return
	}

	returnTo := httpx.SafeReturnPath(r.URL.Query().Get("returnTo"))
	challenge := r.URL.Query().Get("challenge")
	if !challengePattern.MatchString(challenge) {
		httpx.WriteError(w, http.StatusBadRequest, "invalid_challenge", "Start sign-in from the app")
		return
	}
	browserToken, err := crypto.RandomToken(32)
	if err != nil {
		h.logger.Error("generate oauth browser token", "err", err)
		httpx.WriteError(w, http.StatusInternalServerError, "internal_error", "Failed to initiate authentication")
		return
	}
	var existingUserID *string
	if sess, err := h.service.SessionFromRequest(r); err == nil {
		uid := sess.UserID
		existingUserID = &uid
	}

	stateHash := crypto.HashToken(state)
	expiresAt := time.Now().Add(10 * time.Minute)
	_, err = h.service.pool.Exec(r.Context(), `
		INSERT INTO oauth_states (state_hash, user_id, return_to, expires_at, browser_hash, challenge)
		VALUES ($1, $2, $3, $4, $5, $6)
	`, stateHash, existingUserID, returnTo, expiresAt, crypto.HashToken(browserToken), challenge)
	if err != nil {
		h.logger.Error("store oauth state", "err", err)
		httpx.WriteError(w, http.StatusInternalServerError, "internal_error", "Failed to initiate authentication")
		return
	}

	// Opportunistically clean expired state rows.
	_, _ = h.service.pool.Exec(r.Context(), `DELETE FROM oauth_states WHERE expires_at < NOW()`)

	h.setOAuthCookie(w, browserToken, 600)

	params := url.Values{}
	params.Set("client_id", h.service.cfg.GoogleClientID)
	params.Set("redirect_uri", h.service.cfg.GoogleRedirectURL)
	params.Set("response_type", "code")
	params.Set("scope", OAuthScope)
	params.Set("state", state)
	params.Set("access_type", "offline")
	params.Set("prompt", "consent")
	params.Set("include_granted_scopes", "true")

	http.Redirect(w, r, googleAuthURL+"?"+params.Encode(), http.StatusFound)
}

// GoogleCallback handles GET /api/auth/google/callback.
func (h *Handlers) GoogleCallback(w http.ResponseWriter, r *http.Request) {
	frontendBase := h.service.cfg.FrontendURL
	redirectErr := func(code string) {
		http.Redirect(w, r, frontendBase+"/login?error="+url.QueryEscape(code), http.StatusFound)
	}

	if errParam := r.URL.Query().Get("error"); errParam != "" {
		h.logger.Warn("google oauth denied", "error", errParam)
		redirectErr("access_denied")
		return
	}

	state := strings.TrimSpace(r.URL.Query().Get("state"))
	code := strings.TrimSpace(r.URL.Query().Get("code"))
	if state == "" || code == "" {
		redirectErr("invalid_callback")
		return
	}

	browserCookie, err := r.Cookie(oauthCookieName)
	if err != nil || browserCookie.Value == "" {
		redirectErr("invalid_state")
		return
	}

	// Atomically consume state to prevent replay attacks.
	var existingUserID *string
	var returnTo, challenge string
	err = h.service.pool.QueryRow(r.Context(), `
		DELETE FROM oauth_states
		WHERE state_hash = $1 AND browser_hash = $2 AND expires_at > NOW()
		RETURNING user_id, return_to, challenge
	`, crypto.HashToken(state), crypto.HashToken(browserCookie.Value)).Scan(&existingUserID, &returnTo, &challenge)
	if err != nil {
		h.logger.Warn("invalid or expired oauth state", "err", err)
		redirectErr("invalid_state")
		return
	}
	h.setOAuthCookie(w, "", -1)

	tok, err := h.service.exchangeGoogleCode(r.Context(), code)
	if err != nil {
		h.logger.Error("exchange google code", "err", err)
		redirectErr("token_exchange_failed")
		return
	}

	info, err := h.service.fetchGoogleUserInfo(r.Context(), tok.AccessToken)
	if err != nil {
		h.logger.Error("fetch google userinfo", "err", err)
		redirectErr("userinfo_failed")
		return
	}

	userID, err := h.service.upsertUserAndGoogleAccount(r.Context(), existingUserID, info, tok)
	if err != nil {
		h.logger.Error("upsert google account", "err", err)
		redirectErr("account_save_failed")
		return
	}

	// Create a short-lived single-use exchange code so cross-origin SPAs work even when
	// browsers (Safari/iOS, Brave, Firefox ETP, Chrome Incognito) block third-party cookies.
	rawCode, err := crypto.RandomToken(32)
	if err != nil {
		h.logger.Error("generate auth exchange code", "err", err)
		redirectErr("session_failed")
		return
	}
	safeReturn := httpx.SafeReturnPath(returnTo)
	_, err = h.service.pool.Exec(r.Context(), `
		INSERT INTO auth_exchange_codes (code_hash, user_id, return_to, expires_at, challenge)
		VALUES ($1, $2, $3, $4, $5)
	`, crypto.HashToken(rawCode), userID, safeReturn, time.Now().Add(2*time.Minute), challenge)
	if err != nil {
		h.logger.Error("store auth exchange code", "err", err)
		redirectErr("session_failed")
		return
	}
	_, _ = h.service.pool.Exec(r.Context(), `DELETE FROM auth_exchange_codes WHERE expires_at < NOW()`)

	callbackURL := frontendBase + "/auth/callback?code=" + url.QueryEscape(rawCode) + "&returnTo=" + url.QueryEscape(safeReturn)
	http.Redirect(w, r, callbackURL, http.StatusFound)
}

// ExchangeCode handles POST /api/auth/exchange.
// Atomically consumes a short-lived single-use code, sets the HttpOnly cookie,
// and returns a revocable opaque session token for browsers blocking third-party cookies.
func (h *Handlers) ExchangeCode(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Code     string `json:"code"`
		Verifier string `json:"verifier"`
	}
	if err := httpx.DecodeJSON(w, r, &req, 4*1024); err != nil || strings.TrimSpace(req.Code) == "" || req.Verifier == "" {
		httpx.WriteError(w, http.StatusBadRequest, "invalid_code", "Exchange code is required")
		return
	}

	var userID, returnTo string
	err := h.service.pool.QueryRow(r.Context(), `
		DELETE FROM auth_exchange_codes
		WHERE code_hash = $1 AND challenge = $2 AND expires_at > NOW()
		RETURNING user_id, return_to
	`, crypto.HashToken(strings.TrimSpace(req.Code)), crypto.HashToken(req.Verifier)).Scan(&userID, &returnTo)
	if err != nil {
		httpx.WriteError(w, http.StatusUnauthorized, "invalid_code", "Sign-in code is invalid or expired")
		return
	}

	rawSession, sess, err := h.service.CreateSession(r.Context(), userID)
	if err != nil {
		h.logger.Error("create session during exchange", "err", err)
		httpx.WriteError(w, http.StatusInternalServerError, "internal_error", "Failed to create session")
		return
	}

	profile, err := h.service.GetUserProfile(r.Context(), sess)
	if err != nil {
		h.logger.Error("load profile during exchange", "err", err)
		httpx.WriteError(w, http.StatusInternalServerError, "internal_error", "Failed to load user profile")
		return
	}

	h.service.SetSessionCookie(w, rawSession, sess.ExpiresAt)
	w.Header().Set("Cache-Control", "no-store")
	httpx.WriteJSON(w, http.StatusOK, map[string]any{
		"token":    rawSession,
		"user":     profile,
		"returnTo": httpx.SafeReturnPath(returnTo),
	})
}

// Logout handles POST /api/auth/logout.
func (h *Handlers) Logout(w http.ResponseWriter, r *http.Request) {
	if bearer := bearerTokenFromHeader(r); bearer != "" {
		_ = h.service.DeleteSession(r.Context(), bearer)
	}
	if cookie, err := r.Cookie(SessionCookieName); err == nil {
		_ = h.service.DeleteSession(r.Context(), cookie.Value)
	}
	h.service.ClearSessionCookie(w)
	httpx.WriteJSON(w, http.StatusOK, map[string]bool{"ok": true})
}

// Me handles GET /api/auth/me.
func (h *Handlers) Me(w http.ResponseWriter, r *http.Request) {
	sess, ok := FromContext(r.Context())
	if !ok {
		httpx.WriteError(w, http.StatusUnauthorized, "unauthorized", "Authentication required")
		return
	}
	profile, err := h.service.GetUserProfile(r.Context(), sess)
	if err != nil {
		h.logger.Error("load user profile", "err", err)
		httpx.WriteError(w, http.StatusInternalServerError, "internal_error", "Failed to load user profile")
		return
	}
	w.Header().Set("Cache-Control", "no-store")
	httpx.WriteJSON(w, http.StatusOK, profile)
}

func (s *Service) exchangeGoogleCode(ctx context.Context, code string) (*googleTokenResponse, error) {
	form := url.Values{}
	form.Set("code", code)
	form.Set("client_id", s.cfg.GoogleClientID)
	form.Set("client_secret", s.cfg.GoogleClientSecret)
	form.Set("redirect_uri", s.cfg.GoogleRedirectURL)
	form.Set("grant_type", "authorization_code")
	return s.doTokenRequest(ctx, form)
}

func (s *Service) refreshGoogleToken(ctx context.Context, refreshToken string) (*googleTokenResponse, error) {
	form := url.Values{}
	form.Set("refresh_token", refreshToken)
	form.Set("client_id", s.cfg.GoogleClientID)
	form.Set("client_secret", s.cfg.GoogleClientSecret)
	form.Set("grant_type", "refresh_token")

	tok, err := s.doTokenRequest(ctx, form)
	if err != nil {
		if strings.Contains(err.Error(), "invalid_grant") {
			return nil, ErrReauthRequired
		}
		return nil, err
	}
	return tok, nil
}

func (s *Service) doTokenRequest(ctx context.Context, form url.Values) (*googleTokenResponse, error) {
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, googleTokenURL, strings.NewReader(form.Encode()))
	if err != nil {
		return nil, err
	}
	req.Header.Set("Content-Type", "application/x-www-form-urlencoded")

	resp, err := s.oauthHTTP.Do(req)
	if err != nil {
		return nil, fmt.Errorf("google token request: %w", err)
	}
	defer resp.Body.Close()

	body, err := io.ReadAll(io.LimitReader(resp.Body, 1<<20))
	if err != nil {
		return nil, fmt.Errorf("read token response: %w", err)
	}

	var tr googleTokenResponse
	if err := json.Unmarshal(body, &tr); err != nil {
		return nil, fmt.Errorf("decode token response (status %d): %w", resp.StatusCode, err)
	}
	if resp.StatusCode != http.StatusOK || tr.AccessToken == "" {
		return nil, fmt.Errorf("google token error (%d): %s %s", resp.StatusCode, tr.Error, tr.ErrorDesc)
	}
	return &tr, nil
}

func (s *Service) fetchGoogleUserInfo(ctx context.Context, accessToken string) (*googleUserInfo, error) {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, googleUserInfoURL, nil)
	if err != nil {
		return nil, err
	}
	req.Header.Set("Authorization", "Bearer "+accessToken)

	resp, err := s.oauthHTTP.Do(req)
	if err != nil {
		return nil, fmt.Errorf("fetch userinfo: %w", err)
	}
	defer resp.Body.Close()

	if resp.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("userinfo returned status %d", resp.StatusCode)
	}

	var info googleUserInfo
	if err := json.NewDecoder(io.LimitReader(resp.Body, 1<<20)).Decode(&info); err != nil {
		return nil, fmt.Errorf("decode userinfo: %w", err)
	}
	if info.Sub == "" || info.Email == "" {
		return nil, errors.New("incomplete google profile returned")
	}
	return &info, nil
}

func (s *Service) upsertUserAndGoogleAccount(ctx context.Context, existingUserID *string, info *googleUserInfo, tok *googleTokenResponse) (string, error) {
	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return "", err
	}
	defer func() { _ = tx.Rollback(ctx) }()

	var userID string
	if existingUserID != nil && *existingUserID != "" {
		userID = *existingUserID
	} else {
		// Look up existing user by Google account ID first, then email.
		err = tx.QueryRow(ctx, `SELECT user_id FROM google_accounts WHERE google_user_id = $1`, info.Sub).Scan(&userID)
		if errors.Is(err, pgx.ErrNoRows) {
			err = tx.QueryRow(ctx, `
				INSERT INTO users (email, display_name, avatar_url)
				VALUES ($1, $2, $3)
				ON CONFLICT (email) DO UPDATE SET
					display_name = EXCLUDED.display_name,
					avatar_url = EXCLUDED.avatar_url,
					updated_at = NOW()
				RETURNING id
			`, info.Email, info.Name, info.Picture).Scan(&userID)
		}
		if err != nil {
			return "", fmt.Errorf("resolve user: %w", err)
		}
	}

	encAccess, err := s.cipher.Encrypt(tok.AccessToken)
	if err != nil {
		return "", err
	}
	var encRefresh []byte
	if tok.RefreshToken != "" {
		encRefresh, err = s.cipher.Encrypt(tok.RefreshToken)
		if err != nil {
			return "", err
		}
	}

	expiry := time.Now().Add(time.Duration(tok.ExpiresIn) * time.Second)
	_, err = tx.Exec(ctx, `
		INSERT INTO google_accounts (
			user_id, google_user_id, email, name, picture_url,
			encrypted_access_token, encrypted_refresh_token, token_expiry, scopes
		) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
		ON CONFLICT (user_id) DO UPDATE SET
			google_user_id = EXCLUDED.google_user_id,
			email = EXCLUDED.email,
			name = EXCLUDED.name,
			picture_url = EXCLUDED.picture_url,
			encrypted_access_token = EXCLUDED.encrypted_access_token,
			encrypted_refresh_token = COALESCE(NULLIF(EXCLUDED.encrypted_refresh_token, ''::bytea), google_accounts.encrypted_refresh_token),
			token_expiry = EXCLUDED.token_expiry,
			scopes = EXCLUDED.scopes,
			updated_at = NOW()
	`, userID, info.Sub, info.Email, info.Name, info.Picture, encAccess, encRefresh, expiry, tok.Scope)
	if err != nil {
		return "", fmt.Errorf("upsert google_accounts: %w", err)
	}

	if err := tx.Commit(ctx); err != nil {
		return "", err
	}
	s.forgetAccessToken(userID)
	return userID, nil
}
