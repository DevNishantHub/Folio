package books

import (
	"bytes"
	"context"
	"errors"
	"io"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/booksgravity/bookreader/backend/internal/auth"
	"github.com/booksgravity/bookreader/backend/internal/config"
	"github.com/booksgravity/bookreader/backend/internal/crypto"
	"github.com/booksgravity/bookreader/backend/internal/database"
	"github.com/booksgravity/bookreader/backend/internal/drive"
)

func TestUpload(t *testing.T) {
	pool := database.TestPool(t)
	ctx := context.Background()
	var sent []byte
	var srv *httptest.Server
	srv = httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method == http.MethodPost {
			w.Header().Set("Location", srv.URL+"/session")
			return
		}
		sent, _ = io.ReadAll(r.Body)
		_, _ = w.Write([]byte(`{"id":"new","name":"My Book.pdf","mimeType":"application/pdf"}`))
	}))
	defer srv.Close()

	cipher, _ := crypto.NewTokenCipher(bytes.Repeat([]byte{1}, 32))
	authSvc := auth.NewService(pool, &config.Config{}, cipher)
	token, _ := cipher.Encrypt("tok")
	unique, _ := crypto.RandomToken(12)
	var userID string
	if err := pool.QueryRow(ctx, `INSERT INTO users (email) VALUES ($1) RETURNING id`, unique).Scan(&userID); err != nil {
		t.Fatal(err)
	}
	if _, err := pool.Exec(ctx, `INSERT INTO google_accounts
		(user_id, google_user_id, email, encrypted_access_token, token_expiry, root_folder_id, scopes)
		VALUES ($1, $2, 'e', $3, NOW() + INTERVAL '1 hour', 'lib', 'openid')`, userID, unique, token); err != nil {
		t.Fatal(err)
	}
	svc := NewService(pool, authSvc, drive.NewClient(authSvc).WithBaseURL(srv.URL))
	upload := func() error {
		return svc.Upload(ctx, userID, "My Book.pdf", 8, bytes.NewReader([]byte("%PDF-1.4")))
	}

	if err := upload(); !errors.Is(err, errNoWriteScope) {
		t.Fatalf("want scope error, got %v", err)
	}
	if _, err := pool.Exec(ctx, `UPDATE google_accounts SET scopes = $2 WHERE user_id = $1`, userID, auth.OAuthScope); err != nil {
		t.Fatal(err)
	}
	if err := upload(); err != nil {
		t.Fatal(err)
	}
	var n int
	if err := pool.QueryRow(ctx, `SELECT COUNT(*) FROM books WHERE user_id = $1 AND drive_file_id = 'new'`, userID).Scan(&n); err != nil || n != 1 || string(sent) != "%PDF-1.4" {
		t.Fatalf("books=%d sent=%q err=%v", n, sent, err)
	}
}
