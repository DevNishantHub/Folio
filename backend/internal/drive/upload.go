package drive

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"strings"
)

// ErrForbidden means Drive refused the write.
var ErrForbidden = errors.New("drive refused the upload")

// UploadPDF creates a PDF in folderID, streaming body to Drive. It is not
// retried, since the body can only be read once.
func (c *Client) UploadPDF(ctx context.Context, userID, folderID, name string, size int64, body io.Reader) (*File, error) {
	token, err := c.tokenProvider.ValidAccessToken(ctx, userID, false)
	if err != nil {
		return nil, err
	}
	send := func(client *http.Client, method, url, contentType string, length int64, r io.Reader) (*http.Response, error) {
		req, err := http.NewRequestWithContext(ctx, method, url, r)
		if err != nil {
			return nil, err
		}
		req.ContentLength = length
		req.Header.Set("Authorization", "Bearer "+token)
		req.Header.Set("Content-Type", contentType)
		resp, err := client.Do(req)
		if err != nil {
			return nil, err
		}
		if resp.StatusCode != http.StatusOK {
			defer resp.Body.Close()
			if resp.StatusCode == http.StatusForbidden || resp.StatusCode == http.StatusNotFound {
				return nil, errors.Join(ErrForbidden, readAPIError(resp))
			}
			return nil, readAPIError(resp)
		}
		return resp, nil
	}

	meta, err := json.Marshal(map[string]any{"name": name, "mimeType": PDFMimeType, "parents": []string{folderID}})
	if err != nil {
		return nil, err
	}
	start := strings.Replace(c.baseURL, "/drive/v3", "/upload/drive/v3", 1) +
		"/files?uploadType=resumable&supportsAllDrives=true&fields=id,name,mimeType,size,md5Checksum,thumbnailLink,parents,modifiedTime"
	resp, err := send(c.httpClient, http.MethodPost, start, "application/json", int64(len(meta)), bytes.NewReader(meta))
	if err != nil {
		return nil, err
	}
	resp.Body.Close()
	session := resp.Header.Get("Location")
	if session == "" {
		return nil, errors.New("drive returned no upload session")
	}
	resp, err = send(c.streamClient, http.MethodPut, session, PDFMimeType, size, body)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()
	return decodeDriveFile(resp.Body)
}
