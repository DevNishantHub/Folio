package drive

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"net/url"
)

// Change is one entry from the Drive changes feed. File is nil when removed.
type Change struct {
	FileID  string
	Removed bool
	Trashed bool
	File    *File
}

func (c *Client) getJSON(ctx context.Context, userID, endpoint string, out any) error {
	resp, err := c.doWithRetry(ctx, userID, http.MethodGet, endpoint, nil, false)
	if err != nil {
		return err
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return readAPIError(resp)
	}
	return json.NewDecoder(io.LimitReader(resp.Body, 4<<20)).Decode(out)
}

// StartPageToken marks the current position in the changes feed.
func (c *Client) StartPageToken(ctx context.Context, userID string) (string, error) {
	var out struct {
		Token string `json:"startPageToken"`
	}
	err := c.getJSON(ctx, userID, c.baseURL+"/changes/startPageToken?supportsAllDrives=true", &out)
	return out.Token, err
}

// Changes returns everything changed since token and the token to use next.
func (c *Client) Changes(ctx context.Context, userID, token string) ([]Change, string, error) {
	var all []Change
	for page := 0; page < 50; page++ {
		params := url.Values{
			"pageToken": {token}, "pageSize": {"200"},
			"includeItemsFromAllDrives": {"true"}, "supportsAllDrives": {"true"},
			"fields": {"nextPageToken,newStartPageToken,changes(fileId,removed,file(id,name,mimeType,size,md5Checksum,thumbnailLink,parents,modifiedTime,trashed))"},
		}
		var out struct {
			Next    string `json:"nextPageToken"`
			Start   string `json:"newStartPageToken"`
			Changes []struct {
				FileID  string `json:"fileId"`
				Removed bool   `json:"removed"`
				File    *struct {
					rawDriveFile
					Trashed bool `json:"trashed"`
				} `json:"file"`
			} `json:"changes"`
		}
		if err := c.getJSON(ctx, userID, c.baseURL+"/changes?"+params.Encode(), &out); err != nil {
			return nil, "", err
		}
		for _, ch := range out.Changes {
			change := Change{FileID: ch.FileID, Removed: ch.Removed}
			if ch.File != nil {
				f := ch.File.toFile()
				change.File, change.Trashed = &f, ch.File.Trashed
			}
			all = append(all, change)
		}
		if out.Next == "" {
			if out.Start == "" {
				break
			}
			return all, out.Start, nil
		}
		token = out.Next
	}
	return nil, "", errors.New("changes feed incomplete")
}
