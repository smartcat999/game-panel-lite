package cloudbridge

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"sync/atomic"
	"testing"
	"time"
)

func newMockRegistryServer(s3URL, digest string, size int) *httptest.Server {
	var pollCount atomic.Int32
	return httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("Authorization") != "Bearer edge-tok" {
			http.Error(w, "unauthorized", http.StatusUnauthorized)
			return
		}
		switch r.URL.Path {
		case "/apis/core.gamepanel.io/v1/apps/dont-starve-together":
			_ = json.NewEncoder(w).Encode(map[string]any{
				"metadata":     map[string]any{"name": "dont-starve-together"},
				"addonBinding": map[string]any{"repository": "dst-workshop", "installMode": "dst_local_mods"},
			})
		case "/apis/registry.gamepanel.io/v1/artifacts/dst-workshop.1120124958.latest":
			if pollCount.Add(1) == 1 {
				_ = json.NewEncoder(w).Encode(map[string]any{"status": map[string]any{"phase": ArtifactPhaseSyncing}})
				return
			}
			_ = json.NewEncoder(w).Encode(map[string]any{
				"status": map[string]any{
					"phase":      ArtifactPhaseReady,
					"descriptor": map[string]any{"digest": digest, "sizeBytes": size, "archiveFormat": "tar.gz"},
				},
			})
		case "/apis/registry.gamepanel.io/v1/blobs/" + digest:
			http.Redirect(w, r, s3URL+"/bucket/obj?sig=ok", http.StatusTemporaryRedirect)
		default:
			http.NotFound(w, r)
		}
	}))
}

func TestClientRegistryPullThroughAndVerifiedBlobDownload(t *testing.T) {
	payload := []byte("verified-mod-archive-bytes")
	sum := sha256.Sum256(payload)
	digest := "sha256:" + hex.EncodeToString(sum[:])

	var s3GotAuth atomic.Bool
	s3Srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("Authorization") != "" {
			s3GotAuth.Store(true)
		}
		_, _ = w.Write(payload)
	}))
	defer s3Srv.Close()

	cloudSrv := newMockRegistryServer(s3Srv.URL, digest, len(payload))
	defer cloudSrv.Close()

	client := NewClient(cloudSrv.URL)
	ctx := context.Background()

	app, err := client.GetApp(ctx, "dont-starve-together", "edge-tok")
	if err != nil || app.AddonBinding == nil || app.AddonBinding.Repository != "dst-workshop" {
		t.Fatalf("GetApp = %+v err=%v", app, err)
	}
	art, err := client.WaitRegistryArtifact(ctx, "dst-workshop.1120124958.latest", "edge-tok", 5*time.Millisecond)
	if err != nil || art.Descriptor() == nil || art.Descriptor().Digest != digest {
		t.Fatalf("WaitRegistryArtifact = %+v err=%v", art, err)
	}
	dst := filepath.Join(t.TempDir(), "mod.tar.gz")
	if err := client.DownloadRegistryBlob(ctx, digest, "edge-tok", dst); err != nil {
		t.Fatalf("DownloadRegistryBlob: %v", err)
	}
	if s3GotAuth.Load() {
		t.Fatal("presigned S3 request must not receive Cloud Authorization header")
	}
	got, err := os.ReadFile(dst)
	if err != nil || string(got) != string(payload) {
		t.Fatalf("downloaded bytes = %q err=%v, want %q", string(got), err, string(payload))
	}
}
