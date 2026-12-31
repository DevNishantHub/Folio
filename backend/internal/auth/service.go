package auth

import (
	"context"
	"crypto/subtle"
	"errors"
	"fmt"
	"net/http"
	"strings"
	"sync"
	"time"

	"github.com/booksgravity/bookreader/backend/internal/config"
	"github.com/booksgravity/bookreader/backend/internal/crypto"
	"github.com/booksgravity/bookreader/backend/internal/httpx"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

const (
	SessionCookieName = "br_session"
	OAuthScope        = "openid email profile https://www.googleapis.com/auth/drive.readonly https://www.googleapis.com/auth/drive.file"
)

var (
	ErrUnauthenticated = errors.New("unauthenticated")
	ErrNoGoogleAccount = errors.New("google account not connected")
	ErrReauthRequired  = errors.New("google authentication expired; please reconnect")
)

type ctxKey string

const sessionCtxKey ctxKey = "auth_session"

// Session represents an authenticated user session.
type Session struct {
	ID        string
	UserID    string
	CSRFToken string
	ExpiresAt time.Time
	ViaBearer bool
}

// UserProfile is returned by GET /api/auth/me (never contains tokens or credentials).
type UserProfile struct {
	ID             string     `json:"id"`
	Email          string     `json:"email"`
	DisplayName    string     `json:"displayName"`
	AvatarURL      string     `json:"avatarUrl"`
	GoogleEmail    string     `json:"googleEmail,omitempty"`
	DriveConnected bool       `json:"driveConnected"`
	RootFolderID   string     `json:"rootFolderId,omitempty"`
	RootFolderName string     `json:"rootFolderName,omitempty"`
	LastSyncedAt   *time.Time `json:"lastSyncedAt,omitempty"`
	CSRFToken      string     `json:"csrfToken"`
}

// GoogleAccount holds decrypted metadata and tokens for internal backend calls only.
type GoogleAccount struct {
	ID             string
	UserID         string
	GoogleUserID   string
	Email          string
	AccessToken    string
	RefreshToken   string
	TokenExpiry    *time.Time
	RootFolderID   string
	RootFolderName string
}

// Service manages user sessions, OAuth state tokens, and encrypted Google tokens.
type Service struct {
	pool      *pgxpool.Pool
	cfg       *config.Config
	cipher    *crypto.TokenCipher
	oauthHTTP *http.Client

	refreshMu    sync.Mutex
	refreshLocks map[string]*sync.Mutex

	tokens sync.Map // userID -> cachedToken
}

type cachedToken struct {
	token  string
	expiry time.Time
}

func (s *Service) cachedAccessToken(userID string) (string, bool) {
	v, ok := s.tokens.Load(userID)
	if !ok {
		return "", false
	}
	c := v.(cachedToken)
	return c.token, time.Until(c.expiry) > 2*time.Minute
}

// forgetAccessToken drops the cached token, e.g. after the Google account is reconnected.
// It takes the refresh lock so an in-flight load cannot re-cache the old token.
func (s *Service) forgetAccessToken(userID string) {
	mu := s.userRefreshLock(userID)
	mu.Lock()
	defer mu.Unlock()
	s.tokens.Delete(userID)
}

// NewService creates a new auth Service.
func NewService(pool *pgxpool.Pool, cfg *config.Config, cipher *crypto.TokenCipher) *Service {
	return &Service{
		pool:         pool,
		cfg:          cfg,
		cipher:       cipher,
		oauthHTTP:    &http.Client{Timeout: 15 * time.Second},
		refreshLocks: make(map[string]*sync.Mutex),
	}
}

// FromContext retrieves the authenticated Session from the request context.
func FromContext(ctx context.Context) (*Session, bool) {
	s, ok := ctx.Value(sessionCtxKey).(*Session)
	return s, ok && s != nil
}

// WithSession returns a child context carrying s (exported for handler unit tests).
func WithSession(ctx context.Context, s *Session) context.Context {
	return context.WithValue(ctx, sessionCtxKey, s)
}

// RequireAuth middleware verifies the session cookie and attaches the Session to context.
func (s *Service) RequireAuth(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		sess, err := s.SessionFromRequest(r)
		if err != nil {
			httpx.WriteError(w, http.StatusUnauthorized, "unauthorized", "Authentication required")
			return
		}
		// Verify CSRF token header on cookie-authenticated mutations.
		// Requests authenticated via Authorization: Bearer are CSRF-immune because
		// browsers never attach Bearer headers automatically on cross-site requests.
		if !sess.ViaBearer {
			switch r.Method {
			case http.MethodPost, http.MethodPut, http.MethodPatch, http.MethodDelete:
				// Logout is allowed even if client lost CSRF token in memory after reload.
				if r.URL.Path != "/api/auth/logout" {
					headerToken := strings.TrimSpace(r.Header.Get("X-CSRF-Token"))
					if headerToken == "" || subtle.ConstantTimeCompare([]byte(headerToken), []byte(sess.CSRFToken)) != 1 {
						httpx.WriteError(w, http.StatusForbidden, "invalid_csrf", "Missing or invalid CSRF token")
						return
					}
				}
			}
		}

		ctx := context.WithValue(r.Context(), sessionCtxKey, sess)
		next.ServeHTTP(w, r.WithContext(ctx))
	})
}

