package addonmirror

import (
	"context"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

func TestValidateProxyURL(t *testing.T) {
	if got, err := ValidateProxyURL("  "); err != nil || got != "" {
		t.Fatalf("empty proxy should succeed, got %q err=%v", got, err)
	}
	if got, err := ValidateProxyURL("http://192.168.1.10:7897"); err != nil || got != "http://192.168.1.10:7897" {
		t.Fatalf("valid http proxy failed: got %q err=%v", got, err)
	}
	if _, err := ValidateProxyURL("ftp://192.168.1.10:21"); err == nil {
		t.Fatal("expected error for unsupported scheme")
	}
	if _, err := ValidateProxyURL("http://"); err == nil {
		t.Fatal("expected error for missing host")
	}
}

func TestClassifyProbeHint(t *testing.T) {
	hint := ClassifyProbeHint("", []ProbeResult{{OK: false, Error: "blocked loopback resolution for release-assets.githubusercontent.com"}})
	if !strings.Contains(hint, "DNS 污染") {
		t.Fatalf("expected DNS pollution hint, got %q", hint)
	}
	hint = ClassifyProbeHint("http://127.0.0.1:7897", []ProbeResult{{OK: false, Error: "dial tcp 127.0.0.1:7897: connect: connection refused"}})
	if !strings.Contains(hint, "127.0.0.1") {
		t.Fatalf("expected loopback container hint, got %q", hint)
	}
}

func TestProbeConnectivityDirectOK(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(http.StatusNotFound)
	}))
	defer srv.Close()

	results, err := ProbeConnectivity(context.Background(), "", []ProbeTarget{
		{Name: "LocalMock", URL: srv.URL},
	})
	if err != nil {
		t.Fatalf("ProbeConnectivity failed: %v", err)
	}
	if len(results) != 1 || !results[0].OK || results[0].StatusCode != http.StatusNotFound {
		t.Fatalf("unexpected probe result: %+v", results)
	}
}
