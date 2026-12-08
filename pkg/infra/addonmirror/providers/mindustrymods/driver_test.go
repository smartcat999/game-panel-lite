package mindustrymods

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strings"
	"testing"

	"github.com/smartcat999/game-panel-cloud/pkg/infra/addonmirror/driver"
)

type stubRuntime struct{}

func (stubRuntime) GetCachedJSON(context.Context, string, any) bool { return false }
func (stubRuntime) SetCachedJSON(context.Context, string, any)      {}
func (stubRuntime) SteamAPIKey() string                             { return "" }
func (stubRuntime) ModIOAPIKey() string                             { return "" }
func (stubRuntime) FactorioModsAuth() string                        { return "" }
func (stubRuntime) SteamEndpoint(driver.Source) string              { return "" }
func (stubRuntime) ModrinthEndpoint(driver.Source) string           { return "" }
func (stubRuntime) DoGetJSON(ctx context.Context, rawURL string, out any) error {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, rawURL, nil)
	if err != nil {
		return err
	}
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		return err
	}
	defer func() { _ = resp.Body.Close() }()
	return json.NewDecoder(resp.Body).Decode(out)
}
func (stubRuntime) DoGetJSONWithHeaders(ctx context.Context, rawURL string, _ map[string]string, out any) error {
	return (stubRuntime{}).DoGetJSON(ctx, rawURL, out)
}
func (stubRuntime) DoGetBytes(context.Context, string) ([]byte, error)            { return nil, nil }
func (stubRuntime) DoPostFormJSON(context.Context, string, url.Values, any) error { return nil }
func (stubRuntime) DoPostJSON(context.Context, string, any, any) error            { return nil }

func TestMindustryModsSearchAndRelease(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/mods.json":
			_, _ = w.Write([]byte(`[
				{"repo":"Anuken/ExampleJavaMod","internalName":"example-java","name":"[#88a4ff]Example Java","author":"[accent]Anuken","lastUpdated":"2026-12-01T00:00:00Z","stars":42,"version":"[blue]1.2 beta","minGameVersion":"160","hasIcon":true,"hasJava":true,"description":"Java mod"},
				{"repo":"PlayerOne/ContentMod","internalName":"content-mod","name":"Content Mod","author":"PlayerOne","lastUpdated":"2026-12-05T00:00:00Z","stars":10,"version":"0.5","hasIcon":false,"hasJava":false,"description":"JSON mod"},
				{"repo":"Hidden/Mod","name":"Hidden","hidden":true}
			]`))
		case "/repos/Anuken/ExampleJavaMod/releases":
			_, _ = w.Write([]byte(`[{"tag_name":"v1.2.0","published_at":"2026-12-01T00:00:00Z","assets":[{"name":"ExampleJava.jar","size":12345,"browser_download_url":"https://example.invalid/ExampleJava.jar"}]}]`))
		case "/repos/PlayerOne/ContentMod/releases":
			_, _ = w.Write([]byte(`[]`))
		case "/repos/PlayerOne/ContentMod":
			_, _ = w.Write([]byte(`{"default_branch":"main"}`))
		default:
			http.NotFound(w, r)
		}
	}))
	defer srv.Close()

	drv := &modsDriver{}
	src := driver.Source{Provider: driver.ProviderMindustryMods, Endpoint: srv.URL, Format: driver.FormatMindustryMod}
	res, err := drv.Search(context.Background(), stubRuntime{}, src, driver.SearchParams{Page: 1, Limit: 10})
	if err != nil || res.Total != 2 || len(res.Items) != 2 {
		t.Fatalf("Search unexpected: err=%v res=%+v", err, res)
	}
	if res.Items[0].Title != "Example Java" || res.Items[0].Author != "Anuken" || res.Items[0].LatestVersion != "1.2-beta" || !strings.HasSuffix(res.Items[0].IconURL, "/icons/Anuken_ExampleJavaMod") {
		t.Fatalf("unexpected first item: %+v", res.Items[0])
	}
	relJava, err := drv.ResolveRelease(context.Background(), stubRuntime{}, src, driver.ResolveReleaseRequest{Package: "anuken__examplejavamod", Version: "latest"})
	if err != nil || relJava.DownloadURL != "https://example.invalid/ExampleJava.jar" || relJava.ArchiveFormat != driver.ArchiveFormatRaw {
		t.Fatalf("ResolveRelease Java unexpected: err=%v rel=%+v", err, relJava)
	}
	relZip, err := drv.ResolveRelease(context.Background(), stubRuntime{}, src, driver.ResolveReleaseRequest{Package: "playerone__contentmod", Version: "latest"})
	if err != nil || !strings.HasSuffix(relZip.DownloadURL, "/archive/refs/heads/main.zip") || relZip.ArchiveFormat != driver.ArchiveFormatRaw {
		t.Fatalf("ResolveRelease zip fallback unexpected: err=%v rel=%+v", err, relZip)
	}
}
