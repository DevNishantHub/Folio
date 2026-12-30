package httpx

import "testing"

func TestIsValidUUID(t *testing.T) {
	if !IsValidUUID("550e8400-e29b-41d4-a716-446655440000") {
		t.Fatal("expected valid UUID")
	}
	for _, bad := range []string{"", "not-a-uuid", "12345", "550e8400-e29b-41d4-a716-44665544000z"} {
		if IsValidUUID(bad) {
			t.Errorf("expected invalid UUID for %q", bad)
		}
	}
}

func TestSafeReturnPath(t *testing.T) {
	cases := []struct {
		in   string
		want string
	}{
		{"", "/"},
		{"/settings", "/settings"},
		{"//evil.com", "/"},
		{"https://evil.com", "/"},
		{"/read/123", "/read/123"},
	}
	for _, tc := range cases {
		if got := SafeReturnPath(tc.in); got != tc.want {
			t.Errorf("SafeReturnPath(%q) = %q, want %q", tc.in, got, tc.want)
		}
	}
}
