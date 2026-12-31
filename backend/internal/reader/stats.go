package reader

import (
	"net/http"
	"time"
	_ "time/tzdata" // zone names must resolve on minimal images

	"github.com/booksgravity/bookreader/backend/internal/auth"
	"github.com/booksgravity/bookreader/backend/internal/httpx"
)

type finishedBook struct {
	BookID     string    `json:"bookId"`
	Title      string    `json:"title"`
	FinishedAt time.Time `json:"finishedAt"`
}

// streaks takes distinct reading days, newest first, as midnight UTC.
// The current streak stays alive until a whole day is missed.
func streaks(days []time.Time, today time.Time) (current, longest int) {
	run, inFirst := 0, true
	for i, d := range days {
		if i > 0 && days[i-1].Sub(d) == 24*time.Hour {
			run++
		} else {
			if i > 0 {
				inFirst = false
			}
			run = 1
		}
		longest = max(longest, run)
		if inFirst && today.Sub(days[0]) <= 24*time.Hour {
			current = run
		}
	}
	return current, longest
}

// Stats handles GET /api/reading/stats?tz=Area/City.
func (h *Handlers) Stats(w http.ResponseWriter, r *http.Request) {
	sess, _ := auth.FromContext(r.Context())
	tz := r.URL.Query().Get("tz")
	loc, err := time.LoadLocation(tz)
	if err != nil || tz == "" || tz == "Local" {
		tz, loc = "UTC", time.UTC
	}
	fail := func(err error) {
		h.logger.Error("reading stats", "err", err)
		httpx.WriteError(w, http.StatusInternalServerError, "internal_error", "Failed to load stats")
	}

	rows, err := h.pool.Query(r.Context(), `
		SELECT DISTINCT (opened_at AT TIME ZONE $2)::date AS day
		FROM reading_history WHERE user_id = $1 ORDER BY day DESC`, sess.UserID, tz)
	if err != nil {
		fail(err)
		return
	}
	defer rows.Close()
	var days []time.Time
	for rows.Next() {
		var d time.Time
		if err := rows.Scan(&d); err != nil {
			fail(err)
			return
		}
		days = append(days, d)
	}

	done, err := h.pool.Query(r.Context(), `
		SELECT b.id, b.title, p.updated_at FROM reading_progress p JOIN books b ON b.id = p.book_id
		WHERE p.user_id = $1 AND p.percentage >= 100 AND b.is_deleted = FALSE
		ORDER BY p.updated_at DESC LIMIT 20`, sess.UserID)
	if err != nil {
		fail(err)
		return
	}
	defer done.Close()
	finished := []finishedBook{}
	for done.Next() {
		var f finishedBook
		if err := done.Scan(&f.BookID, &f.Title, &f.FinishedAt); err != nil {
			fail(err)
			return
		}
		finished = append(finished, f)
	}

	y, m, d := time.Now().In(loc).Date()
	current, longest := streaks(days, time.Date(y, m, d, 0, 0, 0, 0, time.UTC))
	httpx.WriteJSON(w, http.StatusOK, map[string]any{
		"currentStreak": current, "longestStreak": longest, "daysRead": len(days), "finished": finished,
	})
}