// SessionFromRequest reads and validates the session from either an Authorization: Bearer
// header or the HttpOnly session cookie against PostgreSQL.
func (s *Service) SessionFromRequest(r *http.Request) (*Session, error) {
	rawToken := bearerTokenFromHeader(r)
	viaBearer := rawToken != ""
	if rawToken == "" {
		cookie, err := r.Cookie(SessionCookieName)
		if err != nil || strings.TrimSpace(cookie.Value) == "" {
			return nil, ErrUnauthenticated
		}
		rawToken = cookie.Value
	}

	tokenHash := crypto.HashToken(rawToken)
	var sess Session
	err := s.pool.QueryRow(r.Context(), `
		SELECT id, user_id, csrf_token, expires_at
		FROM sessions
		WHERE token_hash = $1 AND expires_at > NOW()
	`, tokenHash).Scan(&sess.ID, &sess.UserID, &sess.CSRFToken, &sess.ExpiresAt)
	if err != nil {
		return nil, ErrUnauthenticated
	}
	sess.ViaBearer = viaBearer
	return &sess, nil
}

func bearerTokenFromHeader(r *http.Request) string {
	authHeader := strings.TrimSpace(r.Header.Get("Authorization"))
	if len(authHeader) > 7 && strings.EqualFold(authHeader[:7], "bearer ") {
		return strings.TrimSpace(authHeader[7:])
	}
	return ""
}

// CreateSession inserts a new server-side session and returns the raw cookie token and Session.
func (s *Service) CreateSession(ctx context.Context, userID string) (string, *Session, error) {
	rawToken, err := crypto.RandomToken(32)
	if err != nil {
		return "", nil, err
	}
	csrfToken, err := crypto.RandomToken(24)
	if err != nil {
		return "", nil, err
	}
	expiresAt := time.Now().Add(s.cfg.SessionTTL)
	tokenHash := crypto.HashToken(rawToken)

	var sess Session
	err = s.pool.QueryRow(ctx, `
		INSERT INTO sessions (user_id, token_hash, csrf_token, expires_at)
		VALUES ($1, $2, $3, $4)
		RETURNING id, user_id, csrf_token, expires_at
	`, userID, tokenHash, csrfToken, expiresAt).Scan(&sess.ID, &sess.UserID, &sess.CSRFToken, &sess.ExpiresAt)
	if err != nil {
		return "", nil, fmt.Errorf("insert session: %w", err)
	}
	return rawToken, &sess, nil
}

// DeleteSession revokes a session matching the request cookie.
func (s *Service) DeleteSession(ctx context.Context, rawToken string) error {
	if rawToken == "" {
		return nil
	}
	_, err := s.pool.Exec(ctx, `DELETE FROM sessions WHERE token_hash = $1`, crypto.HashToken(rawToken))
	return err
}

