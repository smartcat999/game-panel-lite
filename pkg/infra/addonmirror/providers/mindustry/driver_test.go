package mindustry

import (
	"context"
	"encoding/json"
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

func TestMindustryListAndResolve(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/repos/Anuken/Mindustry/releases":
			_ = json.NewEncoder(w).Encode([]map[string]any{
				{"tag_name": "v160.8", "prerelease": false},
				{"tag_name": "v160.7", "prerelease": false},
			})
		case "/repos/Anuken/Mindustry/releases/latest":
			_ = json.NewEncoder(w).Encode(map[string]any{
				"tag_name": "v160.8",
				"html_url": "https://github.com/Anuken/Mindustry/releases/tag/v160.8",
				"assets": []map[string]any{
					{"name": "Mindustry.jar", "browser_download_url": "https://example.com/Mindustry.jar"},
					{"name": "server-release.jar", "browser_download_url": "https://example.com/server-release.jar"},
				},
			})
		default:
			http.NotFound(w, r)
		}
	}))
	defer srv.Close()

	drv := &mindustryDriver{}
	src := driver.Source{Provider: driver.ProviderMindustry, Endpoint: srv.URL, Format: driver.FormatServerPackage}
	vers, err := drv.ListServerVersions(context.Background(), stubRuntime{}, src, "mindustry")
	if err != nil || len(vers) != 2 || vers[0] != "v160.8" {
		t.Fatalf("unexpected versions: %v err=%v", vers, err)
	}
	rel, err := drv.ResolveRelease(context.Background(), stubRuntime{}, src, driver.ResolveReleaseRequest{Package: "mindustry", Version: "latest"})
	if err != nil {
		t.Fatalf("ResolveRelease: %v", err)
	}
	if rel.Version != "v160.8" || rel.FileName != "server-release.jar" || rel.DownloadURL != "https://example.com/server-release.jar" || rel.ArchiveFormat != driver.ArchiveFormatJar {
		t.Fatalf("unexpected release: %+v", rel)
	}
}
