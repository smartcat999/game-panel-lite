package factorio

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"net/url"
	"testing"

	"github.com/smartcat999/game-panel-cloud/pkg/infra/addonmirror/driver"
)

type stubRuntime struct{}

func (stubRuntime) DoGetJSON(ctx context.Context, endpoint string, dst any) error {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, endpoint, nil)
	if err != nil {
		return err
	}
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		return err
	}
	defer func() { _ = resp.Body.Close() }()
	return json.NewDecoder(resp.Body).Decode(dst)
}

func (stubRuntime) DoGetJSONWithHeaders(context.Context, string, map[string]string, any) error {
	return nil
}
func (stubRuntime) DoGetBytes(context.Context, string) ([]byte, error)            { return nil, nil }
func (stubRuntime) DoPostFormJSON(context.Context, string, url.Values, any) error { return nil }
func (stubRuntime) DoPostJSON(context.Context, string, any, any) error            { return nil }
func (stubRuntime) GetCachedJSON(context.Context, string, any) bool               { return false }
func (stubRuntime) SetCachedJSON(context.Context, string, any)                    {}
func (stubRuntime) SteamAPIKey() string                                           { return "" }
func (stubRuntime) ModIOAPIKey() string                                           { return "" }
func (stubRuntime) FactorioModsAuth() string                                      { return "" }
func (stubRuntime) SteamEndpoint(driver.Source) string                            { return "" }
func (stubRuntime) ModrinthEndpoint(driver.Source) string                         { return "" }

func TestFactorioResolveSourceURLAndEscaping(t *testing.T) {
	d := &factorioDriver{}
	src := driver.Source{Provider: driver.ProviderFactorio, Endpoint: "https://example.invalid"}
	rel, err := d.ResolveRelease(context.Background(), stubRuntime{}, src, driver.ResolveReleaseRequest{
		Package:   "factorio",
		Version:   "2.1.25",
		SourceURL: "https://cdn.example.com/custom-factorio.tar.gz?token=abc",
	})
	if err != nil {
		t.Fatalf("SourceURL resolve failed: %v", err)
	}
	if rel.DownloadURL != "https://cdn.example.com/custom-factorio.tar.gz?token=abc" || rel.FileName != "custom-factorio.tar.gz" {
		t.Fatalf("unexpected SourceURL release: %+v", rel)
	}
	esc, err := d.ResolveRelease(context.Background(), stubRuntime{}, src, driver.ResolveReleaseRequest{Version: "2.1.25/beta 1"})
	if err != nil {
		t.Fatalf("version escape resolve failed: %v", err)
	}
	if esc.DownloadURL != "https://example.invalid/get-download/2.1.25%2Fbeta%201/headless/linux64" {
		t.Fatalf("unexpected escaped URL: %s", esc.DownloadURL)
	}
}

func TestFactorioResolveErrorPropagationAndStrictVersion(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		_, _ = w.Write([]byte(`{"stable":{"headless":"2.1.25"}}`))
	}))
	defer srv.Close()

	d := &factorioDriver{}
	src := driver.Source{Provider: driver.ProviderFactorio, Endpoint: srv.URL}
	if _, err := d.ResolveRelease(context.Background(), stubRuntime{}, src, driver.ResolveReleaseRequest{Version: "9.9.9", StrictVersion: true}); !errors.Is(err, driver.ErrNotFound) {
		t.Fatalf("expected ErrNotFound for strict unknown version, got %v", err)
	}

	srv.Close()
	if _, err := d.ResolveRelease(context.Background(), stubRuntime{}, src, driver.ResolveReleaseRequest{Version: "latest"}); err == nil {
		t.Fatalf("expected error when latest-releases endpoint fails, got nil")
	}
}