// SetSessionCookie writes the secure HttpOnly session cookie.
func (s *Service) SetSessionCookie(w http.ResponseWriter, rawToken string, expiresAt time.Time) {
	http.SetCookie(w, &http.Cookie{
		Name:     SessionCookieName,
		Value:    rawToken,
		Path:     "/",
		Domain:   s.cfg.CookieDomain,
		Expires:  expiresAt,
		MaxAge:   int(time.Until(expiresAt).Seconds()),
		HttpOnly: true,
		Secure:   s.cfg.CookieSecure,
		SameSite: s.cfg.CookieSameSite,
	})
}

// ClearSessionCookie expires the session cookie immediately.
func (s *Service) ClearSessionCookie(w http.ResponseWriter) {
	http.SetCookie(w, &http.Cookie{
		Name:     SessionCookieName,
		Value:    "",
		Path:     "/",
		Domain:   s.cfg.CookieDomain,
		Expires:  time.Unix(0, 0),
		MaxAge:   -1,
		HttpOnly: true,
		Secure:   s.cfg.CookieSecure,
		SameSite: s.cfg.CookieSameSite,
	})
}

// GetUserProfile returns the safe frontend profile for a session.
func (s *Service) GetUserProfile(ctx context.Context, sess *Session) (*UserProfile, error) {
	var p UserProfile
	var googleEmail, rootFolderID, rootFolderName *string
	var lastSynced *time.Time
	var gaID *string

	err := s.pool.QueryRow(ctx, `
		SELECT
			u.id, u.email, u.display_name, u.avatar_url,
			ga.id, ga.email, ga.root_folder_id, ga.root_folder_name, ga.last_synced_at
		FROM users u
		LEFT JOIN google_accounts ga ON ga.user_id = u.id
		WHERE u.id = $1
	`, sess.UserID).Scan(
		&p.ID, &p.Email, &p.DisplayName, &p.AvatarURL,
		&gaID, &googleEmail, &rootFolderID, &rootFolderName, &lastSynced,
	)
	if err != nil {
		return nil, fmt.Errorf("query user profile: %w", err)
	}

	p.CSRFToken = sess.CSRFToken
	if gaID != nil {
		p.DriveConnected = true
		if googleEmail != nil {
			p.GoogleEmail = *googleEmail
		}
		if rootFolderID != nil {
			p.RootFolderID = *rootFolderID
		}
		if rootFolderName != nil {
			p.RootFolderName = *rootFolderName
		}
		p.LastSyncedAt = lastSynced
	}
	return &p, nil
}

// GetGoogleAccount loads and decrypts the user's linked Google account tokens.
func (s *Service) GetGoogleAccount(ctx context.Context, userID string) (*GoogleAccount, error) {
	var ga GoogleAccount
	var encAccess, encRefresh []byte

	err := s.pool.QueryRow(ctx, `
		SELECT id, user_id, google_user_id, email, encrypted_access_token, encrypted_refresh_token,
		       token_expiry, root_folder_id, root_folder_name
		FROM google_accounts
		WHERE user_id = $1
	`, userID).Scan(
		&ga.ID, &ga.UserID, &ga.GoogleUserID, &ga.Email,
		&encAccess, &encRefresh, &ga.TokenExpiry, &ga.RootFolderID, &ga.RootFolderName,
	)
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return nil, ErrNoGoogleAccount
		}
		return nil, fmt.Errorf("query google account: %w", err)
	}

	access, err := s.cipher.Decrypt(encAccess)
	if err != nil {
		return nil, fmt.Errorf("decrypt access token: %w", err)
	}
	ga.AccessToken = access

	if len(encRefresh) > 0 {
		refresh, err := s.cipher.Decrypt(encRefresh)
		if err != nil {
			return nil, fmt.Errorf("decrypt refresh token: %w", err)
		}
		ga.RefreshToken = refresh
	}
	return &ga, nil
}

