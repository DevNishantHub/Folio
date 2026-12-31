package main

import (
	"context"
	"errors"
	"log/slog"
	"net/http"
	"os"
	"os/signal"
	"syscall"
	"time"

	"github.com/booksgravity/bookreader/backend/internal/auth"
	"github.com/booksgravity/bookreader/backend/internal/bookmarks"
	"github.com/booksgravity/bookreader/backend/internal/books"
	"github.com/booksgravity/bookreader/backend/internal/collections"
	"github.com/booksgravity/bookreader/backend/internal/config"
	"github.com/booksgravity/bookreader/backend/internal/crypto"
	"github.com/booksgravity/bookreader/backend/internal/database"
	"github.com/booksgravity/bookreader/backend/internal/drive"
	"github.com/booksgravity/bookreader/backend/internal/errreport"
	"github.com/booksgravity/bookreader/backend/internal/httpx"
	"github.com/booksgravity/bookreader/backend/internal/middleware"
	"github.com/booksgravity/bookreader/backend/internal/reader"
	"github.com/go-chi/chi/v5"
	chimw "github.com/go-chi/chi/v5/middleware"
)

func main() {
	cfg, err := config.Load()
	if err != nil {
		slog.Error("failed to load configuration", "err", err)
		os.Exit(1)
	}

	logger := slog.New(errreport.Wrap(
		slog.NewJSONHandler(os.Stdout, &slog.HandlerOptions{Level: cfg.LogLevel}),
		os.Getenv("ERROR_WEBHOOK_URL")))
	slog.SetDefault(logger)

	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()

	pool, err := database.Connect(ctx, cfg.DatabaseURL)
	if err != nil {
		logger.Error("failed to connect to PostgreSQL", "err", err)
		os.Exit(1)
	}
	defer pool.Close()

	if err := database.Migrate(ctx, pool, logger); err != nil {
		logger.Error("failed to run database migrations", "err", err)
		os.Exit(1)
	}

	cipher, err := crypto.NewTokenCipher(cfg.TokenEncryptionKey)
	if err != nil {
		logger.Error("failed to initialize token cipher", "err", err)
		os.Exit(1)
	}

	authSvc := auth.NewService(pool, cfg, cipher)
	driveClient := drive.NewClient(authSvc)
	booksSvc := books.NewService(pool, authSvc, driveClient)

	authHandlers := auth.NewHandlers(authSvc, logger)
	driveHandlers := drive.NewHandlers(authSvc, driveClient, logger)
	booksHandlers := books.NewHandlers(booksSvc, driveClient, logger)
	readerHandlers := reader.NewHandlers(pool, logger)
	bookmarkHandlers := bookmarks.NewHandlers(pool, logger)
	collectionHandlers := collections.NewHandlers(pool, logger)

	limiter := middleware.NewRateLimiter(15, 60).TrustProxies(cfg.TrustedProxyHops)

	r := chi.NewRouter()
	r.Use(chimw.RequestID)
	r.Use(chimw.Recoverer)
	r.Use(middleware.SecurityHeaders)
	r.Use(middleware.CORS(cfg.AllowedOrigins))
	r.Use(middleware.RequestLogger(logger))
	r.Use(limiter.Middleware)

	// Health checks for Render (and browser root check)
	healthHandler := func(w http.ResponseWriter, req *http.Request) {
		pingCtx, pCancel := context.WithTimeout(req.Context(), 3*time.Second)
		defer pCancel()
		if err := pool.Ping(pingCtx); err != nil {
			httpx.WriteError(w, http.StatusServiceUnavailable, "db_unhealthy", "Database unreachable")
			return
		}
		httpx.WriteJSON(w, http.StatusOK, map[string]any{
			"status":          "ok",
			"service":         "bookreader-api",
			"database":        "connected",
			"oauthConfigured": cfg.GoogleClientID != "" && cfg.GoogleClientSecret != "",
			"timestamp":       time.Now().UTC().Format(time.RFC3339),
		})
	}
	r.Get("/", healthHandler)
	r.Get("/healthz", healthHandler)
	r.Get("/health", healthHandler)
	r.Get("/api/health", healthHandler)

	// Public OAuth endpoints
	r.Get("/api/auth/google", authHandlers.StartGoogleOAuth)
	r.Get("/api/auth/google/callback", authHandlers.GoogleCallback)
	r.With(middleware.OriginCheck(cfg.AllowedOrigins)).Post("/api/auth/exchange", authHandlers.ExchangeCode)

	// Protected API routes
	r.Group(func(pr chi.Router) {
		pr.Use(middleware.OriginCheck(cfg.AllowedOrigins))
		pr.Use(authSvc.RequireAuth)

		// Auth
		pr.Post("/api/auth/logout", authHandlers.Logout)
		pr.Get("/api/auth/me", authHandlers.Me)
		pr.Delete("/api/account", authHandlers.DeleteAccount)
		pr.Get("/api/reading/stats", readerHandlers.Stats)
		pr.Get("/api/books/{id}/highlights", bookmarkHandlers.ListHighlights)
		pr.Post("/api/books/{id}/highlights", bookmarkHandlers.CreateHighlight)
		pr.Patch("/api/highlights/{id}", bookmarkHandlers.UpdateHighlight)
		pr.Delete("/api/highlights/{id}", bookmarkHandlers.DeleteHighlight)

		// Google Drive folder selection
		pr.Get("/api/drive/folders", driveHandlers.ListFolders)
		pr.Put("/api/drive/folder", driveHandlers.SelectFolder)

		// Books
		pr.Get("/api/books", booksHandlers.List)
		pr.Get("/api/books/folders", booksHandlers.Folders)
		pr.Get("/api/books/recent", booksHandlers.Recent)
		pr.Post("/api/books/sync", booksHandlers.Sync)
		pr.Get("/api/books/sync", booksHandlers.SyncStatus)
		pr.Post("/api/books/upload", booksHandlers.Upload)
		pr.Get("/api/books/{id}", booksHandlers.Get)
		pr.Patch("/api/books/{id}", booksHandlers.Update)
		pr.Get("/api/books/{id}/content", booksHandlers.StreamContent)
		pr.Head("/api/books/{id}/content", booksHandlers.StreamContent)
		pr.Get("/api/books/{id}/cover", booksHandlers.GetCover)
		pr.Put("/api/books/{id}/cover", booksHandlers.UploadCover)
		pr.Put("/api/books/{id}/collections", collectionHandlers.SetBookCollections)

		// Reading progress & history
		pr.Get("/api/books/{id}/progress", readerHandlers.GetProgress)
		pr.Put("/api/books/{id}/progress", readerHandlers.UpdateProgress)
		pr.Get("/api/reading/history", readerHandlers.History)

		// Bookmarks & Notes
		pr.Get("/api/books/{id}/bookmarks", bookmarkHandlers.ListBookmarks)
		pr.Post("/api/books/{id}/bookmarks", bookmarkHandlers.CreateBookmark)
		pr.Delete("/api/bookmarks/{id}", bookmarkHandlers.DeleteBookmark)
		pr.Get("/api/books/{id}/notes", bookmarkHandlers.ListNotes)
		pr.Post("/api/books/{id}/notes", bookmarkHandlers.CreateNote)
		pr.Patch("/api/notes/{id}", bookmarkHandlers.UpdateNote)
		pr.Delete("/api/notes/{id}", bookmarkHandlers.DeleteNote)

		// Collections
		pr.Get("/api/collections", collectionHandlers.List)
		pr.Post("/api/collections", collectionHandlers.Create)
		pr.Patch("/api/collections/{id}", collectionHandlers.Update)
		pr.Delete("/api/collections/{id}", collectionHandlers.Delete)
		pr.Post("/api/collections/{id}/books", collectionHandlers.AddBook)
		pr.Delete("/api/collections/{id}/books/{bookId}", collectionHandlers.RemoveBook)
	})

	srv := &http.Server{
		Addr:              ":" + cfg.Port,
		Handler:           r,
		ReadHeaderTimeout: 10 * time.Second,
		IdleTimeout:       120 * time.Second,
		// WriteTimeout is intentionally 0 so slow mobile PDF streaming isn't killed mid-range.
	}

	// Graceful shutdown
	stop := make(chan os.Signal, 1)
	signal.Notify(stop, os.Interrupt, syscall.SIGTERM)

	go func() {
		logger.Info("server listening", "port", cfg.Port, "env", cfg.Env)
		if err := srv.ListenAndServe(); err != nil && !errors.Is(err, http.ErrServerClosed) {
			logger.Error("server error", "err", err)
			os.Exit(1)
		}
	}()

	<-stop
	logger.Info("shutting down server")
	shutdownCtx, sCancel := context.WithTimeout(context.Background(), 15*time.Second)
	defer sCancel()
	if err := srv.Shutdown(shutdownCtx); err != nil {
		logger.Error("forced shutdown", "err", err)
	}
}
