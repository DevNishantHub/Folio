package books

import (
	"context"
	"sync/atomic"
	"testing"
)

func TestSyncJobRunsOncePerUser(t *testing.T) {
	var calls atomic.Int32
	release, done := make(chan struct{}), make(chan struct{})
	jobs := newSyncJobs(func(ctx context.Context, _ string) (*SyncResult, error) {
		calls.Add(1)
		<-release
		return &SyncResult{Added: 1}, ctx.Err()
	})
	ctx, cancel := context.WithCancel(context.Background())
	finish := func(error) { close(done) }
	jobs.start(ctx, "u", finish)
	jobs.start(ctx, "u", finish)
	cancel() // the request ending must not cancel the job
	close(release)
	<-done

	got := jobs.get("u")
	if calls.Load() != 1 || got.Running || got.Result == nil || got.Error != "" {
		t.Fatalf("calls=%d job=%+v", calls.Load(), got)
	}
}