// ValidAccessToken returns a fresh decrypted Google access token, refreshing if near expiry.
func (s *Service) ValidAccessToken(ctx context.Context, userID string, forceRefresh bool) (string, error) {
	if !forceRefresh {
		if token, ok := s.cachedAccessToken(userID); ok {
			return token, nil
		}
	}

	mu := s.userRefreshLock(userID)
	mu.Lock()
	defer mu.Unlock()

	if forceRefresh {
		s.tokens.Delete(userID)
	} else if token, ok := s.cachedAccessToken(userID); ok {
		return token, nil
	}

	ga, err := s.GetGoogleAccount(ctx, userID)
	if err != nil {
		return "", err
	}

	// Still valid with a 2-minute safety margin.
	if !forceRefresh && ga.AccessToken != "" && ga.TokenExpiry != nil && time.Until(*ga.TokenExpiry) > 2*time.Minute {
		s.tokens.Store(userID, cachedToken{ga.AccessToken, *ga.TokenExpiry})
		return ga.AccessToken, nil
	}

	if ga.RefreshToken == "" {
		if ga.AccessToken != "" && !forceRefresh && (ga.TokenExpiry == nil || time.Now().Before(*ga.TokenExpiry)) {
			return ga.AccessToken, nil
		}
		return "", ErrReauthRequired
	}

	tok, err := s.refreshGoogleToken(ctx, ga.RefreshToken)
	if err != nil {
		return "", err
	}

	encAccess, err := s.cipher.Encrypt(tok.AccessToken)
	if err != nil {
		return "", fmt.Errorf("encrypt refreshed access token: %w", err)
	}

	expiry := time.Now().Add(time.Duration(tok.ExpiresIn) * time.Second)
	if tok.RefreshToken != "" {
		encRefresh, err := s.cipher.Encrypt(tok.RefreshToken)
		if err != nil {
			return "", fmt.Errorf("encrypt rotated refresh token: %w", err)
		}
		_, err = s.pool.Exec(ctx, `
			UPDATE google_accounts
			SET encrypted_access_token = $1, encrypted_refresh_token = $2, token_expiry = $3, updated_at = NOW()
			WHERE user_id = $4
		`, encAccess, encRefresh, expiry, userID)
		if err != nil {
			return "", fmt.Errorf("save refreshed tokens: %w", err)
		}
	} else {
		_, err = s.pool.Exec(ctx, `
			UPDATE google_accounts
			SET encrypted_access_token = $1, token_expiry = $2, updated_at = NOW()
			WHERE user_id = $3
		`, encAccess, expiry, userID)
		if err != nil {
			return "", fmt.Errorf("save refreshed access token: %w", err)
		}
	}

	s.tokens.Store(userID, cachedToken{tok.AccessToken, expiry})
	return tok.AccessToken, nil
}

// UpdateRootFolder updates the user's selected Google Drive library folder.
func (s *Service) UpdateRootFolder(ctx context.Context, userID, folderID, folderName string) error {
	tag, err := s.pool.Exec(ctx, `
		UPDATE google_accounts
		SET root_folder_id = $1, root_folder_name = $2, updated_at = NOW()
		WHERE user_id = $3
	`, folderID, folderName, userID)
	if err != nil {
		return fmt.Errorf("update root folder: %w", err)
	}
	if tag.RowsAffected() == 0 {
		return ErrNoGoogleAccount
	}
	return nil
}

// MarkSynced stamps last_synced_at for the user's Google account.
func (s *Service) MarkSynced(ctx context.Context, userID string) error {
	_, err := s.pool.Exec(ctx, `
		UPDATE google_accounts SET last_synced_at = NOW(), updated_at = NOW() WHERE user_id = $1
	`, userID)
	return err
}

func (s *Service) userRefreshLock(userID string) *sync.Mutex {
	s.refreshMu.Lock()
	defer s.refreshMu.Unlock()
	mu, ok := s.refreshLocks[userID]
	if !ok {
		mu = &sync.Mutex{}
		s.refreshLocks[userID] = mu
	}
	return mu
}

// DriveWriteScope lets Folio create files. It never covers editing existing ones.
const DriveWriteScope = "https://www.googleapis.com/auth/drive.file"

// CanUpload reports whether the user granted DriveWriteScope.
func (s *Service) CanUpload(ctx context.Context, userID string) (bool, error) {
	var ok bool
	err := s.pool.QueryRow(ctx, `SELECT EXISTS (SELECT 1 FROM google_accounts
		WHERE user_id = $1 AND $2 = ANY(string_to_array(scopes, ' ')))`, userID, DriveWriteScope).Scan(&ok)
	return ok, err
}
