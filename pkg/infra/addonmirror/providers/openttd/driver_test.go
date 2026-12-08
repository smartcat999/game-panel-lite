package openttd

import (
	"context"
	"io"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strings"
	"testing"

	"github.com/smartcat999/game-panel-cloud/pkg/infra/addonmirror/driver"
)

type stubRuntime struct{}

func (stubRuntime) DoGetJSON(context.Context, string, any) error { return nil }
func (stubRuntime) DoGetJSONWithHeaders(context.Context, string, map[string]string, any) error {
	return nil
}
func (stubRuntime) DoGetBytes(ctx context.Context, endpoint string) ([]byte, error) {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, endpoint, nil)
	if err != nil {
		return nil, err
	}
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		return nil, err
	}
	defer func() { _ = resp.Body.Close() }()
	return io.ReadAll(resp.Body)
}
func (stubRuntime) DoPostFormJSON(context.Context, string, url.Values, any) error { return nil }
func (stubRuntime) DoPostJSON(context.Context, string, any, any) error            { return nil }
func (stubRuntime) GetCachedJSON(context.Context, string, any) bool               { return false }
func (stubRuntime) SetCachedJSON(context.Context, string, any)                    {}
func (stubRuntime) SteamAPIKey() string                                           { return "" }
func (stubRuntime) ModIOAPIKey() string                                           { return "" }
func (stubRuntime) FactorioModsAuth() string                                      { return "" }
func (stubRuntime) SteamEndpoint(driver.Source) string                            { return "" }
func (stubRuntime) ModrinthEndpoint(driver.Source) string                         { return "" }

func TestOpenTTDListAndResolve(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/openttd-releases/latest.yaml":
			_, _ = w.Write([]byte("latest:\n- version: 15.3\n  name: stable\n- version: 16.0-RC2\n  name: testing\n"))
		case "/openttd-releases/15.3/manifest.yaml":
			_, _ = w.Write([]byte("version: 15.3\nfiles:\n- id: openttd-15.3-linux-generic-amd64.tar.xz\n  md5sum: 11695ebecf769385791a1e5e64f08381\n"))
		default:
			http.NotFound(w, r)
		}
	}))
	defer srv.Close()

	drv := &openTTDDriver{}
	src := driver.Source{Provider: driver.ProviderOpenTTD, Endpoint: srv.URL, Format: driver.FormatServerPackage}
	vers, err := drv.ListServerVersions(context.Background(), stubRuntime{}, src, "openttd")
	if err != nil || len(vers) != 2 || vers[0] != "15.3" {
		t.Fatalf("unexpected versions: %v err=%v", vers, err)
	}
	rel, err := drv.ResolveRelease(context.Background(), stubRuntime{}, src, driver.ResolveReleaseRequest{Version: "latest"})
	if err != nil {
		t.Fatalf("ResolveRelease: %v", err)
	}
	if rel.Version != "15.3" || rel.Build != "11695ebecf769385791a1e5e64f08381" || !strings.HasSuffix(rel.DownloadURL, "openttd-15.3-linux-generic-amd64.tar.xz") {
		t.Fatalf("unexpected release: %+v", rel)
	}
}
