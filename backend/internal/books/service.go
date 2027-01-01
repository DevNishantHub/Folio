package books

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"path"
	"strings"
	"time"

	"github.com/booksgravity/bookreader/backend/internal/auth"
	"github.com/booksgravity/bookreader/backend/internal/drive"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

var (
	ErrNotFound          = errors.New("book not found")
	ErrFolderNotSelected = errors.New("library folder not selected")
)

// Book represents a book metadata record returned to the frontend.
// Google Drive file IDs and thumbnail links are NEVER serialized to clients.
type Book struct {
	ID               string     `json:"id"`
	FolderPath       string     `json:"folderPath"`
	OriginalFilename string     `json:"originalFilename"`
	Title            string     `json:"title"`
	Author           string     `json:"author"`
	Subject          string     `json:"subject"`
	Description      string     `json:"description"`
	PageCount        int        `json:"pageCount"`
	FileSize         int64      `json:"fileSize"`
	HasCover         bool       `json:"hasCover"`
	CoverVersion     string     `json:"coverVersion,omitempty"`
	CurrentPage      int        `json:"currentPage"`
	Percentage       float32    `json:"percentage"`
	LastOpenedAt     *time.Time `json:"lastOpenedAt,omitempty"`
	DriveModifiedAt  *time.Time `json:"driveModifiedAt,omitempty"`
	AddedAt          time.Time  `json:"addedAt"`
	UpdatedAt        time.Time  `json:"updatedAt"`
	CollectionIDs    []string   `json:"collectionIds,omitempty"`
}

// ListParams defines query filters and sorting for GET /api/books.
type ListParams struct {
	Search       string
	Sort         string // title | author | recent | added
	CollectionID string
	FolderPath   string
	Limit        int
	Offset       int
}

// ListResult wraps paginated books alongside total count.
type ListResult struct {
	Books  []Book `json:"books"`
	Total  int    `json:"total"`
	Limit  int    `json:"limit"`
	Offset int    `json:"offset"`
}

// SyncResult summarizes a Google Drive synchronization run.
type SyncResult struct {
	Added      int       `json:"added"`
	Updated    int       `json:"updated"`
	Removed    int       `json:"removed"`
	TotalFound int       `json:"totalFound"`
	SyncedAt   time.Time `json:"syncedAt"`
	// Truncated means the scan hit a limit, so no books were removed.
	Truncated bool `json:"truncated"`
}

// UpdateInput represents editable book metadata fields.
type UpdateInput struct {
	Title       *string `json:"title"`
	Author      *string `json:"author"`
	Subject     *string `json:"subject"`
	Description *string `json:"description"`
	PageCount   *int    `json:"pageCount"`
	// MarkEdited is true for manual user edits; false for automatic PDF.js metadata extraction.
	MarkEdited *bool `json:"markEdited"`
}

// StreamTarget contains internal Drive fields required to stream PDF bytes or covers.
type StreamTarget struct {
	ID            string
	Title         string
	DriveFileID   string
	ThumbnailLink string
	CoverData     []byte
	CoverMimeType string
	CoverETag     string
}

// Service implements book persistence and Drive synchronization logic.
type Service struct {
	pool  *pgxpool.Pool
	auth  *auth.Service
	drive *drive.Client
}

// NewService constructs a books Service.
func NewService(pool *pgxpool.Pool, authSvc *auth.Service, driveClient *drive.Client) *Service {
	return &Service{pool: pool, auth: authSvc, drive: driveClient}
}

