package reader

import (
	"testing"
	"time"
)

func TestStreaks(t *testing.T) {
	day := func(d int) time.Time { return time.Date(2026, 3, d, 0, 0, 0, 0, time.UTC) }
	for _, c := range []struct {
		days             []time.Time
		today            int
		current, longest int
	}{
		{nil, 10, 0, 0},
		{[]time.Time{day(9), day(8), day(5), day(4), day(3)}, 10, 2, 3},
		{[]time.Time{day(5), day(4)}, 10, 0, 2},
	} {
		cur, long := streaks(c.days, day(c.today))
		if cur != c.current || long != c.longest {
			t.Errorf("%v: got %d,%d", c.days, cur, long)
		}
	}
}
