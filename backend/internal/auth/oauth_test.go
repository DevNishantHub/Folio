package auth

import (
	"bytes"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strings"
	"testing"
	"time"

	"github.com/booksgravity/bookreader/backend/internal/config"
	"github.com/booksgravity/bookreader/backend/internal/crypto"
	"github.com/booksgravity/bookreader/backend/internal/database"
)

type fakeGoogle struct{ id string }

func (f fakeGoogle) RoundTrip(r *http.Request) (*http.Response, error) {
	body := `{"access_token":"a","refresh_token":"r","expires_in":3600}`
	if strings.Contains(r.URL.Path, "userinfo") {
		body = `{"sub":"` + f.id + `","email":"` + f.id + `@example.com"}`
	}
	return &http.Response{StatusCode: 200, Body: io.NopCloser(strings.NewReader(body)), Header: http.Header{}}, nil
}

func TestOAuthIsBoundToBrowserAndVerifier(t *testing.T) {
	pool := database.TestPool(t)
	cipher, _ := crypto.NewTokenCipher(bytes.Repeat([]byte{1}, 32))
	svc := NewService(pool, &config.Config{GoogleClientID: "id", GoogleClientSecret: "s", SessionTTL: time.Hour}, cipher)
	id, _ := crypto.RandomToken(12)
	svc.oauthHTTP = &http.Client{Transport: fakeGoogle{id}}
	h := NewHandlers(svc, slog.Default())
	verifier := "my-verifier"

	start := httptest.NewRecorder()
	h.StartGoogleOAuth(start, httptest.NewRequest("GET", "/api/auth/google?challenge="+crypto.HashToken(verifier), nil))
	loc, err := url.Parse(start.Header().Get("Location"))
	if err != nil || start.Code != 302 {
		t.Fatalf("start: %d %v", start.Code, err)
	}
	target := "/cb?code=x&state=" + url.QueryEscape(loc.Query().Get("state"))

	callback := func(cookie *http.Cookie) string {
		r := httptest.NewRequest("GET", target, nil)
		if cookie != nil {
			r.AddCookie(cookie)
		}
		w := httptest.NewRecorder()
		h.GoogleCallback(w, r)
		return w.Header().Get("Location")
	}
	// A different browser (no cookie, or the wrong one) cannot finish the flow.
	for _, c := range []*http.Cookie{nil, {Name: oauthCookieName, Value: "other"}} {
		if got := callback(c); !strings.Contains(got, "invalid_state") {
			t.Fatalf("foreign browser accepted: %s", got)
		}
	}
	done, _ := url.Parse(callback(start.Result().Cookies()[0]))
	code := done.Query().Get("code")
	if code == "" {
		t.Fatalf("no exchange code: %s", done)
	}

	exchange := func(v string) int {
		w := httptest.NewRecorder()
		h.ExchangeCode(w, httptest.NewRequest("POST", "/x", strings.NewReader(`{"code":"`+code+`","verifier":"`+v+`"}`)))
		return w.Code
	}
	if got := exchange("wrong"); got != 401 {
		t.Fatalf("wrong verifier: %d", got)
	}
	if got := exchange(verifier); got != 200 {
		t.Fatalf("right verifier: %d", got)
	}
	if got := exchange(verifier); got != 401 {
		t.Fatalf("code reused: %d", got)
	}
}