// List queries active books for userID with optional search, filter, sort, and pagination.
func (s *Service) List(ctx context.Context, userID string, p ListParams) (*ListResult, error) {
	if p.Limit <= 0 || p.Limit > 200 {
		p.Limit = 60
	}
	if p.Offset < 0 {
		p.Offset = 0
	}

	args := []any{userID}
	where := []string{"b.user_id = $1", "b.is_deleted = FALSE"}

	if q := strings.TrimSpace(p.Search); q != "" {
		args = append(args, "%"+q+"%")
		idx := len(args)
		where = append(where, fmt.Sprintf("(b.title ILIKE $%d OR b.author ILIKE $%d OR b.subject ILIKE $%d OR b.original_filename ILIKE $%d)", idx, idx, idx, idx))
	}
	if fp := strings.TrimSpace(p.FolderPath); fp != "" {
		args = append(args, fp)
		where = append(where, fmt.Sprintf("b.folder_path = $%d", len(args)))
	}
	if cid := strings.TrimSpace(p.CollectionID); cid != "" {
		args = append(args, cid)
		where = append(where, fmt.Sprintf("EXISTS (SELECT 1 FROM collection_books cb JOIN collections c ON c.id = cb.collection_id WHERE cb.book_id = b.id AND cb.collection_id = $%d AND c.user_id = $1)", len(args)))
	}

	whereClause := strings.Join(where, " AND ")

	var total int
	if err := s.pool.QueryRow(ctx, "SELECT COUNT(*) FROM books b WHERE "+whereClause, args...).Scan(&total); err != nil {
		return nil, fmt.Errorf("count books: %w", err)
	}

	orderBy := "b.added_at DESC, b.id"
	switch strings.ToLower(p.Sort) {
	case "title":
		orderBy = "lower(b.title) ASC, b.added_at DESC, b.id"
	case "author":
		orderBy = "NULLIF(lower(b.author), '') ASC NULLS LAST, lower(b.title) ASC, b.id"
	case "recent":
		orderBy = "rp.last_opened_at DESC NULLS LAST, b.added_at DESC, b.id"
	case "added":
		orderBy = "b.added_at DESC, b.id"
	}

	args = append(args, p.Limit, p.Offset)
	query := fmt.Sprintf(`
		SELECT
			b.id, b.folder_path, b.original_filename, b.title, b.author, b.subject, b.description,
			b.page_count, b.file_size,
			(b.cover_data IS NOT NULL OR b.drive_thumbnail_link <> '') AS has_cover,
			b.cover_etag,
			COALESCE(rp.current_page, 1),
			COALESCE(rp.percentage, 0),
			rp.last_opened_at,
			b.drive_modified_at,
			b.added_at,
			b.updated_at
		FROM books b
		LEFT JOIN reading_progress rp ON rp.book_id = b.id AND rp.user_id = b.user_id
		WHERE %s
		ORDER BY %s
		LIMIT $%d OFFSET $%d
	`, whereClause, orderBy, len(args)-1, len(args))

	rows, err := s.pool.Query(ctx, query, args...)
	if err != nil {
		return nil, fmt.Errorf("list books: %w", err)
	}
	defer rows.Close()

	books := make([]Book, 0, p.Limit)
	for rows.Next() {
		var b Book
		if err := rows.Scan(
			&b.ID, &b.FolderPath, &b.OriginalFilename, &b.Title, &b.Author, &b.Subject, &b.Description,
			&b.PageCount, &b.FileSize, &b.HasCover, &b.CoverVersion,
			&b.CurrentPage, &b.Percentage, &b.LastOpenedAt, &b.DriveModifiedAt, &b.AddedAt, &b.UpdatedAt,
		); err != nil {
			return nil, fmt.Errorf("scan book: %w", err)
		}
		books = append(books, b)
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}

	return &ListResult{
		Books:  books,
		Total:  total,
		Limit:  p.Limit,
		Offset: p.Offset,
	}, nil
}

