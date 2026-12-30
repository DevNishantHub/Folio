package books

import "testing"

func TestTitleFromFilename(t *testing.T) {
	cases := []struct {
		in   string
		want string
	}{
		{"The_Pragmatic_Programmer.pdf", "The Pragmatic Programmer"},
		{"folder/Clean_Code.PDF", "Clean Code"},
		{"  Spaced___Book.pdf  ", "Spaced Book"},
		{"", "Untitled Book"},
	}

	for _, tc := range cases {
		if got := TitleFromFilename(tc.in); got != tc.want {
			t.Errorf("TitleFromFilename(%q) = %q, want %q", tc.in, got, tc.want)
		}
	}
}
