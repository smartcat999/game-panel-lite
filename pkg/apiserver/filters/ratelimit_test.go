package filters

import (
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	iamv1 "github.com/smartcat999/game-panel-cloud/pkg/apis/iam/v1"
	"github.com/smartcat999/game-panel-cloud/pkg/apiserver/request"
)

func TestMemoryRateLimiterAllowsBurstAndRecovers(t *testing.T) {
	lim := newMemoryRateLimiter()
	t0 := time.Date(2026, 12, 11, 12, 0, 0, 0, time.UTC)

	for i := range 3 {
		if ok, delay := lim.allow("rl:login:1.2.3.4", 60, 3, t0); !ok || delay != 0 {
			t.Fatalf("request %d should be allowed immediately, got ok=%v delay=%v", i+1, ok, delay)
		}
	}
	if ok, delay := lim.allow("rl:login:1.2.3.4", 60, 3, t0); ok || delay <= 0 {
		t.Fatalf("request 4 should be rejected with positive retryAfter, got ok=%v delay=%v", ok, delay)
	}
	// Rejected requests must not consume future tokens; after 1 second (60/min = 1/s), 1 token is available.
	if ok, delay := lim.allow("rl:login:1.2.3.4", 60, 3, t0.Add(time.Second)); !ok || delay != 0 {
		t.Fatalf("expected token recovery after 1s, got ok=%v delay=%v", ok, delay)
	}
}

func TestMemoryRateLimiterSweepsIdleEntries(t *testing.T) {
	lim := newMemoryRateLimiter()
	t0 := time.Date(2026, 12, 11, 12, 0, 0, 0, time.UTC)
	_, _ = lim.allow("stale-key", 60, 1, t0)
	_, _ = lim.allow("fresh-key", 60, 1, t0.Add(memRateIdleTTL+time.Second))
	if _, exists := lim.entries["stale-key"]; exists {
		t.Fatal("expected stale-key to be evicted after idle TTL")
	}
	if _, exists := lim.entries["fresh-key"]; !exists {
		t.Fatal("expected fresh-key to remain present")
	}
}

func TestWithDistributedRateLimitMemoryFallback(t *testing.T) {
	okHandler := http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		w.WriteHeader(http.StatusOK)
	})
	h := WithDistributedRateLimit(okHandler, nil)

	newLoginReq := func(ip string) *http.Request {
		req := httptest.NewRequest(http.MethodPost, "/apis/iam.gamepanel.io/v1/sessions", nil)
		req.RemoteAddr = ip + ":12345"
		ctx := request.WithRequestInfo(req.Context(), &request.RequestInfo{
			Resource: "sessions",
			Verb:     iamv1.VerbCreate,
		})
		return req.WithContext(ctx)
	}

	for i := range 60 {
		rec := httptest.NewRecorder()
		h.ServeHTTP(rec, newLoginReq("10.0.0.1"))
		if rec.Code != http.StatusOK {
			t.Fatalf("login %d expected 200, got %d", i+1, rec.Code)
		}
	}
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, newLoginReq("10.0.0.1"))
	if rec.Code != http.StatusTooManyRequests {
		t.Fatalf("login 61 expected 429, got %d", rec.Code)
	}
	if rec.Header().Get("Retry-After") == "" {
		t.Fatal("expected Retry-After header on 429 response")
	}

	// Node-agent mutating requests remain exempt.
	nodeReq := httptest.NewRequest(http.MethodPut, "/apis/core.gamepanel.io/v1/nodes/n1/status", nil)
	nodeReq.RemoteAddr = "10.0.0.1:12345"
	nodeReq = nodeReq.WithContext(request.WithUser(nodeReq.Context(), request.UserInfo{
		Kind: request.KindNode,
		Name: "n1",
	}))
	nodeRec := httptest.NewRecorder()
	h.ServeHTTP(nodeRec, nodeReq)
	if nodeRec.Code != http.StatusOK {
		t.Fatalf("node request should be exempt, got %d", nodeRec.Code)
	}
}