// ListFolders returns distinct folder paths among the user's active books.
func (s *Service) ListFolders(ctx context.Context, userID string) ([]string, error) {
	rows, err := s.pool.Query(ctx, `
		SELECT DISTINCT folder_path
		FROM books
		WHERE user_id = $1 AND is_deleted = FALSE
		ORDER BY folder_path ASC
	`, userID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	folders := []string{}
	for rows.Next() {
		var f string
		if err := rows.Scan(&f); err != nil {
			return nil, err
		}
		folders = append(folders, f)
	}
	return folders, rows.Err()
}

// Recent returns the most recently opened active books.
func (s *Service) Recent(ctx context.Context, userID string, limit int) ([]Book, error) {
	if limit <= 0 || limit > 30 {
		limit = 10
	}
	rows, err := s.pool.Query(ctx, `
		SELECT
			b.id, b.folder_path, b.original_filename, b.title, b.author, b.subject, b.description,
			b.page_count, b.file_size,
			(b.cover_data IS NOT NULL OR b.drive_thumbnail_link <> '') AS has_cover,
			b.cover_etag,
			rp.current_page, rp.percentage, rp.last_opened_at,
			b.drive_modified_at, b.added_at, b.updated_at
		FROM reading_progress rp
		JOIN books b ON b.id = rp.book_id AND b.user_id = rp.user_id
		WHERE rp.user_id = $1 AND b.is_deleted = FALSE
		ORDER BY rp.last_opened_at DESC
		LIMIT $2
	`, userID, limit)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	out := []Book{}
	for rows.Next() {
		var b Book
		if err := rows.Scan(
			&b.ID, &b.FolderPath, &b.OriginalFilename, &b.Title, &b.Author, &b.Subject, &b.Description,
			&b.PageCount, &b.FileSize, &b.HasCover, &b.CoverVersion,
			&b.CurrentPage, &b.Percentage, &b.LastOpenedAt, &b.DriveModifiedAt, &b.AddedAt, &b.UpdatedAt,
		); err != nil {
			return nil, err
		}
		out = append(out, b)
	}
	return out, rows.Err()
}

// Get fetches a single active book along with reading progress and collection IDs.
func (s *Service) Get(ctx context.Context, userID, bookID string) (*Book, error) {
	var b Book
	err := s.pool.QueryRow(ctx, `
		SELECT
			b.id, b.folder_path, b.original_filename, b.title, b.author, b.subject, b.description,
			b.page_count, b.file_size,
			(b.cover_data IS NOT NULL OR b.drive_thumbnail_link <> '') AS has_cover,
			b.cover_etag,
			COALESCE(rp.current_page, 1),
			COALESCE(rp.percentage, 0),
			rp.last_opened_at,
			b.drive_modified_at,
			b.added_at,
			b.updated_at
		FROM books b
		LEFT JOIN reading_progress rp ON rp.book_id = b.id AND rp.user_id = b.user_id
		WHERE b.id = $1 AND b.user_id = $2 AND b.is_deleted = FALSE
	`, bookID, userID).Scan(
		&b.ID, &b.FolderPath, &b.OriginalFilename, &b.Title, &b.Author, &b.Subject, &b.Description,
		&b.PageCount, &b.FileSize, &b.HasCover, &b.CoverVersion,
		&b.CurrentPage, &b.Percentage, &b.LastOpenedAt, &b.DriveModifiedAt, &b.AddedAt, &b.UpdatedAt,
	)
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return nil, ErrNotFound
		}
		return nil, err
	}

	rows, err := s.pool.Query(ctx, `
		SELECT cb.collection_id
		FROM collection_books cb
		JOIN collections c ON c.id = cb.collection_id
		WHERE cb.book_id = $1 AND c.user_id = $2
	`, bookID, userID)
	if err == nil {
		defer rows.Close()
		for rows.Next() {
			var cid string
			if scanErr := rows.Scan(&cid); scanErr == nil {
				b.CollectionIDs = append(b.CollectionIDs, cid)
			}
		}
	}
	if b.CollectionIDs == nil {
		b.CollectionIDs = []string{}
	}
	return &b, nil
}

