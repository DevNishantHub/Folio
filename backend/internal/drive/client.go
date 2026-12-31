package drive

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"time"

	"github.com/booksgravity/bookreader/backend/internal/auth"
)

const (
	FolderMimeType = "application/vnd.google-apps.folder"
	PDFMimeType    = "application/pdf"
)

// TokenProvider supplies valid Google OAuth access tokens with refresh support.
type TokenProvider interface {
	ValidAccessToken(ctx context.Context, userID string, forceRefresh bool) (string, error)
}

// File represents a Google Drive file or folder metadata record.
type File struct {
	ID            string     `json:"id"`
	Name          string     `json:"name"`
	MimeType      string     `json:"mimeType"`
	Size          int64      `json:"size,omitempty"`
	MD5Checksum   string     `json:"md5Checksum,omitempty"`
	ThumbnailLink string     `json:"-"`
	Parents       []string   `json:"parents,omitempty"`
	ModifiedTime  *time.Time `json:"modifiedTime,omitempty"`
}

// DiscoveredPDF includes the relative folder path inside the user's library root.
type DiscoveredPDF struct {
	File       File
	FolderID   string
	FolderPath string
}

// Client interacts with Google Drive API v3 using standard net/http with retry and streaming support.
type Client struct {
	baseURL       string
	httpClient    *http.Client
	streamClient  *http.Client
	tokenProvider TokenProvider
}

// NewClient constructs a Drive API v3 client.
func NewClient(tokenProvider TokenProvider) *Client {
	transport := &http.Transport{
		MaxIdleConns:          100,
		MaxIdleConnsPerHost:   20,
		IdleConnTimeout:       90 * time.Second,
		TLSHandshakeTimeout:   10 * time.Second,
		ResponseHeaderTimeout: 30 * time.Second,
		DisableCompression:    true, // Preserve Content-Length and Range byte offsets for PDFs.
	}
	return &Client{
		baseURL: "https://www.googleapis.com/drive/v3",
		httpClient: &http.Client{
			Timeout:   30 * time.Second,
			Transport: transport,
		},
		// No total timeout on streamClient so slow mobile connections can stream large ranges.
		streamClient: &http.Client{
			Transport: transport,
		},
		tokenProvider: tokenProvider,
	}
}

// WithBaseURL overrides the Drive API base URL (used in tests with httptest.Server).
func (c *Client) WithBaseURL(baseURL string) *Client {
	c.baseURL = strings.TrimRight(baseURL, "/")
	return c
}

// ListFolders lists child folders under parentID (or "root" when empty).
func (c *Client) ListFolders(ctx context.Context, userID, parentID string) ([]File, error) {
	if parentID == "" {
		parentID = "root"
	}
	escaped := escapeQueryValue(parentID)
	q := fmt.Sprintf("'%s' in parents and mimeType = '%s' and trashed = false", escaped, FolderMimeType)

	var folders []File
	pageToken := ""
	for {
		batch, nextToken, err := c.listFilesPage(ctx, userID, q, "nextPageToken, files(id, name, mimeType, parents, modifiedTime)", "name_natural", pageToken)
		if err != nil {
			return nil, err
		}
		folders = append(folders, batch...)
		if nextToken == "" {
			break
		}
		pageToken = nextToken
	}
	return folders, nil
}

// GetFile retrieves metadata for a single Google Drive file or folder.
func (c *Client) GetFile(ctx context.Context, userID, fileID string) (*File, error) {
	endpoint := fmt.Sprintf("%s/files/%s?fields=%s&supportsAllDrives=true",
		c.baseURL,
		url.PathEscape(fileID),
		url.QueryEscape("id,name,mimeType,size,md5Checksum,thumbnailLink,parents,modifiedTime"),
	)
	resp, err := c.doWithRetry(ctx, userID, http.MethodGet, endpoint, nil, false)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()

	if resp.StatusCode == http.StatusNotFound {
		return nil, ErrNotFound
	}
	if resp.StatusCode != http.StatusOK {
		return nil, readAPIError(resp)
	}
	return decodeDriveFile(resp.Body)
}

// WalkPDFs recursively discovers PDF files inside rootFolderID and nested subfolders.
// Depth and folder count are bounded to prevent runaway traversals on huge Drives.
// truncated is true when a limit stopped the scan, so the result is incomplete.
func (c *Client) WalkPDFs(ctx context.Context, userID, rootFolderID string) (pdfs []DiscoveredPDF, truncated bool, err error) {
	pdfs, _, truncated, err = c.Walk(ctx, userID, rootFolderID)
	return pdfs, truncated, err
}

