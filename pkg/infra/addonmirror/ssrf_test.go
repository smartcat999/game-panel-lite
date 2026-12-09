package addonmirror

import (
	"context"
	"net/http"
	"net/url"
	"testing"
)

func TestSafeUpstreamRedirectAndMetadataBlocking(t *testing.T) {
	pubReq, _ := http.NewRequest(http.MethodGet, "https://api.modrinth.com/v2/project/x", nil)
	for _, target := range []string{
		"http://169.254.169.254/latest/meta-data/",
		"http://127.0.0.1:8080/apis/core/v1/nodes",
		"http://localhost:8080/secret",
		"http://10.0.0.5/internal",
		"file:///etc/passwd",
	} {
		nextURL, _ := url.Parse(target)
		nextReq := &http.Request{URL: nextURL}
		if err := safeUpstreamCheckRedirect(nextReq, []*http.Request{pubReq}); err == nil {
			t.Fatalf("expected redirect to %s from public upstream to be blocked", target)
		}
	}

	localReq, _ := http.NewRequest(http.MethodGet, "http://127.0.0.1:18080/start", nil)
	localNext, _ := http.NewRequest(http.MethodGet, "http://127.0.0.1:18080/final", nil)
	if err := safeUpstreamCheckRedirect(localNext, []*http.Request{localReq}); err != nil {
		t.Fatalf("expected loopback-to-loopback test redirect to succeed, got: %v", err)
	}

	dial := newSafeUpstreamDialContext()
	if _, err := dial(context.Background(), "tcp", "169.254.169.254:80"); err == nil {
		t.Fatal("expected metadata IP 169.254.169.254 dial to be blocked")
	}
}
