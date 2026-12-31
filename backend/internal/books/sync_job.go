package books

import (
	"context"
	"errors"
	"net/http"
	"sync"
	"time"

	"github.com/booksgravity/bookreader/backend/internal/auth"
	"github.com/booksgravity/bookreader/backend/internal/httpx"
)

const syncTimeout = 15 * time.Minute

// syncJob is the state of a user's latest sync.
type syncJob struct {
	Running bool        `json:"running"`
	Result  *SyncResult `json:"result,omitempty"`
	Error   string      `json:"error,omitempty"`
	Message string      `json:"message,omitempty"`
	Status  int         `json:"status,omitempty"`
}

// syncJobs runs at most one sync per user. State is in memory, so it assumes a
// single server instance; a restart drops running jobs and their transaction.
type syncJobs struct {
	mu   sync.Mutex
	jobs map[string]syncJob
	run  func(context.Context, string) (*SyncResult, error)
}

func newSyncJobs(run func(context.Context, string) (*SyncResult, error)) *syncJobs {
	return &syncJobs{jobs: map[string]syncJob{}, run: run}
}

func (s *syncJobs) get(userID string) syncJob {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.jobs[userID]
}

// start launches a sync unless one is already running. done receives its error.
func (s *syncJobs) start(ctx context.Context, userID string, done func(error)) syncJob {
	s.mu.Lock()
	defer s.mu.Unlock()
	if job := s.jobs[userID]; job.Running {
		return job
	}
	job := syncJob{Running: true}
	s.jobs[userID] = job

	go func() {
		// The job must outlive the request that started it.
		ctx, cancel := context.WithTimeout(context.WithoutCancel(ctx), syncTimeout)
		defer cancel()

		var res *SyncResult
		err := errors.New("sync panicked")
		defer func() {
			_ = recover() // a panic here would otherwise stop the server
			s.mu.Lock()
			s.jobs[userID] = finishedJob(res, err)
			s.mu.Unlock()
			done(err)
		}()
		res, err = s.run(ctx, userID)
	}()
	return job
}

func finishedJob(res *SyncResult, err error) syncJob {
	fail := func(status int, code, message string) syncJob {
		return syncJob{Status: status, Error: code, Message: message}
	}
	switch {
	case err == nil:
		return syncJob{Result: res}
	case errors.Is(err, auth.ErrNoGoogleAccount):
		return fail(http.StatusBadRequest, "drive_not_connected", "Connect your Google account first")
	case errors.Is(err, ErrFolderNotSelected):
		return fail(http.StatusBadRequest, "folder_not_selected", "Select a Google Drive library folder first")
	case errors.Is(err, auth.ErrReauthRequired):
		return fail(http.StatusUnauthorized, "drive_reauth_required", "Google session expired. Please reconnect your account.")
	default:
		return fail(http.StatusBadGateway, "sync_failed", "Failed to synchronize books from Google Drive")
	}
}

// Sync handles POST /api/books/sync by starting a background sync.
func (h *Handlers) Sync(w http.ResponseWriter, r *http.Request) {
	sess, _ := auth.FromContext(r.Context())
	job := h.jobs.start(r.Context(), sess.UserID, func(err error) {
		if err != nil {
			h.logger.Error("sync books", "err", err, "user_id", sess.UserID)
		}
	})
	httpx.WriteJSON(w, http.StatusAccepted, job)
}

// SyncStatus handles GET /api/books/sync.
func (h *Handlers) SyncStatus(w http.ResponseWriter, r *http.Request) {
	sess, _ := auth.FromContext(r.Context())
	httpx.WriteJSON(w, http.StatusOK, h.jobs.get(sess.UserID))
}
