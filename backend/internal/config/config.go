package config

import (
	"crypto/rand"
	"encoding/base64"
	"encoding/hex"
	"fmt"
	"log/slog"
	"net/http"
	"os"
	"strconv"
	"strings"
	"time"
)

// Config holds validated runtime configuration loaded from environment variables.
type Config struct {
	Port               string
	Env                string
	LogLevel           slog.Level
	FrontendURL        string
	AllowedOrigins     []string
	BackendURL         string
	DatabaseURL        string
	TokenEncryptionKey []byte
	CookieSecure       bool
	CookieSameSite     http.SameSite
	CookieDomain       string
	SessionTTL         time.Duration
	TrustedProxyHops   int
	GoogleClientID     string
	GoogleClientSecret string
	GoogleRedirectURL  string
}

func (c *Config) IsProduction() bool {
	return strings.EqualFold(c.Env, "production")
}

// Load reads and validates configuration from environment variables.
func Load() (*Config, error) {
	env := envOr("ENV", "development")
	isProd := strings.EqualFold(env, "production")

	port := envOr("PORT", "8080")
	frontendURL := strings.TrimRight(envOr("FRONTEND_URL", "http://localhost:5173"), "/")
	backendURL := strings.TrimRight(envOr("BACKEND_URL", "http://localhost:"+port), "/")

	allowedRaw := envOr("ALLOWED_ORIGINS", frontendURL)
	var allowed []string
	for _, o := range strings.Split(allowedRaw, ",") {
		o = strings.TrimRight(strings.TrimSpace(o), "/")
		if o != "" {
			allowed = append(allowed, o)
		}
	}
	if len(allowed) == 0 && frontendURL != "" {
		allowed = []string{frontendURL}
	}

	dbURL := os.Getenv("DATABASE_URL")
	if dbURL == "" {
		return nil, fmt.Errorf("DATABASE_URL is required")
	}

	keyStr := strings.TrimSpace(os.Getenv("TOKEN_ENCRYPTION_KEY"))
	var encKey []byte
	var err error
	if keyStr == "" {
		if isProd {
			return nil, fmt.Errorf("TOKEN_ENCRYPTION_KEY is required in production")
		}
		// Generate ephemeral dev key so local smoke runs don't fail silently.
		// Restarting invalidates encrypted tokens in dev unless TOKEN_ENCRYPTION_KEY is set.
		encKey = make([]byte, 32)
		if _, err := rand.Read(encKey); err != nil {
			return nil, fmt.Errorf("generate ephemeral encryption key: %w", err)
		}
		slog.Warn("TOKEN_ENCRYPTION_KEY not set; using ephemeral key for development")
	} else {
		encKey, err = decodeEncryptionKey(keyStr)
		if err != nil {
			return nil, fmt.Errorf("invalid TOKEN_ENCRYPTION_KEY: %w", err)
		}
	}

	cookieSecure := envBool("COOKIE_SECURE", isProd)
	sameSiteStr := strings.ToLower(envOr("COOKIE_SAMESITE", func() string {
		if isProd {
			return "none"
		}
		return "lax"
	}()))
	var sameSite http.SameSite
	switch sameSiteStr {
	case "none":
		sameSite = http.SameSiteNoneMode
		if !cookieSecure && isProd {
			return nil, fmt.Errorf("COOKIE_SECURE must be true when COOKIE_SAMESITE=none")
		}
	case "strict":
		sameSite = http.SameSiteStrictMode
	default:
		sameSite = http.SameSiteLaxMode
	}

	ttlHours := envInt("SESSION_TTL_HOURS", 168) // 7 days
	if ttlHours < 1 {
		ttlHours = 24
	}

	redirectURL := strings.TrimSpace(os.Getenv("GOOGLE_REDIRECT_URL"))
	if redirectURL == "" {
		redirectURL = backendURL + "/api/auth/google/callback"
	}

	level := parseLogLevel(envOr("LOG_LEVEL", "info"))

	defaultHops := 0
	if isProd {
		defaultHops = 1
	}

	return &Config{
		TrustedProxyHops:   max(0, envInt("TRUSTED_PROXY_HOPS", defaultHops)),
		Port:               port,
		Env:                env,
		LogLevel:           level,
		FrontendURL:        frontendURL,
		AllowedOrigins:     allowed,
		BackendURL:         backendURL,
		DatabaseURL:        dbURL,
		TokenEncryptionKey: encKey,
		CookieSecure:       cookieSecure,
		CookieSameSite:     sameSite,
		CookieDomain:       strings.TrimSpace(os.Getenv("COOKIE_DOMAIN")),
		SessionTTL:         time.Duration(ttlHours) * time.Hour,
		GoogleClientID:     strings.TrimSpace(os.Getenv("GOOGLE_CLIENT_ID")),
		GoogleClientSecret: strings.TrimSpace(os.Getenv("GOOGLE_CLIENT_SECRET")),
		GoogleRedirectURL:  redirectURL,
	}, nil
}

func decodeEncryptionKey(s string) ([]byte, error) {
	if len(s) == 64 {
		b, err := hex.DecodeString(s)
		if err == nil && len(b) == 32 {
			return b, nil
		}
	}
	if b, err := base64.StdEncoding.DecodeString(s); err == nil && len(b) == 32 {
		return b, nil
	}
	if b, err := base64.RawStdEncoding.DecodeString(s); err == nil && len(b) == 32 {
		return b, nil
	}
	if len(s) == 32 {
		return []byte(s), nil
	}
	return nil, fmt.Errorf("must decode to exactly 32 bytes (64 hex chars or base64)")
}

func parseLogLevel(s string) slog.Level {
	switch strings.ToLower(s) {
	case "debug":
		return slog.LevelDebug
	case "warn", "warning":
		return slog.LevelWarn
	case "error":
		return slog.LevelError
	default:
		return slog.LevelInfo
	}
}

func envOr(key, fallback string) string {
	if v := strings.TrimSpace(os.Getenv(key)); v != "" {
		return v
	}
	return fallback
}

func envBool(key string, fallback bool) bool {
	v := strings.TrimSpace(os.Getenv(key))
	if v == "" {
		return fallback
	}
	b, err := strconv.ParseBool(v)
	if err != nil {
		return fallback
	}
	return b
}

func envInt(key string, fallback int) int {
	v := strings.TrimSpace(os.Getenv(key))
	if v == "" {
		return fallback
	}
	n, err := strconv.Atoi(v)
	if err != nil {
		return fallback
	}
	return n
}
