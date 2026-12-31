package books

import (
	"bytes"
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/booksgravity/bookreader/backend/internal/auth"
	"github.com/booksgravity/bookreader/backend/internal/config"
	"github.com/booksgravity/bookreader/backend/internal/crypto"
	"github.com/booksgravity/bookreader/backend/internal/database"
	"github.com/booksgravity/bookreader/backend/internal/drive"
)

func TestIncrementalSyncAndCoverReset(t *testing.T) {
	pool := database.TestPool(t)
	ctx := context.Background()
	change := map[string]any{}
	walks := 0
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var out any
		switch {
		case strings.HasSuffix(r.URL.Path, "/startPageToken"):
			out = map[string]any{"startPageToken": "1"}
		case strings.HasSuffix(r.URL.Path, "/changes"):
			out = map[string]any{"newStartPageToken": "2", "changes": []any{change}}
		default:
			walks++
			out = map[string]any{"files": []any{map[string]any{"id": "p1", "name": "a.pdf", "mimeType": drive.PDFMimeType, "md5Checksum": "one"}}}
		}
		_ = json.NewEncoder(w).Encode(out)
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
		(user_id, google_user_id, email, encrypted_access_token, token_expiry, root_folder_id)
		VALUES ($1, $2, 'e', $3, NOW() + INTERVAL '1 hour', 'lib')`, userID, unique, token); err != nil {
		t.Fatal(err)
	}
	svc := NewService(pool, authSvc, drive.NewClient(authSvc).WithBaseURL(srv.URL))
	sync := func() *SyncResult {
		res, err := svc.Sync(ctx, userID)
		if err != nil {
			t.Fatal(err)
		}
		return res
	}

	sync()
	if _, err := pool.Exec(ctx, `UPDATE books SET cover_data = 'x', cover_etag = 'e' WHERE user_id = $1`, userID); err != nil {
		t.Fatal(err)
	}

	change = map[string]any{"fileId": "p1", "file": map[string]any{"id": "p1", "name": "a.pdf",
		"mimeType": drive.PDFMimeType, "md5Checksum": "two", "parents": []string{"lib"}}}
	if res := sync(); res.Updated != 1 || walks != 1 {
		t.Fatalf("expected incremental update: %+v walks=%d", res, walks)
	}
	var etag string
	if err := pool.QueryRow(ctx, `SELECT cover_etag FROM books WHERE user_id = $1`, userID).Scan(&etag); err != nil || etag != "" {
		t.Fatalf("stale cover kept: %q %v", etag, err)
	}

	change = map[string]any{"fileId": "p1", "removed": true}
	if res := sync(); res.Removed != 1 || res.TotalFound != 0 {
		t.Fatalf("removal: %+v", res)
	}
}