// Walk is WalkPDFs that also returns every scanned folder ID and its path.
func (c *Client) Walk(ctx context.Context, userID, rootFolderID string) (pdfs []DiscoveredPDF, folders map[string]string, truncated bool, err error) {
	const (
		maxDepth   = 8
		maxFolders = 1000
	)
	type queueItem struct {
		folderID string
		path     string
		depth    int
	}

	folders = map[string]string{}
	queue := []queueItem{{folderID: rootFolderID, path: "/", depth: 0}}
	visited := map[string]struct{}{rootFolderID: {}}
	processed := 0

	for len(queue) > 0 {
		if processed >= maxFolders {
			truncated = true
			break
		}
		processed++
		if err := ctx.Err(); err != nil {
			return nil, nil, false, err
		}
		cur := queue[0]
		queue = queue[1:]
		folders[cur.folderID] = cur.path

		escaped := escapeQueryValue(cur.folderID)
		q := fmt.Sprintf("'%s' in parents and (mimeType = '%s' or mimeType = '%s') and trashed = false",
			escaped, PDFMimeType, FolderMimeType)

		pageToken := ""
		for {
			items, nextToken, err := c.listFilesPage(
				ctx, userID, q,
				"nextPageToken, files(id, name, mimeType, size, md5Checksum, thumbnailLink, parents, modifiedTime)",
				"name",
				pageToken,
			)
			if err != nil {
				return nil, nil, false, err
			}

			for _, item := range items {
				if item.MimeType == FolderMimeType {
					if cur.depth >= maxDepth {
						truncated = true
					} else {
						if _, seen := visited[item.ID]; !seen {
							visited[item.ID] = struct{}{}
							childPath := cur.path
							if childPath == "/" {
								childPath = "/" + item.Name
							} else {
								childPath = childPath + "/" + item.Name
							}
							queue = append(queue, queueItem{
								folderID: item.ID,
								path:     childPath,
								depth:    cur.depth + 1,
							})
						}
					}
					continue
				}
				if item.MimeType == PDFMimeType {
					pdfs = append(pdfs, DiscoveredPDF{
						File:       item,
						FolderID:   cur.folderID,
						FolderPath: cur.path,
					})
				}
			}

			if nextToken == "" {
				break
			}
			pageToken = nextToken
		}
	}
	return pdfs, folders, truncated, nil
}

// OpenMedia streams a PDF file from Google Drive, forwarding Range and conditional headers.
// The caller is responsible for closing resp.Body.
func (c *Client) OpenMedia(ctx context.Context, userID, fileID, method string, forwardHeaders http.Header) (*http.Response, error) {
	if method != http.MethodHead {
		method = http.MethodGet
	}
	endpoint := fmt.Sprintf("%s/files/%s?alt=media&supportsAllDrives=true", c.baseURL, url.PathEscape(fileID))
	return c.doWithRetry(ctx, userID, method, endpoint, forwardHeaders, true)
}

// FetchThumbnail fetches a Google Drive thumbnail image via authenticated GET so no Drive URL leaks to clients.
func (c *Client) FetchThumbnail(ctx context.Context, userID, thumbnailURL string) (*http.Response, error) {
	parsed, err := url.Parse(thumbnailURL)
	if err != nil || parsed.Scheme != "https" || !strings.HasSuffix(parsed.Hostname(), "googleusercontent.com") && !strings.HasSuffix(parsed.Hostname(), "googleapis.com") {
		return nil, errors.New("invalid thumbnail host")
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, thumbnailURL, nil)
	if err != nil {
		return nil, err
	}
	token, err := c.tokenProvider.ValidAccessToken(ctx, userID, false)
	if err == nil && token != "" {
		req.Header.Set("Authorization", "Bearer "+token)
	}
	return c.httpClient.Do(req)
}

// ErrNotFound is returned when a Google Drive file or folder no longer exists.
var ErrNotFound = errors.New("drive file not found")

func (c *Client) listFilesPage(ctx context.Context, userID, q, fields, orderBy, pageToken string) ([]File, string, error) {
	params := url.Values{}
	params.Set("q", q)
	params.Set("fields", fields)
	params.Set("pageSize", "100")
	params.Set("includeItemsFromAllDrives", "true")
	params.Set("supportsAllDrives", "true")
	if orderBy != "" {
		params.Set("orderBy", orderBy)
	}
	if pageToken != "" {
		params.Set("pageToken", pageToken)
	}

	endpoint := c.baseURL + "/files?" + params.Encode()
	resp, err := c.doWithRetry(ctx, userID, http.MethodGet, endpoint, nil, false)
	if err != nil {
		return nil, "", err
	}
	defer resp.Body.Close()

	if resp.StatusCode != http.StatusOK {
		return nil, "", readAPIError(resp)
	}

	var payload struct {
		NextPageToken string         `json:"nextPageToken"`
		Files         []rawDriveFile `json:"files"`
	}
	if err := json.NewDecoder(io.LimitReader(resp.Body, 4<<20)).Decode(&payload); err != nil {
		return nil, "", fmt.Errorf("decode drive files list: %w", err)
	}

	out := make([]File, 0, len(payload.Files))
	for _, rf := range payload.Files {
		out = append(out, rf.toFile())
	}
	return out, payload.NextPageToken, nil
}

