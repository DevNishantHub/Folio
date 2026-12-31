// Package errreport forwards error log records to a chat or incident webhook.
package errreport

import (
	"bytes"
	"context"
	"encoding/json"
	"log/slog"
	"net/http"
	"strings"
	"time"
)

type handler struct {
	slog.Handler
	url  string
	slot chan struct{}
}

// Wrap returns next unchanged when url is empty.
func Wrap(next slog.Handler, url string) slog.Handler {
	if url == "" {
		return next
	}
	return handler{Handler: next, url: url, slot: make(chan struct{}, 4)}
}

func (h handler) Handle(ctx context.Context, r slog.Record) error {
	if r.Level >= slog.LevelError {
		parts := []string{r.Message}
		r.Attrs(func(a slog.Attr) bool {
			switch a.Key {
			case "err", "request_id", "method", "path", "status":
				parts = append(parts, a.Key+"="+a.Value.String())
			}
			return true
		})
		text := strings.ToValidUTF8(strings.Join(parts, " "), "")
		if len(text) > 1500 {
			text = strings.ToValidUTF8(text[:1500], "")
		}
		select {
		case h.slot <- struct{}{}:
			go h.send(text)
		default: // drop rather than pile up during an outage
		}
	}
	return h.Handler.Handle(ctx, r)
}

func (h handler) send(text string) {
	defer func() { <-h.slot }()
	// "text" suits Slack, "content" suits Discord.
	body, _ := json.Marshal(map[string]string{"text": text, "content": text})
	client := http.Client{Timeout: 5 * time.Second}
	if resp, err := client.Post(h.url, "application/json", bytes.NewReader(body)); err == nil {
		resp.Body.Close()
	}
}

func (h handler) WithAttrs(a []slog.Attr) slog.Handler {
	h.Handler = h.Handler.WithAttrs(a)
	return h
}

func (h handler) WithGroup(n string) slog.Handler {
	h.Handler = h.Handler.WithGroup(n)
	return h
}
