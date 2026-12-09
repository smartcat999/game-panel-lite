package factoriomods

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"net/url"
	"slices"
	"strings"
	"testing"

	"github.com/smartcat999/game-panel-cloud/pkg/infra/addonmirror/driver"
)

type stubRuntime struct {
	auth string
}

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
func (s stubRuntime) FactorioModsAuth() string                                    { return s.auth }
func (stubRuntime) SteamEndpoint(driver.Source) string                            { return "" }
func (stubRuntime) ModrinthEndpoint(driver.Source) string                         { return "" }

func newMockFactorioModsServer(t *testing.T) *httptest.Server {
	t.Helper()
	return httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/api/mods":
			_ = json.NewEncoder(w).Encode(map[string]any{
				"results": []map[string]any{
					{
						"name": "bobinserters", "title": "Bob's Adjustable Inserters", "owner": "Bobingabout",
						"summary": "Configurable inserter angles", "category": "logistics", "downloads_count": 5000000,
						"thumbnail": "/assets/bob.thumb.png",
						"latest_release": map[string]any{
							"download_url": "/download/bobinserters/abc123",
							"file_name":    "bobinserters_3.0.0.zip",
							"version":      "3.0.0",
							"sha1":         "deadbeef",
							"released_at":  "2026-06-29T10:06:50Z",
							"info_json":    map[string]any{"factorio_version": "2.1"},
						},
					},
					{
						"name": "bottleneck", "title": "Bottleneck", "owner": "troels",
						"summary": "Show status lights", "category": "helper-mods", "downloads_count": 3000000,
						"latest_release": map[string]any{
							"download_url": "/download/bottleneck/def456",
							"file_name":    "Bottleneck_0.11.7.zip",
							"version":      "0.11.7",
							"info_json":    map[string]any{"factorio_version": "1.1"},
						},
					},
				},
			})
		case "/api/mods/bobinserters/full":
			_ = json.NewEncoder(w).Encode(map[string]any{
				"name": "bobinserters", "title": "Bob's Adjustable Inserters", "owner": "Bobingabout",
				"summary": "Configurable inserter angles", "description": "Full markdown", "changelog": "v3.0.0",
				"category": "logistics", "downloads_count": 5000000, "thumbnail": "/assets/bob.thumb.png",
				"releases": []map[string]any{
					{
						"download_url": "/download/bobinserters/abc123",
						"file_name":    "bobinserters_3.0.0.zip",
						"version":      "3.0.0",
						"sha1":         "deadbeef",
						"released_at":  "2026-06-29T10:06:50Z",
						"info_json": map[string]any{
							"factorio_version": "2.1",
							"dependencies":     []string{"base >= 2.1.0", "flib >= 0.15.0", "? optional-mod"},
						},
					},
				},
			})
		default:
			http.NotFound(w, r)
		}
	}))
}

func TestFactorioModsSearchDetailAndResolveRelease(t *testing.T) {
	srv := newMockFactorioModsServer(t)
	defer srv.Close()

	d := &factorioModsDriver{}
	toks := d.ParseTokens("https://mods.factorio.com/mod/bobinserters, flib")
	if !slices.Equal(toks, []string{"bobinserters", "flib"}) {
		t.Fatalf("unexpected tokens: %v", toks)
	}

	src := driver.Source{Provider: driver.ProviderFactorioMods, Endpoint: srv.URL, Format: driver.FormatFactorioMod}
	res, err := d.Search(context.Background(), stubRuntime{}, src, driver.SearchParams{Query: "bob", GameVersion: "2.1.25", Page: 1, Limit: 10})
	if err != nil || !res.Configured || len(res.Items) != 1 || res.Items[0].ID != "bobinserters" {
		t.Fatalf("unexpected search result: %+v err=%v", res, err)
	}
	if res.Items[0].IconURL != "https://assets-mod.factorio.com/assets/bob.thumb.png" {
		t.Fatalf("unexpected iconUrl: %q", res.Items[0].IconURL)
	}

	det, err := d.Detail(context.Background(), stubRuntime{}, src, "bobinserters", "")
	if err != nil || len(det.Dependencies) != 1 || det.Dependencies[0].ID != "flib" {
		t.Fatalf("unexpected detail: %+v err=%v", det, err)
	}

	if _, err := d.ResolveRelease(context.Background(), stubRuntime{}, src, driver.ResolveReleaseRequest{Package: "bobinserters"}); !errors.Is(err, driver.ErrFactorioAuthMissing) {
		t.Fatalf("expected ErrFactorioAuthMissing, got %v", err)
	}

	rel, err := d.ResolveRelease(context.Background(), stubRuntime{auth: "engineer:secret-tok"}, src, driver.ResolveReleaseRequest{Package: "bobinserters", Version: "latest"})
	if err != nil {
		t.Fatalf("ResolveRelease failed: %v", err)
	}
	if rel.ArchiveFormat != driver.ArchiveFormatZip || rel.FileName != "bobinserters_3.0.0.zip" {
		t.Fatalf("unexpected resolved release: %+v", rel)
	}
	if strings.Contains(rel.DownloadURL, "secret-tok") || strings.Contains(rel.DownloadURL, "engineer") {
		t.Fatalf("credentials must not be embedded in DownloadURL: %q", rel.DownloadURL)
	}
	if strings.Contains(rel.UpstreamURL, "secret-tok") {
		t.Fatalf("token leaked into UpstreamURL: %q", rel.UpstreamURL)
	}
}

func TestFactorioModsAuthenticateDownload(t *testing.T) {
	d := &factorioModsDriver{}
	src := driver.Source{Provider: driver.ProviderFactorioMods, Endpoint: "https://mods.factorio.com", Format: driver.FormatFactorioMod}

	req, err := http.NewRequest(http.MethodGet, "https://mods.factorio.com/download/bobinserters/abc123", nil)
	if err != nil {
		t.Fatalf("new request: %v", err)
	}
	if err := d.AuthenticateDownload(stubRuntime{auth: "engineer:secret-tok"}, src, req); err != nil {
		t.Fatalf("AuthenticateDownload failed: %v", err)
	}
	if got := req.URL.Query(); got.Get("username") != "engineer" || got.Get("token") != "secret-tok" {
		t.Fatalf("expected runtime credentials on request query, got %v", got)
	}

	otherReq, _ := http.NewRequest(http.MethodGet, "https://evil.example/download/mod.zip", nil)
	if err := d.AuthenticateDownload(stubRuntime{auth: "engineer:secret-tok"}, src, otherReq); err != nil {
		t.Fatalf("AuthenticateDownload other host error: %v", err)
	}
	if otherReq.URL.RawQuery != "" {
		t.Fatalf("credentials leaked to unrelated host: %q", otherReq.URL.String())
	}
}
