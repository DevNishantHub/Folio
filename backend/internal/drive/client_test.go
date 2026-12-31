package drive

import (
	"context"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync/atomic"
	"testing"
)

type mockTokenProvider struct {
	token   string
	refresh int32
}

func (m *mockTokenProvider) ValidAccessToken(_ context.Context, _ string, forceRefresh bool) (string, error) {
	if forceRefresh {
		atomic.AddInt32(&m.refresh, 1)
		m.token = "refreshed-token"
	}
	return m.token, nil
}

func TestOpenMediaForwardsRangeAndStreamsPartialContent(t *testing.T) {
	pdfBytes := []byte("%PDF-1.7\n0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ\n%%EOF")

	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("Authorization") != "Bearer valid-token" {
			w.WriteHeader(http.StatusUnauthorized)
			return
		}
		if rng := r.Header.Get("Range"); rng != "bytes=9-18" {
			t.Errorf("expected Range bytes=9-18, got %q", rng)
			w.WriteHeader(http.StatusBadRequest)
			return
		}
		w.Header().Set("Content-Type", "application/pdf")
		w.Header().Set("Accept-Ranges", "bytes")
		w.Header().Set("Content-Range", "bytes 9-18/49")
		w.WriteHeader(http.StatusPartialContent)
		_, _ = w.Write(pdfBytes[9:19])
	}))
	defer srv.Close()

	client := NewClient(&mockTokenProvider{token: "valid-token"}).WithBaseURL(srv.URL)
	headers := http.Header{}
	headers.Set("Range", "bytes=9-18")

	resp, err := client.OpenMedia(context.Background(), "user-1", "file-abc", http.MethodGet, headers)
	if err != nil {
		t.Fatalf("OpenMedia: %v", err)
	}
	defer resp.Body.Close()

	if resp.StatusCode != http.StatusPartialContent {
		t.Fatalf("expected 206, got %d", resp.StatusCode)
	}
	if resp.Header.Get("Content-Range") != "bytes 9-18/49" {
		t.Fatalf("unexpected Content-Range: %q", resp.Header.Get("Content-Range"))
	}
	body, _ := io.ReadAll(resp.Body)
	if string(body) != "0123456789" {
		t.Fatalf("got %q, want %q", string(body), "0123456789")
	}
}

func TestDoWithRetryRefreshesOn401AndRetriesTransient503(t *testing.T) {
	var hits int32
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		n := atomic.AddInt32(&hits, 1)
		switch n {
		case 1:
			w.WriteHeader(http.StatusUnauthorized)
		case 2:
			if r.Header.Get("Authorization") != "Bearer refreshed-token" {
				t.Errorf("expected refreshed token on retry, got %q", r.Header.Get("Authorization"))
			}
			w.WriteHeader(http.StatusServiceUnavailable)
		default:
			w.Header().Set("Content-Type", "application/json")
			_ = json.NewEncoder(w).Encode(map[string]any{
				"files": []map[string]string{
					{"id": "f1", "name": "Books", "mimeType": FolderMimeType},
				},
			})
		}
	}))
	defer srv.Close()

	tp := &mockTokenProvider{token: "stale-token"}
	client := NewClient(tp).WithBaseURL(srv.URL)

	folders, err := client.ListFolders(context.Background(), "user-1", "root")
	if err != nil {
		t.Fatalf("ListFolders: %v", err)
	}
	if len(folders) != 1 || folders[0].ID != "f1" {
		t.Fatalf("unexpected folders: %+v", folders)
	}
	if atomic.LoadInt32(&tp.refresh) != 1 {
		t.Fatalf("expected 1 forced refresh, got %d", tp.refresh)
	}
}

func TestWalkPDFsRecursesNestedFolders(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		q := r.URL.Query().Get("q")
		w.Header().Set("Content-Type", "application/json")
		if strings.Contains(q, "'root-folder'") {
			_ = json.NewEncoder(w).Encode(map[string]any{
				"files": []map[string]string{
					{"id": "pdf-1", "name": "Dune.pdf", "mimeType": PDFMimeType, "size": "1024"},
					{"id": "sub-1", "name": "SciFi", "mimeType": FolderMimeType},
				},
			})
			return
		}
		if strings.Contains(q, "'sub-1'") {
			_ = json.NewEncoder(w).Encode(map[string]any{
				"files": []map[string]string{
					{"id": "pdf-2", "name": "Foundation.pdf", "mimeType": PDFMimeType, "size": "2048"},
				},
			})
			return
		}
		_ = json.NewEncoder(w).Encode(map[string]any{"files": []any{}})
	}))
	defer srv.Close()

	client := NewClient(&mockTokenProvider{token: "ok"}).WithBaseURL(srv.URL)
	found, _, err := client.WalkPDFs(context.Background(), "u1", "root-folder")
	if err != nil {
		t.Fatalf("WalkPDFs: %v", err)
	}
	if len(found) != 2 {
		t.Fatalf("expected 2 PDFs, got %d", len(found))
	}
	if found[0].FolderPath != "/" || found[1].FolderPath != "/SciFi" {
		t.Fatalf("unexpected folder paths: %q, %q", found[0].FolderPath, found[1].FolderPath)
	}
}
