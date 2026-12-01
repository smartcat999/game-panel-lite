package vintagestory

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"net/url"
	"slices"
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

func newMockVintageServer(t *testing.T) *httptest.Server {
	t.Helper()
	return httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/stable.json" {
			http.NotFound(w, r)
			return
		}
		_ = json.NewEncoder(w).Encode(map[string]any{
			"1.22.7": map[string]any{
				"linuxserver": map[string]any{
					"filename": "vs_server_linux-x64_1.22.7.tar.gz",
					"md5":      "3031212903b1c283084d5fe0cda6bce6",
					"latest":   1,
					"urls": map[string]string{
						"cdn":   "https://cdn.vintagestory.at/gamefiles/stable/vs_server_linux-x64_1.22.7.tar.gz",
						"local": "https://account.vintagestory.at/files/stable/vs_server_linux-x64_1.22.7.tar.gz",
					},
				},
			},
			"1.22.6": map[string]any{
				"linuxserver": map[string]any{
					"filename": "vs_server_linux-x64_1.22.6.tar.gz",
					"md5":      "abcdef123456",
					"latest":   0,
					"urls": map[string]string{
						"cdn": "https://cdn.vintagestory.at/gamefiles/stable/vs_server_linux-x64_1.22.6.tar.gz",
					},
				},
			},
		})
	}))
}

func TestVintageStoryListAndResolve(t *testing.T) {
	srv := newMockVintageServer(t)
	defer srv.Close()
	d := &vintageStoryDriver{}
	src := driver.Source{Provider: driver.ProviderVintageStory, Endpoint: srv.URL, Format: driver.FormatServerPackage}

	vers, err := d.ListServerVersions(context.Background(), stubRuntime{}, src, "vintagestory")
	if err != nil {
		t.Fatalf("ListServerVersions failed: %v", err)
	}
	if !slices.Equal(vers, []string{"1.22.7", "1.22.6"}) {
		t.Fatalf("unexpected versions: %v", vers)
	}

	latestRel, err := d.ResolveRelease(context.Background(), stubRuntime{}, src, driver.ResolveReleaseRequest{
		Package: "vintagestory",
		Version: "latest",
	})
	if err != nil {
		t.Fatalf("ResolveRelease latest failed: %v", err)
	}
	if latestRel.Version != "1.22.7" || latestRel.Build != "3031212903b1c283084d5fe0cda6bce6" || len(latestRel.FallbackDownloadURLs) != 1 {
		t.Fatalf("unexpected latest release: %+v", latestRel)
	}

	pinnedRel, err := d.ResolveRelease(context.Background(), stubRuntime{}, src, driver.ResolveReleaseRequest{
		Package:       "vintagestory",
		Version:       "1.22.6",
		StrictVersion: true,
	})
	if err != nil {
		t.Fatalf("ResolveRelease pinned failed: %v", err)
	}
	if pinnedRel.Version != "1.22.6" || pinnedRel.ArchiveFormat != driver.ArchiveFormatTarGz {
		t.Fatalf("unexpected pinned release: %+v", pinnedRel)
	}

	sub, ok := driver.LookupHTTPSubDriver("https://api.vintagestory.at", "vintagestory")
	if !ok || sub.Name() != driver.ProviderVintageStory {
		t.Fatalf("expected HTTP sub-driver match, got %v %v", ok, sub)
	}
}
