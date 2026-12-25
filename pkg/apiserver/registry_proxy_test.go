package apiserver

import (
	"bytes"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	corev1 "github.com/smartcat999/game-panel-cloud/pkg/apis/core/v1"
	"github.com/smartcat999/game-panel-cloud/pkg/config"
)

func newTestRemoteRegistry(t *testing.T, gotAuth *string) *httptest.Server {
	t.Helper()
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		*gotAuth = r.Header.Get("Authorization")
		switch r.URL.Path {
		case "/apis/registry.gamepanel.io/v1/info":
			w.Header().Set("Content-Type", "application/json")
			_, _ = w.Write([]byte(`{"version":"2.2.1","callerAuthenticated":true}`))
		case "/apis/registry.gamepanel.io/v1/blobs/sha256:abcd":
			w.Header().Set("Location", "/_s3/gamepanel-backups/blobs/sha256/ab/abcd?gp_sig=123")
			w.WriteHeader(http.StatusTemporaryRedirect)
		default:
			w.WriteHeader(http.StatusNotFound)
		}
	}))
	t.Cleanup(srv.Close)
	return srv
}

func TestExternalRegistryProxyRoutingAndRedirectRewrite(t *testing.T) {
	orig := config.Get()
	t.Cleanup(func() { config.Set(orig) })

	var gotAuth string
	remote := newTestRemoteRegistry(t, &gotAuth)
	cp := *orig
	cp.Registry.Mode = corev1.RegistryModeExternal
	cp.Registry.AuthMode = corev1.RegistryAuthModeToken
	cp.Registry.Endpoint = remote.URL
	cp.Registry.Token = "gpr_remote_token_123"
	config.Set(&cp)

	localCalled := false
	h := (&Server{}).withExternalRegistryProxy(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		localCalled = true
		w.WriteHeader(http.StatusOK)
	}))

	rec := httptest.NewRecorder()
	req := httptest.NewRequest(http.MethodGet, "/apis/registry.gamepanel.io/v1/info", nil)
	req.Header.Set("Authorization", "Bearer local-user-jwt")
	h.ServeHTTP(rec, req)
	if rec.Code != http.StatusOK || gotAuth != "Bearer gpr_remote_token_123" {
		t.Fatalf("unexpected proxy /info result code=%d auth=%q", rec.Code, gotAuth)
	}

	rec = httptest.NewRecorder()
	h.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/apis/registry.gamepanel.io/v1/blobs/sha256:abcd", nil))
	if loc := rec.Header().Get("Location"); rec.Code != http.StatusTemporaryRedirect || !strings.HasPrefix(loc, remote.URL+"/_s3/") {
		t.Fatalf("expected rewritten redirect to %s/_s3/..., got code=%d loc=%q", remote.URL, rec.Code, loc)
	}

	rec = httptest.NewRecorder()
	h.ServeHTTP(rec, httptest.NewRequest(http.MethodDelete, "/apis/registry.gamepanel.io/v1/artifacts/palworld-server.palworld.latest", nil))
	if rec.Code != http.StatusForbidden {
		t.Fatalf("expected 403 for remote mutation, got %d", rec.Code)
	}

	rec = httptest.NewRecorder()
	h.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/apis/registry.gamepanel.io/v1/artifacts/palworld-server.palworld.latest/log", nil))
	if rec.Code != http.StatusNotFound {
		t.Fatalf("expected 404 for remote artifact log, got %d", rec.Code)
	}

	rec = httptest.NewRecorder()
	h.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/apis/registry.gamepanel.io/v1/tokens", nil))
	if !localCalled || rec.Code != http.StatusOK {
		t.Fatalf("expected /tokens handled locally, called=%v code=%d", localCalled, rec.Code)
	}
}

func TestExternalRegistryProxyLoopSubpathAndHeaderHygiene(t *testing.T) {
	orig := config.Get()
	t.Cleanup(func() { config.Set(orig) })

	var gotPath, gotCookie, gotProxyHdr string
	remote := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		gotPath = r.URL.Path
		gotCookie = r.Header.Get("Cookie")
		gotProxyHdr = r.Header.Get(externalRegistryProxyHeader)
		w.WriteHeader(http.StatusOK)
	}))
	t.Cleanup(remote.Close)

	cp := *orig
	cp.Registry.Mode = corev1.RegistryModeExternal
	cp.Registry.AuthMode = corev1.RegistryAuthModeNone
	cp.Registry.Endpoint = remote.URL + "/gp"
	config.Set(&cp)

	h := (&Server{}).withExternalRegistryProxy(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		w.WriteHeader(http.StatusTeapot)
	}))

	rec := httptest.NewRecorder()
	req := httptest.NewRequest(http.MethodGet, "/apis/registry.gamepanel.io/v1/info", nil)
	req.Header.Set("Cookie", "session=secret")
	h.ServeHTTP(rec, req)
	if rec.Code != http.StatusOK || gotPath != "/gp/apis/registry.gamepanel.io/v1/info" || gotCookie != "" || gotProxyHdr != "1" {
		t.Fatalf("unexpected subpath/hygiene result code=%d path=%q cookie=%q hdr=%q", rec.Code, gotPath, gotCookie, gotProxyHdr)
	}

	rec = httptest.NewRecorder()
	loopReq := httptest.NewRequest(http.MethodGet, "/apis/registry.gamepanel.io/v1/info", nil)
	loopReq.Header.Set(externalRegistryProxyHeader, "1")
	h.ServeHTTP(rec, loopReq)
	if rec.Code != http.StatusLoopDetected {
		t.Fatalf("expected 508 Loop Detected, got %d", rec.Code)
	}

	body := `{"spec":{"repository":"local-hosted"}}`
	postReq := httptest.NewRequest(http.MethodPost, "/apis/registry.gamepanel.io/v1/artifacts", bytes.NewBufferString(body))
	if repo := peekCreateTargetRepo(postReq, true); repo != "local-hosted" {
		t.Fatalf("expected peeked repo local-hosted, got %q", repo)
	}
	restored, _ := io.ReadAll(postReq.Body)
	if string(restored) != body {
		t.Fatalf("expected request body restored intact, got %q", string(restored))
	}
}
