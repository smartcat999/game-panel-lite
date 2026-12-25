package cloudbridge

import (
	"bufio"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"strings"
	"sync"
	"time"
)

const (
	watchMaxLineBytes   = 1 << 20
	watchInitialBackoff = time.Second
	watchMaxBackoff     = 15 * time.Second
)

// WatchEvent mirrors meta/v1.WatchEvent streamed over NDJSON from ?watch=true endpoints.
type WatchEvent struct {
	Type   string          `json:"type"`
	Object json.RawMessage `json:"object"`
}

// Watch subscribes to a declarative ?watch=true NDJSON stream until ctx is canceled or the stream ends.
func (c *Client) Watch(ctx context.Context, path, bearer string, onEvent func(WatchEvent)) error {
	sep := "?"
	if strings.Contains(path, "?") {
		sep = "&"
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, c.baseURL+path+sep+"watch=true", nil)
	if err != nil {
		return err
	}
	req.Header.Set("Accept", "application/x-ndjson, application/json")
	if tok := strings.TrimSpace(bearer); tok != "" {
		req.Header.Set("Authorization", "Bearer "+tok)
	}
	streamClient := &http.Client{Transport: c.httpClient.Transport}
	resp, err := streamClient.Do(req)
	if err != nil {
		return err
	}
	defer resp.Body.Close()
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		raw, _ := io.ReadAll(io.LimitReader(resp.Body, 4096))
		return &APIError{StatusCode: resp.StatusCode, Message: strings.TrimSpace(string(raw))}
	}
	return readWatchStream(resp.Body, onEvent)
}

func readWatchStream(r io.Reader, onEvent func(WatchEvent)) error {
	scanner := bufio.NewScanner(r)
	scanner.Buffer(make([]byte, 4096), watchMaxLineBytes)
	for scanner.Scan() {
		line := strings.TrimSpace(scanner.Text())
		if line == "" {
			continue
		}
		var ev WatchEvent
		if err := json.Unmarshal([]byte(line), &ev); err != nil {
			continue
		}
		if strings.EqualFold(ev.Type, "ERROR") {
			return errors.New("watch stream terminated by server error event")
		}
		if onEvent != nil && ev.Type != "" {
			onEvent(ev)
		}
	}
	return scanner.Err()
}

// WatchLobbyRooms streams real-time public LobbyRoom mutations.
func (c *Client) WatchLobbyRooms(ctx context.Context, bearer string, onEvent func(WatchEvent)) error {
	return c.Watch(ctx, "/apis/core.gamepanel.io/v1/lobbyrooms", bearer, onEvent)
}

// WatchFriendships streams real-time mutual Friendship mutations for the authenticated owner.
func (c *Client) WatchFriendships(ctx context.Context, bearer string, onEvent func(WatchEvent)) error {
	return c.Watch(ctx, "/apis/iam.gamepanel.io/v1/friendships", bearer, onEvent)
}

// WatchFriendRequests streams real-time FriendRequest mutations involving the authenticated owner.
func (c *Client) WatchFriendRequests(ctx context.Context, bearer string, onEvent func(WatchEvent)) error {
	return c.Watch(ctx, "/apis/iam.gamepanel.io/v1/friendrequests", bearer, onEvent)
}

// RunSocialWatch maintains reconnecting watch streams for lobbyrooms, friendships, and friendrequests,
// invoking onChange(resource) immediately on every server-pushed event.
func (c *Client) RunSocialWatch(ctx context.Context, bearer string, onChange func(resource string)) {
	streams := []struct {
		name string
		path string
	}{
		{name: "lobbyrooms", path: "/apis/core.gamepanel.io/v1/lobbyrooms"},
		{name: "friendships", path: "/apis/iam.gamepanel.io/v1/friendships"},
		{name: "friendrequests", path: "/apis/iam.gamepanel.io/v1/friendrequests"},
	}
	var wg sync.WaitGroup
	for _, s := range streams {
		wg.Add(1)
		go func(name, path string) {
			defer wg.Done()
			c.runWatchLoop(ctx, name, path, bearer, onChange)
		}(s.name, s.path)
	}
	wg.Wait()
}

func (c *Client) runWatchLoop(ctx context.Context, name, path, bearer string, onChange func(string)) {
	backoff := watchInitialBackoff
	for {
		if ctx.Err() != nil {
			return
		}
		started := time.Now()
		err := c.Watch(ctx, path, bearer, func(_ WatchEvent) {
			if onChange != nil {
				onChange(name)
			}
		})
		if ctx.Err() != nil {
			return
		}
		var apiErr *APIError
		if errors.As(err, &apiErr) && (apiErr.StatusCode == http.StatusUnauthorized || apiErr.StatusCode == http.StatusForbidden) {
			backoff = watchMaxBackoff
		} else if time.Since(started) > 10*time.Second {
			backoff = watchInitialBackoff
		}
		timer := time.NewTimer(backoff)
		select {
		case <-ctx.Done():
			timer.Stop()
			return
		case <-timer.C:
		}
		if backoff < watchMaxBackoff {
			backoff = min(watchMaxBackoff, backoff*2)
		}
		_ = fmt.Sprint(err)
	}
}
