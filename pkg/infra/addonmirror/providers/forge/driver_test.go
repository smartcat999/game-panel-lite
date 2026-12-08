package forge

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

func TestForgeListAndResolve(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		_ = json.NewEncoder(w).Encode(map[string]any{
			"promos": map[string]string{
				"1.12.2-recommended":  "14.23.5.2859",
				"1.20.1-recommended":  "47.4.0",
				"1.20.1-latest":       "47.4.3",
				"1.21.1-recommended":  "52.1.0",
				"1.21.11-recommended": "61.2.4",
				"26.3-recommended":    "66.1.11",
			},
		})
	}))
	defer srv.Close()

	drv := &forgeDriver{}
	src := driver.Source{Provider: driver.ProviderForge, Endpoint: srv.URL, Format: driver.FormatServerPackage}
	vers, err := drv.ListServerVersions(context.Background(), stubRuntime{}, src, "forge")
	if err != nil {
		t.Fatalf("ListServerVersions: %v", err)
	}
	if len(vers) != 4 || vers[0] != "26.3" || vers[3] != "1.20.1" {
		t.Fatalf("unexpected versions (expected legacy 1.12.2 excluded): %v", vers)
	}

	rel, err := drv.ResolveRelease(context.Background(), stubRuntime{}, src, driver.ResolveReleaseRequest{Version: "1.20.1"})
	if err != nil {
		t.Fatalf("ResolveRelease 1.20.1: %v", err)
	}
	if rel.Build != "1.20.1+47.4.0" || !strings.HasSuffix(rel.DownloadURL, "forge-1.20.1-47.4.0-installer.jar") {
		t.Fatalf("unexpected release: %+v", rel)
	}
}
