package registryworker

import (
	"context"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"testing"

	registryv1 "github.com/smartcat999/game-panel-cloud/pkg/apis/registry/v1"
	"github.com/smartcat999/game-panel-cloud/pkg/config"
	"github.com/smartcat999/game-panel-cloud/pkg/infra/addonmirror"
	"github.com/smartcat999/game-panel-cloud/pkg/registryworker/driver"
)

func TestDownloadHTTPPayloadInjectsFactorioAuthAtRuntimeAndRedactsLogs(t *testing.T) {
	var gotUser, gotToken string
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		gotUser = r.URL.Query().Get("username")
		gotToken = r.URL.Query().Get("token")
		_, _ = w.Write([]byte("zip-bytes"))
	}))
	defer srv.Close()

	svc, _ := addonmirror.NewForRegistry(nil, config.RegistryConfig{}, addonmirror.RegistryParams{
		Provider: registryv1.UpstreamProviderFactorioMods,
		Endpoint: srv.URL,
		Format:   registryv1.FormatFactorioMod,
		APIKey:   "engineer:super-secret-token",
	})
	w := &Worker{cfg: &config.Config{}}
	rel := &addonmirror.ResolvedRelease{
		Package:       "bobinserters",
		Version:       "3.0.0",
		DownloadURL:   srv.URL + "/download/bobinserters/abc123",
		FileName:      "bobinserters_3.0.0.zip",
		ArchiveFormat: registryv1.ArchiveFormatZip,
	}
	art := &registryv1.Artifact{Spec: registryv1.ArtifactSpec{Package: "bobinserters", Version: "3.0.0"}}

	rep := &captureReporter{}
	payload, err := w.DownloadHTTPPayload(context.Background(), rep, svc, art, rel, t.TempDir())
	if err != nil {
		t.Fatalf("DownloadHTTPPayload failed: %v", err)
	}
	if gotUser != "engineer" || gotToken != "super-secret-token" {
		t.Fatalf("expected runtime auth query injection, got user=%q token=%q", gotUser, gotToken)
	}
	if data, err := os.ReadFile(payload.LocalPath); err != nil || string(data) != "zip-bytes" {
		t.Fatalf("unexpected downloaded payload: %q err=%v", string(data), err)
	}
	for _, line := range rep.lines {
		if strings.Contains(line, "super-secret-token") {
			t.Fatalf("secret leaked into download log: %q", line)
		}
	}
}

func TestSyncReporterRedactScrubsSecrets(t *testing.T) {
	rep := newSyncReporter(context.Background(), nil, &registryv1.Artifact{})
	rep.SetSecrets("steam-pass-999", "factorio-tok-888")
	got := rep.Redact("failed login with steam-pass-999 and factorio-tok-888")
	if strings.Contains(got, "steam-pass-999") || strings.Contains(got, "factorio-tok-888") {
		t.Fatalf("expected secrets redacted, got %q", got)
	}
	if got != "failed login with [REDACTED] and [REDACTED]" {
		t.Fatalf("unexpected redacted string: %q", got)
	}
}

func TestResolveUploadURL(t *testing.T) {
	got, err := resolveUploadURL("http://127.0.0.1:8080", "/_s3/gamepanel-backups/blobs/sha256/ab/cd?partNumber=1&uploadId=u1")
	if err != nil {
		t.Fatalf("resolve relative /_s3 url failed: %v", err)
	}
	want := "http://127.0.0.1:8080/_s3/gamepanel-backups/blobs/sha256/ab/cd?partNumber=1&uploadId=u1"
	if got != want {
		t.Fatalf("got %q, want %q", got, want)
	}
	abs := "https://s3.example.com/bucket/key?X-Amz-Signature=abc"
	if gotAbs, err := resolveUploadURL("http://127.0.0.1:8080", abs); err != nil || gotAbs != abs {
		t.Fatalf("expected absolute url passthrough, got %q err=%v", gotAbs, err)
	}
	if _, err := resolveUploadURL("", "/_s3/bucket/key"); err == nil {
		t.Fatalf("expected error when base url is empty for relative path")
	}
}

type captureReporter struct {
	lines []string
}

func (*captureReporter) ResetLogs()            {}
func (c *captureReporter) LogLine(line string) { c.lines = append(c.lines, line) }
func (c *captureReporter) Logf(format string, args ...any) {
	c.lines = append(c.lines, fmt.Sprintf(format, args...))
}
func (*captureReporter) Stage(registryv1.ArtifactSyncStage, int32, string)                         {}
func (*captureReporter) Transfer(registryv1.ArtifactSyncStage, int32, int64, int64, int64, string) {}

var _ driver.Reporter = (*captureReporter)(nil)
