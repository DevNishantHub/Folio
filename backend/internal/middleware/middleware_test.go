package middleware

import (
	"net/http"
	"net/http/httptest"
	"testing"
)

func TestCORSPreflightAllowedAndBlocked(t *testing.T) {
	handler := CORS([]string{"https://folio.onrender.com"})(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(http.StatusOK)
	}))

	reqAllowed := httptest.NewRequest(http.MethodOptions, "/api/books/1/content", nil)
	reqAllowed.Header.Set("Origin", "https://folio.onrender.com")
	recAllowed := httptest.NewRecorder()
	handler.ServeHTTP(recAllowed, reqAllowed)
	if recAllowed.Code != http.StatusNoContent {
		t.Fatalf("expected 204, got %d", recAllowed.Code)
	}
	if recAllowed.Header().Get("Access-Control-Allow-Credentials") != "true" {
		t.Fatal("expected credentials header")
	}

	reqBlocked := httptest.NewRequest(http.MethodOptions, "/api/books/1/content", nil)
	reqBlocked.Header.Set("Origin", "https://evil.example")
	recBlocked := httptest.NewRecorder()
	handler.ServeHTTP(recBlocked, reqBlocked)
	if recBlocked.Code != http.StatusForbidden {
		t.Fatalf("expected 403 for untrusted origin, got %d", recBlocked.Code)
	}
}

func TestRateLimiterSkipsPDFContentPath(t *testing.T) {
	rl := NewRateLimiter(0.01, 1)
	h := rl.Middleware(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(http.StatusPartialContent)
	}))

	for i := 0; i < 5; i++ {
		req := httptest.NewRequest(http.MethodGet, "/api/books/abc/content", nil)
		rec := httptest.NewRecorder()
		h.ServeHTTP(rec, req)
		if rec.Code != http.StatusPartialContent {
			t.Fatalf("range request %d was throttled: got %d", i, rec.Code)
		}
	}
}
