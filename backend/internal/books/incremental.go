package books

import (
	"context"
	"log/slog"
	"time"

	"github.com/booksgravity/bookreader/backend/internal/drive"
)

// A periodic full walk repairs anything the changes feed did not report.
const fullSyncEvery = 24 * time.Hour

func (s *Service) saveSyncState(ctx context.Context, userID, root, token string, folders map[string]string) {
	var err error
	if token == "" {
		_, err = s.pool.Exec(ctx, `DELETE FROM sync_state WHERE user_id = $1`, userID)
	} else {
		_, err = s.pool.Exec(ctx, `
			INSERT INTO sync_state (user_id, root_folder_id, page_token, folders, full_synced_at)
			VALUES ($1, $2, $3, $4, NOW())
			ON CONFLICT (user_id) DO UPDATE SET root_folder_id = $2, page_token = $3,
				folders = $4, full_synced_at = NOW()`, userID, root, token, folders)
	}
	if err != nil {
		slog.Warn("save sync state", "err", err, "user_id", userID)
	}
}

// syncIncremental applies the changes feed. ok is false when a full sync is
// needed: no usable state, any folder change, or any error.
func (s *Service) syncIncremental(ctx context.Context, userID, root string) (*SyncResult, bool) {
	var token string
	var folders map[string]string
	var fullAt time.Time
	err := s.pool.QueryRow(ctx, `SELECT page_token, folders, full_synced_at FROM sync_state
		WHERE user_id = $1 AND root_folder_id = $2`, userID, root).Scan(&token, &folders, &fullAt)
	if err != nil || time.Since(fullAt) > fullSyncEvery {
		return nil, false
	}
	changes, next, err := s.drive.Changes(ctx, userID, token)
	if err != nil {
		return nil, false
	}
	for _, c := range changes {
		if _, known := folders[c.FileID]; known || (c.File != nil && c.File.MimeType == drive.FolderMimeType) {
			return nil, false
		}
	}

	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return nil, false
	}
	defer func() { _ = tx.Rollback(ctx) }()
	res := &SyncResult{SyncedAt: time.Now().UTC()}

	for _, c := range changes {
		var parent string
		if c.File != nil && !c.Removed && !c.Trashed && c.File.MimeType == drive.PDFMimeType {
			for _, p := range c.File.Parents {
				if _, ok := folders[p]; ok {
					parent = p
				}
			}
		}
		if parent != "" {
			item := drive.DiscoveredPDF{File: *c.File, FolderID: parent, FolderPath: folders[parent]}
			if upsertBook(ctx, tx, userID, item, res) != nil {
				return nil, false
			}
			continue
		}
		// Removed, trashed, moved out of the library, or no longer a PDF.
		tag, err := tx.Exec(ctx, `UPDATE books SET is_deleted = TRUE, deleted_at = NOW(), updated_at = NOW()
			WHERE user_id = $1 AND drive_file_id = $2 AND is_deleted = FALSE`, userID, c.FileID)
		if err != nil {
			return nil, false
		}
		res.Removed += int(tag.RowsAffected())
	}
	if _, err := tx.Exec(ctx, `UPDATE sync_state SET page_token = $2 WHERE user_id = $1`, userID, next); err != nil {
		return nil, false
	}
	if err := tx.QueryRow(ctx, `SELECT COUNT(*) FROM books WHERE user_id = $1 AND is_deleted = FALSE`, userID).Scan(&res.TotalFound); err != nil {
		return nil, false
	}
	if tx.Commit(ctx) != nil {
		return nil, false
	}
	return res, true
}
