package steam

import (
	"context"
	"encoding/json"
	"net/url"
	"strings"
	"testing"

	"github.com/smartcat999/game-panel-cloud/pkg/infra/addonmirror/driver"
)

type fakeKeylessRuntime struct {
	html     string
	postResp string
	gotURL   string
	cache    map[string][]byte
}

func (f *fakeKeylessRuntime) DoGetJSON(context.Context, string, any) error { return nil }
func (f *fakeKeylessRuntime) DoGetJSONWithHeaders(context.Context, string, map[string]string, any) error {
	return nil
}
func (f *fakeKeylessRuntime) DoGetBytes(_ context.Context, endpoint string) ([]byte, error) {
	f.gotURL = endpoint
	return []byte(f.html), nil
}
func (f *fakeKeylessRuntime) DoPostFormJSON(_ context.Context, _ string, _ url.Values, dst any) error {
	return json.Unmarshal([]byte(f.postResp), dst)
}
func (f *fakeKeylessRuntime) DoPostJSON(context.Context, string, any, any) error { return nil }
func (f *fakeKeylessRuntime) GetCachedJSON(_ context.Context, key string, dst any) bool {
	raw, ok := f.cache[key]
	if !ok {
		return false
	}
	return json.Unmarshal(raw, dst) == nil
}
func (f *fakeKeylessRuntime) SetCachedJSON(_ context.Context, key string, val any) {
	if f.cache == nil {
		f.cache = map[string][]byte{}
	}
	if raw, err := json.Marshal(val); err == nil {
		f.cache[key] = raw
	}
}
func (f *fakeKeylessRuntime) SteamAPIKey() string      { return "" }
func (f *fakeKeylessRuntime) ModIOAPIKey() string      { return "" }
func (f *fakeKeylessRuntime) FactorioModsAuth() string { return "" }
func (f *fakeKeylessRuntime) SteamEndpoint(driver.Source) string {
	return "https://api.steampowered.com"
}
func (f *fakeKeylessRuntime) ModrinthEndpoint(driver.Source) string { return "" }

func TestKeylessSteamSearchParsesSSRData(t *testing.T) {
	qd := `{"queries":[` +
		`{"queryKey":["PlayerLinkDetails","76561198000000001"],"state":{"data":{"public_data":{"persona_name":"StarAuthor"}}}},` +
		`{"queryKey":["workshop_browse",1],"state":{"data":{"current_page":1,"total_pages":5,"total_count":120,"results":[` +
		`{"publishedfileid":"666155465","creator":"76561198000000001","title":"Show Me (中文)","short_description":"[b]Info[/b] HUD","preview_url":"https://images.steamusercontent.com/a.jpg","subscriptions":987654,"time_updated":1700000000,"tags":[{"tag":"utility","display_name":"Utility"}]}` +
		`]}}}]}`
	root, _ := json.Marshal(map[string]any{"renderContext": map[string]any{"queryData": qd}})
	rt := &fakeKeylessRuntime{html: `<script id="valve-ssr-data">` + string(root) + `</script>`}

	drv := &steamDriver{}
	res, err := drv.Search(context.Background(), rt, driver.Source{SteamAppID: 322330}, driver.SearchParams{
		Query: "Show Me", Sort: driver.SortPopular, Page: 2, Limit: 10,
	})
	if err != nil {
		t.Fatalf("Search error: %v", err)
	}
	if !res.Configured || res.Total != 120 || len(res.Items) != 1 {
		t.Fatalf("unexpected result: %+v", res)
	}
	if res.Items[0].ID != "666155465" || res.Items[0].Author != "StarAuthor" || res.Items[0].Downloads != 987654 {
		t.Fatalf("unexpected item: %+v", res.Items[0])
	}
	if !strings.Contains(rt.gotURL, "browsesort=textsearch") || !strings.Contains(rt.gotURL, "p=2") {
		t.Fatalf("unexpected browse URL: %s", rt.gotURL)
	}
}

func TestKeylessSteamSearchFallsBackToLegacyIDs(t *testing.T) {
	rt := &fakeKeylessRuntime{
		html:     `<div data-publishedfileid="378160973"></div>`,
		postResp: `{"response":{"publishedfiledetails":[{"publishedfileid":"378160973","result":1,"consumer_app_id":322330,"title":"Global Positions","description":"Share map","subscriptions":500000,"time_updated":1700001234}]}}`,
	}
	drv := &steamDriver{}
	res, err := drv.Search(context.Background(), rt, driver.Source{SteamAppID: 322330}, driver.SearchParams{
		Sort: driver.SortUpdated, Page: 1, Limit: 5,
	})
	if err != nil {
		t.Fatalf("Search error: %v", err)
	}
	if !res.Configured || len(res.Items) != 1 || res.Items[0].Title != "Global Positions" {
		t.Fatalf("unexpected legacy fallback result: %+v", res)
	}
	if !strings.Contains(rt.gotURL, "browsesort=lastupdated") {
		t.Fatalf("expected lastupdated sort, got %s", rt.gotURL)
	}
}
