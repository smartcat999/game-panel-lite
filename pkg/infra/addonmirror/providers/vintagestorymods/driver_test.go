package vintagestorymods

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

func resetCatalogCache() {
	catalogMu.Lock()
	catalogCache = make(map[string]cachedCatalog)
	catalogMu.Unlock()
}

func newTestModDBServer(t *testing.T) *httptest.Server {
	t.Helper()
	return httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/api/mods":
			_ = json.NewEncoder(w).Encode(modsListResponse{
				StatusCode: "200",
				Mods: []modSummary{
					{
						ModID: 890, Name: "Carry On", Summary: "Carry chests", Author: "NerdScurvy",
						URLAlias: "carryon", ModIDStrs: []string{"carryon"}, Side: "both", Downloads: 1148893,
						Logo: "https://moddbcdn.vintagestory.at/carryon.png", Tags: []string{"QoL"}, LastReleased: "2026-10-14 14:48:50",
					},
					{
						ModID: 999, Name: "Client HUD", Summary: "Client only HUD", Author: "UI",
						URLAlias: "clienthud", ModIDStrs: []string{"clienthud"}, Side: "client", Downloads: 9999999,
					},
					{
						ModID: 322, Name: "Primitive Survival", Summary: "Fishing & traps", Author: "SpearAndFang",
						URLAlias: "primitivesurvival", ModIDStrs: []string{"primitivesurvival"}, Side: "server", Downloads: 1030125,
						Tags: []string{"Survival"}, LastReleased: "2026-09-19 18:58:54",
					},
				},
			})
		case "/api/mod/carryon", "/api/mod/890":
			_ = json.NewEncoder(w).Encode(modDetailResponse{
				StatusCode: "200",
				Mod: &modDetail{
					ModID: 890, Name: "Carry On", Text: "<p>Carry chests</p>", Author: "NerdScurvy",
					URLAlias: "carryon", LogoFile: "https://moddbcdn.vintagestory.at/carryon.png",
					Downloads: 1148893, Side: "both", Tags: []string{"QoL"},
					Releases: []modRelease{
						{
							ReleaseID: 61180, ModIDStr: "carryon", ModVersion: "2.0.0-rc.1",
							Filename: "CarryOn-1.22.0_v2.0.0-rc.1.zip",
							Mainfile: "https://moddbcdn.vintagestory.at/CarryOn_2.0.0.zip",
							Tags:     []string{"1.22.0", "1.22.7"}, Created: "2026-10-14 13:43:04",
						},
						{
							ReleaseID: 52086, ModIDStr: "carryon", ModVersion: "1.14.3",
							Filename: "CarryOn-1.21.0_v1.14.3.zip",
							Mainfile: "https://moddbcdn.vintagestory.at/CarryOn_1.14.3.zip",
							Tags:     []string{"1.21.0", "1.21.6"}, Created: "2026-08-07 10:22:05",
						},
					},
				},
			})
		case "/api/mod/clienthud":
			_ = json.NewEncoder(w).Encode(modDetailResponse{
				StatusCode: "200",
				Mod: &modDetail{
					ModID: 999, Name: "Client HUD", URLAlias: "clienthud", Side: "client",
					Releases: []modRelease{{ReleaseID: 1, ModIDStr: "clienthud", ModVersion: "1.0.0", Mainfile: "https://moddbcdn.vintagestory.at/hud.zip"}},
				},
			})
		default:
			http.NotFound(w, r)
		}
	}))
}

func TestSearchFiltersClientOnlyAndSorts(t *testing.T) {
	resetCatalogCache()
	srv := newTestModDBServer(t)
	defer srv.Close()

	drv := &vintageStoryModsDriver{}
	src := driver.Source{Provider: driver.ProviderVintageStoryMods, Endpoint: srv.URL, Format: driver.FormatVintageStoryMod}
	res, err := drv.Search(context.Background(), stubRuntime{}, src, driver.SearchParams{Page: 1, Limit: 10})
	if err != nil {
		t.Fatalf("Search failed: %v", err)
	}
	if !res.Configured || res.Total != 2 || len(res.Items) != 2 {
		t.Fatalf("expected 2 server-compatible mods (client-only filtered), got total=%d len=%d", res.Total, len(res.Items))
	}
	if res.Items[0].ID != "carryon" || res.Items[1].ID != "primitivesurvival" {
		t.Fatalf("unexpected order: %+v", res.Items)
	}
}

func TestResolveReleaseGameVersionAndClientSideRejection(t *testing.T) {
	resetCatalogCache()
	srv := newTestModDBServer(t)
	defer srv.Close()

	drv := &vintageStoryModsDriver{}
	src := driver.Source{Provider: driver.ProviderVintageStoryMods, Endpoint: srv.URL, Format: driver.FormatVintageStoryMod}

	rel, err := drv.ResolveRelease(context.Background(), stubRuntime{}, src, driver.ResolveReleaseRequest{
		Package: "carryon", Version: "latest", GameVersion: "1.21.6",
	})
	if err != nil {
		t.Fatalf("ResolveRelease 1.21.6 failed: %v", err)
	}
	if rel.Version != "1.14.3" || rel.TargetPath != "data/Mods" || rel.ArchiveFormat != driver.ArchiveFormatZip {
		t.Fatalf("unexpected release: %+v", rel)
	}

	_, err = drv.ResolveRelease(context.Background(), stubRuntime{}, src, driver.ResolveReleaseRequest{
		Package: "clienthud", Version: "latest",
	})
	if !errors.Is(err, driver.ErrInvalidRequest) {
		t.Fatalf("expected ErrInvalidRequest for client-only mod, got %v", err)
	}
}

func TestParseTokens(t *testing.T) {
	drv := &vintageStoryModsDriver{}
	got := drv.ParseTokens("https://mods.vintagestory.at/carryon, https://mods.vintagestory.at/show/mod/890, primitivesurvival")
	if len(got) != 3 || got[0] != "890" || got[1] != "carryon" || got[2] != "primitivesurvival" {
		t.Fatalf("unexpected parsed tokens: %v", got)
	}
}
