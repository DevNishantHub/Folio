package middleware

import (
	"net/http/httptest"
	"testing"
)

func TestClientIPIgnoresForgedForwardedFor(t *testing.T) {
	r := httptest.NewRequest("GET", "/", nil)
	r.RemoteAddr = "10.0.0.1:5000"
	r.Header.Set("X-Forwarded-For", "6.6.6.6, 203.0.113.9")
	for hops, want := range map[int]string{0: "10.0.0.1", 1: "203.0.113.9", 5: "10.0.0.1"} {
		if got := clientIP(r, hops); got != want {
			t.Errorf("hops=%d: got %q, want %q", hops, got, want)
		}
	}
}
