package factorio

import (
	"archive/tar"
	"bytes"
	"compress/gzip"
	"context"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	metav1 "github.com/smartcat999/game-panel-cloud/pkg/apis/meta/v1"
	registryv1 "github.com/smartcat999/game-panel-cloud/pkg/apis/registry/v1"
	"github.com/smartcat999/game-panel-cloud/pkg/infra/addonmirror"
	"github.com/smartcat999/game-panel-cloud/pkg/registryworker/driver"
)

const minimalTarXZBase64 = "/Td6WFoAAATm1rRGAgAhARYAAAB0L+Wj4Cf/AHZdADMYSJqQZRoTZK36oi66o+ZUQtlxwaKETDP+3rxZLWqxVLSQWGgQYKf5ZAnHUk4SNJHKbKrU3xTNqpH/o3534rF0aNUnUHgtKi13KI753Mq9nRMB0PXjraAKNzSNe3PMDJfR6Vht9X6ELpmmIGtnTfvVhj7BWgAAAAA1vj/byGRRHwABkgGAUAAArtJ+L7HEZ/sCAAAAAARZWg=="

type stubRuntime struct{}

func (stubRuntime) WorkDir() string                 { return "" }
func (stubRuntime) SteamExec() driver.SteamExecutor { return nil }
func (stubRuntime) ReusableArtifactPayload(context.Context, driver.Reporter, *registryv1.Artifact, string, *time.Time, string) *driver.BuiltPayload {
	return nil
}
func (stubRuntime) DownloadHTTPPayload(context.Context, driver.Reporter, *addonmirror.Service, *registryv1.Artifact, *addonmirror.ResolvedRelease, string) (*driver.BuiltPayload, error) {
	return nil, nil
}
func (stubRuntime) InspectCachedWorkshopPayload(context.Context, driver.Reporter, *registryv1.Artifact, int, *addonmirror.ResolvedRelease, string) *driver.BuiltPayload {
	return nil
}

func TestFactorioSyncTranscodesTarXZToTarGz(t *testing.T) {
	tarXZ, err := base64.StdEncoding.DecodeString(minimalTarXZBase64)
	if err != nil {
		t.Fatalf("decode fixture: %v", err)
	}
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/api/latest-releases":
			_, _ = w.Write([]byte(`{"stable":{"headless":"2.1.25"}}`))
		case "/get-download/2.1.25/headless/linux64":
			_, _ = w.Write(tarXZ)
		default:
			http.NotFound(w, r)
		}
	}))
	defer srv.Close()

	req := buildTestSyncRequest(t, srv.URL)
	payload, err := (&syncDriver{}).Sync(context.Background(), req)
	if err != nil {
		t.Fatalf("Sync returned error: %v", err)
	}
	if payload.ArchiveFormat != registryv1.ArchiveFormatTarGz || payload.FileName != "factorio-headless-2.1.25.tar.gz" {
		t.Fatalf("unexpected payload metadata: %+v", payload)
	}
	verifyTarGzPayload(t, payload)
}

func buildTestSyncRequest(t *testing.T, baseURL string) driver.SyncRequest {
	t.Helper()
	mirror := addonmirror.New(nil)
	src := addonmirror.Source{Provider: registryv1.UpstreamProviderFactorio, Endpoint: baseURL, Format: registryv1.FormatServerPackage}
	return driver.SyncRequest{
		Runtime:  stubRuntime{},
		Mirror:   mirror,
		Source:   src,
		Artifact: &registryv1.Artifact{Metadata: metav1.ObjectMeta{Name: "art-factorio"}, Spec: registryv1.ArtifactSpec{Package: "factorio", Version: "latest"}},
		Upstream: &registryv1.Upstream{Provider: registryv1.UpstreamProviderFactorio, Endpoint: baseURL},
		TmpDir:   t.TempDir(),
	}
}

func verifyTarGzPayload(t *testing.T, payload *driver.BuiltPayload) {
	t.Helper()
	raw, err := os.ReadFile(payload.LocalPath)
	if err != nil {
		t.Fatalf("read payload: %v", err)
	}
	sum := sha256.Sum256(raw)
	if int64(len(raw)) != payload.SizeBytes || hex.EncodeToString(sum[:]) != payload.SHA256Hex {
		t.Fatalf("size/sha mismatch: size=%d/%d sha=%s/%s", len(raw), payload.SizeBytes, hex.EncodeToString(sum[:]), payload.SHA256Hex)
	}
	gz, err := gzip.NewReader(io.NopCloser(mustOpen(t, payload.LocalPath)))
	if err != nil {
		t.Fatalf("open gzip: %v", err)
	}
	defer func() { _ = gz.Close() }()
	tr := tar.NewReader(gz)
	hdr, err := tr.Next()
	if err != nil || hdr.Name != "factorio/bin/x64/factorio" {
		t.Fatalf("unexpected tar header: hdr=%+v err=%v", hdr, err)
	}
}

func mustOpen(t *testing.T, p string) *os.File {
	t.Helper()
	f, err := os.Open(p)
	if err != nil {
		t.Fatalf("open %s: %v", p, err)
	}
	t.Cleanup(func() { _ = f.Close() })
	return f
}

func TestFactorioSyncRejectsTruncatedAndOversizedStreams(t *testing.T) {
	tarXZ, err := base64.StdEncoding.DecodeString(minimalTarXZBase64)
	if err != nil {
		t.Fatalf("decode fixture: %v", err)
	}
	dst := filepath.Join(t.TempDir(), "truncated.tar.gz")
	if _, _, err := transcodeXZStreamToGzipWithLimit(bytes.NewReader(tarXZ), dst, "https://example.invalid/f.tar.xz", nil, int64(len(tarXZ)+100), maxFactorioDecompressedBytes); err == nil || !strings.Contains(err.Error(), "truncated") {
		t.Fatalf("expected truncated stream error, got %v", err)
	}
	dst2 := filepath.Join(t.TempDir(), "oversized.tar.gz")
	if _, _, err := transcodeXZStreamToGzipWithLimit(bytes.NewReader(tarXZ), dst2, "https://example.invalid/f.tar.xz", nil, int64(len(tarXZ)), 128); err == nil || !strings.Contains(err.Error(), "exceeded") {
		t.Fatalf("expected size limit exceeded error, got %v", err)
	}
}