func (c *Client) doWithRetry(ctx context.Context, userID, method, endpoint string, extraHeaders http.Header, streaming bool) (*http.Response, error) {
	client := c.httpClient
	if streaming {
		client = c.streamClient
	}

	const maxAttempts = 3
	refreshedOnce := false

	for attempt := 0; attempt < maxAttempts; attempt++ {
		if err := ctx.Err(); err != nil {
			return nil, err
		}

		token, err := c.tokenProvider.ValidAccessToken(ctx, userID, false)
		if err != nil {
			return nil, err
		}

		req, err := http.NewRequestWithContext(ctx, method, endpoint, nil)
		if err != nil {
			return nil, err
		}
		req.Header.Set("Authorization", "Bearer "+token)
		for k, vals := range extraHeaders {
			for _, v := range vals {
				req.Header.Add(k, v)
			}
		}

		resp, err := client.Do(req)
		if err != nil {
			if ctx.Err() != nil || attempt == maxAttempts-1 {
				return nil, err
			}
			sleepCtx(ctx, backoff(attempt))
			continue
		}

		// Handle expired/revoked access token by forcing a single refresh.
		if resp.StatusCode == http.StatusUnauthorized && !refreshedOnce {
			refreshedOnce = true
			_, _ = io.Copy(io.Discard, io.LimitReader(resp.Body, 4096))
			_ = resp.Body.Close()
			if _, err := c.tokenProvider.ValidAccessToken(ctx, userID, true); err != nil {
				if errors.Is(err, auth.ErrReauthRequired) {
					return nil, err
				}
				return nil, err
			}
			continue
		}

		// Retry transient upstream errors before returning body to caller.
		if (resp.StatusCode == http.StatusTooManyRequests ||
			resp.StatusCode == http.StatusInternalServerError ||
			resp.StatusCode == http.StatusBadGateway ||
			resp.StatusCode == http.StatusServiceUnavailable ||
			resp.StatusCode == http.StatusGatewayTimeout) && attempt < maxAttempts-1 {
			_, _ = io.Copy(io.Discard, io.LimitReader(resp.Body, 4096))
			_ = resp.Body.Close()
			sleepCtx(ctx, backoff(attempt))
			continue
		}

		return resp, nil
	}

	return nil, errors.New("google drive request failed after retries")
}

type rawDriveFile struct {
	ID            string   `json:"id"`
	Name          string   `json:"name"`
	MimeType      string   `json:"mimeType"`
	Size          string   `json:"size"`
	MD5Checksum   string   `json:"md5Checksum"`
	ThumbnailLink string   `json:"thumbnailLink"`
	Parents       []string `json:"parents"`
	ModifiedTime  string   `json:"modifiedTime"`
}

func (rf rawDriveFile) toFile() File {
	f := File{
		ID:            rf.ID,
		Name:          rf.Name,
		MimeType:      rf.MimeType,
		MD5Checksum:   rf.MD5Checksum,
		ThumbnailLink: rf.ThumbnailLink,
		Parents:       rf.Parents,
	}
	if rf.Size != "" {
		if n, err := strconv.ParseInt(rf.Size, 10, 64); err == nil {
			f.Size = n
		}
	}
	if rf.ModifiedTime != "" {
		if t, err := time.Parse(time.RFC3339, rf.ModifiedTime); err == nil {
			f.ModifiedTime = &t
		}
	}
	return f
}

func decodeDriveFile(r io.Reader) (*File, error) {
	var rf rawDriveFile
	if err := json.NewDecoder(io.LimitReader(r, 1<<20)).Decode(&rf); err != nil {
		return nil, fmt.Errorf("decode drive file: %w", err)
	}
	f := rf.toFile()
	return &f, nil
}

func readAPIError(resp *http.Response) error {
	body, _ := io.ReadAll(io.LimitReader(resp.Body, 4096))
	return fmt.Errorf("google drive api error (%d): %s", resp.StatusCode, strings.TrimSpace(string(body)))
}

func escapeQueryValue(s string) string {
	s = strings.ReplaceAll(s, `\`, `\\`)
	s = strings.ReplaceAll(s, `'`, `\'`)
	return s
}

func backoff(attempt int) time.Duration {
	return time.Duration(250*(1<<attempt)) * time.Millisecond
}

func sleepCtx(ctx context.Context, d time.Duration) {
	t := time.NewTimer(d)
	defer t.Stop()
	select {
	case <-ctx.Done():
	case <-t.C:
	}
}