// GetStreamTarget returns internal Drive metadata for streaming PDF bytes or covers.
func (s *Service) GetStreamTarget(ctx context.Context, userID, bookID string, includeCover bool) (*StreamTarget, error) {
	var t StreamTarget
	var query string
	if includeCover {
		query = `
			SELECT id, title, drive_file_id, drive_thumbnail_link, cover_data, cover_mime_type, cover_etag
			FROM books
			WHERE id = $1 AND user_id = $2 AND is_deleted = FALSE
		`
		err := s.pool.QueryRow(ctx, query, bookID, userID).Scan(
			&t.ID, &t.Title, &t.DriveFileID, &t.ThumbnailLink, &t.CoverData, &t.CoverMimeType, &t.CoverETag,
		)
		if err != nil {
			if errors.Is(err, pgx.ErrNoRows) {
				return nil, ErrNotFound
			}
			return nil, err
		}
		return &t, nil
	}

	query = `
		SELECT id, title, drive_file_id
		FROM books
		WHERE id = $1 AND user_id = $2 AND is_deleted = FALSE
	`
	err := s.pool.QueryRow(ctx, query, bookID, userID).Scan(&t.ID, &t.Title, &t.DriveFileID)
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return nil, ErrNotFound
		}
		return nil, err
	}
	return &t, nil
}

// Update updates user-editable or PDF-extracted metadata fields.
func (s *Service) Update(ctx context.Context, userID, bookID string, in UpdateInput) (*Book, error) {
	markEdited := true
	if in.MarkEdited != nil {
		markEdited = *in.MarkEdited
	}

	var existingTitle, existingAuthor, existingSubject, existingDesc, filename string
	var existingPages int
	var alreadyEdited bool
	err := s.pool.QueryRow(ctx, `
		SELECT title, author, subject, description, page_count, metadata_edited, original_filename
		FROM books
		WHERE id = $1 AND user_id = $2 AND is_deleted = FALSE
	`, bookID, userID).Scan(&existingTitle, &existingAuthor, &existingSubject, &existingDesc, &existingPages, &alreadyEdited, &filename)
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return nil, ErrNotFound
		}
		return nil, err
	}

	title := existingTitle
	author := existingAuthor
	subject := existingSubject
	desc := existingDesc
	pages := existingPages
	edited := alreadyEdited

	if markEdited {
		if in.Title != nil {
			if t := strings.TrimSpace(*in.Title); t != "" {
				title = t
			}
		}
		if in.Author != nil {
			author = strings.TrimSpace(*in.Author)
		}
		if in.Subject != nil {
			subject = strings.TrimSpace(*in.Subject)
		}
		if in.Description != nil {
			desc = strings.TrimSpace(*in.Description)
		}
		if in.PageCount != nil && *in.PageCount >= 0 {
			pages = *in.PageCount
		}
		edited = true
	} else {
		// Automatic PDF.js metadata enrichment never overwrites manual user edits.
		if !alreadyEdited {
			if in.Title != nil && usablePDFTitle(*in.Title) &&
				(existingTitle == "" || existingTitle == TitleFromFilename(filename)) {
				title = strings.TrimSpace(*in.Title)
			}
			if in.Author != nil && strings.TrimSpace(*in.Author) != "" && existingAuthor == "" {
				author = strings.TrimSpace(*in.Author)
			}
			if in.Subject != nil && strings.TrimSpace(*in.Subject) != "" && existingSubject == "" {
				subject = strings.TrimSpace(*in.Subject)
			}
		}
		if in.PageCount != nil && *in.PageCount > 0 && (existingPages == 0 || !alreadyEdited) {
			pages = *in.PageCount
		}
	}

	_, err = s.pool.Exec(ctx, `
		UPDATE books
		SET title = $1, author = $2, subject = $3, description = $4, page_count = $5,
		    metadata_edited = $6, updated_at = NOW()
		WHERE id = $7 AND user_id = $8
	`, title, author, subject, desc, pages, edited, bookID, userID)
	if err != nil {
		return nil, err
	}

	return s.Get(ctx, userID, bookID)
}

