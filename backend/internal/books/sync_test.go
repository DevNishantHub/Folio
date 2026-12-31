package books

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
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

func TestSyncKeepsUnscannedBooksAndPDFTitles(t *testing.T) {
	pool := database.TestPool(t)
	ctx := context.Background()
	extraFolders, fileName := 0, "my_file.pdf"
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var files []map[string]string
		if strings.Contains(r.URL.Query().Get("q"), "'lib'") {
			for i := 0; i < extraFolders; i++ {
				files = append(files, map[string]string{"id": fmt.Sprint("d", i), "name": "d", "mimeType": drive.FolderMimeType})
			}
			if fileName != "" {
				files = append(files, map[string]string{"id": "p1", "name": fileName, "mimeType": drive.PDFMimeType})
			}
		}
		_ = json.NewEncoder(w).Encode(map[string]any{"files": files})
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
	first := func() Book {
		res, err := svc.List(ctx, userID, ListParams{})
		if err != nil || len(res.Books) != 1 {
			t.Fatalf("list: %v %+v", err, res)
		}
		return res.Books[0]
	}

	sync()
	pdfTitle, auto := "The Real Title", false
	if _, err := svc.Update(ctx, userID, first().ID, UpdateInput{Title: &pdfTitle, MarkEdited: &auto}); err != nil {
		t.Fatal(err)
	}
	fileName = "renamed.pdf"
	sync()
	if got := first().Title; got != pdfTitle {
		t.Fatalf("PDF title lost: %q", got)
	}

	// Over the folder limit with the book unseen: nothing may be removed.
	extraFolders, fileName = 1100, ""
	if res := sync(); !res.Truncated || res.Removed != 0 {
		t.Fatalf("truncated sync: %+v", res)
	}
	first()

	// 250 subfolders is within limits (the old code stopped at 200).
	extraFolders = 250
	if res := sync(); res.Truncated || res.Removed != 1 {
		t.Fatalf("complete sync: %+v", res)
	}
}