// SaveThumbnailLink replaces an expired Drive thumbnail link.
func (s *Service) SaveThumbnailLink(ctx context.Context, userID, bookID, link string) error {
	_, err := s.pool.Exec(ctx, `UPDATE books SET drive_thumbnail_link = $1 WHERE id = $2 AND user_id = $3`, link, bookID, userID)
	return err
}

// SaveCover stores a compact generated cover thumbnail image in PostgreSQL.
func (s *Service) SaveCover(ctx context.Context, userID, bookID, mimeType string, data []byte) (string, error) {
	sum := sha256.Sum256(data)
	etag := hex.EncodeToString(sum[:12])

	tag, err := s.pool.Exec(ctx, `
		UPDATE books
		SET cover_data = $1, cover_mime_type = $2, cover_etag = $3, cover_updated_at = NOW(), updated_at = NOW()
		WHERE id = $4 AND user_id = $5 AND is_deleted = FALSE
	`, data, mimeType, etag, bookID, userID)
	if err != nil {
		return "", err
	}
	if tag.RowsAffected() == 0 {
		return "", ErrNotFound
	}
	return etag, nil
}

// Sync scans the user's selected Google Drive folder and reconciles PostgreSQL book records.
func (s *Service) Sync(ctx context.Context, userID string) (*SyncResult, error) {
	ga, err := s.auth.GetGoogleAccount(ctx, userID)
	if err != nil {
		return nil, err
	}
	if ga.RootFolderID == "" {
		return nil, ErrFolderNotSelected
	}

	if res, ok := s.syncIncremental(ctx, userID, ga.RootFolderID); ok {
		_ = s.auth.MarkSynced(ctx, userID)
		return res, nil
	}
	// Taken before the walk so changes made during it are seen next time.
	token, tokenErr := s.drive.StartPageToken(ctx, userID)

	pdfs, folders, truncated, err := s.drive.Walk(ctx, userID, ga.RootFolderID)
	if err != nil {
		return nil, err
	}

	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return nil, err
	}
	defer func() { _ = tx.Rollback(ctx) }()

	seen := make([]string, 0, len(pdfs))
	result := &SyncResult{
		TotalFound: len(pdfs),
		SyncedAt:   time.Now().UTC(),
		Truncated:  truncated,
	}

	for _, item := range pdfs {
		seen = append(seen, item.File.ID)
		if err := upsertBook(ctx, tx, userID, item, result); err != nil {
			return nil, err
		}
	}

	// Mark books no longer present in the synced folder as soft-deleted
	// so reading progress and bookmarks are preserved if the file returns.
	if truncated {
		// Unseen books may simply not have been scanned.
	} else if len(seen) == 0 {
		tag, err := tx.Exec(ctx, `
			UPDATE books
			SET is_deleted = TRUE, deleted_at = NOW(), updated_at = NOW()
			WHERE user_id = $1 AND is_deleted = FALSE
		`, userID)
		if err != nil {
			return nil, fmt.Errorf("mark missing books deleted: %w", err)
		}
		result.Removed = int(tag.RowsAffected())
	} else {
		tag, err := tx.Exec(ctx, `
			UPDATE books
			SET is_deleted = TRUE, deleted_at = NOW(), updated_at = NOW()
			WHERE user_id = $1 AND is_deleted = FALSE AND NOT (drive_file_id = ANY($2))
		`, userID, seen)
		if err != nil {
			return nil, fmt.Errorf("mark missing books deleted: %w", err)
		}
		result.Removed = int(tag.RowsAffected())
	}

	if err := tx.Commit(ctx); err != nil {
		return nil, err
	}

	if tokenErr != nil || truncated {
		token = ""
	}
	s.saveSyncState(ctx, userID, ga.RootFolderID, token, folders)

	_ = s.auth.MarkSynced(ctx, userID)
	return result, nil
}

// upsertBook inserts or refreshes one Drive PDF.
func upsertBook(ctx context.Context, tx pgx.Tx, userID string, item drive.DiscoveredPDF, result *SyncResult) error {
	cleanTitle := TitleFromFilename(item.File.Name)

	var existingID, oldTitle, oldFilename string
	var isDeleted, metadataEdited bool
	err := tx.QueryRow(ctx, `
			SELECT id, is_deleted, metadata_edited, title, original_filename
			FROM books
			WHERE user_id = $1 AND drive_file_id = $2
		`, userID, item.File.ID).Scan(&existingID, &isDeleted, &metadataEdited, &oldTitle, &oldFilename)

	if errors.Is(err, pgx.ErrNoRows) {
		_, err = tx.Exec(ctx, `
				INSERT INTO books (
					user_id, drive_file_id, drive_folder_id, folder_path, original_filename,
					title, file_size, mime_type, md5_checksum, drive_thumbnail_link, drive_modified_at
				) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
			`, userID, item.File.ID, item.FolderID, item.FolderPath, item.File.Name,
			cleanTitle, item.File.Size, item.File.MimeType, item.File.MD5Checksum,
			item.File.ThumbnailLink, item.File.ModifiedTime)
		if err != nil {
			return fmt.Errorf("insert book %s: %w", item.File.Name, err)
		}
		result.Added++
		return nil
	}
	if err != nil {
		return fmt.Errorf("lookup book %s: %w", item.File.ID, err)
	}

	// Follow a Drive rename only while the title still comes from the old filename.
	// Manual edits and titles extracted from the PDF are kept.
	title := oldTitle
	if !metadataEdited && oldTitle == TitleFromFilename(oldFilename) {
		title = cleanTitle
	}
	_, err = tx.Exec(ctx, `
			UPDATE books
			SET drive_folder_id = $1, folder_path = $2, original_filename = $3,
			    title = $4, file_size = $5, md5_checksum = $6, drive_thumbnail_link = $7,
			    drive_modified_at = $8,
			    cover_data = CASE WHEN md5_checksum <> $6 THEN NULL ELSE cover_data END,
			    cover_mime_type = CASE WHEN md5_checksum <> $6 THEN '' ELSE cover_mime_type END,
			    cover_etag = CASE WHEN md5_checksum <> $6 THEN '' ELSE cover_etag END,
			    page_count = CASE WHEN md5_checksum <> $6 AND NOT metadata_edited THEN 0 ELSE page_count END,
			    is_deleted = FALSE, deleted_at = NULL, updated_at = NOW()
			WHERE id = $9
		`, item.FolderID, item.FolderPath, item.File.Name, title,
		item.File.Size, item.File.MD5Checksum, item.File.ThumbnailLink,
		item.File.ModifiedTime, existingID)
	if err != nil {
		return fmt.Errorf("update book %s: %w", existingID, err)
	}
	if isDeleted {
		result.Added++
	} else {
		result.Updated++
	}
	return nil
}

// usablePDFTitle rejects placeholder titles that authoring tools often embed.
func usablePDFTitle(t string) bool {
	l := strings.ToLower(strings.TrimSpace(t))
	if l == "" || l == "untitled" || strings.HasPrefix(l, "microsoft word - ") {
		return false
	}
	for _, ext := range []string{".pdf", ".doc", ".docx", ".indd", ".tex", ".dvi"} {
		if strings.HasSuffix(l, ext) {
			return false
		}
	}
	return true
}

// TitleFromFilename converts a raw PDF filename into a clean readable book title.
func TitleFromFilename(name string) string {
	trimmed := strings.TrimSpace(strings.ReplaceAll(name, `\`, `/`))
	if trimmed == "" {
		return "Untitled Book"
	}
	base := strings.TrimSpace(path.Base(trimmed))
	if base == "" || base == "." || base == "/" {
		return "Untitled Book"
	}
	ext := path.Ext(base)
	if strings.EqualFold(ext, ".pdf") {
		base = strings.TrimSuffix(base, ext)
	}
	base = strings.ReplaceAll(base, "_", " ")
	base = strings.Join(strings.Fields(base), " ")
	if base == "" {
		return "Untitled Book"
	}
	return base
}
