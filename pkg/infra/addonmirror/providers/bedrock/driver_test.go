package bedrock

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

func newMockBedrockServer(t *testing.T) *httptest.Server {
	t.Helper()
	return httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/api/v1.0/download/links" {
			http.NotFound(w, r)
			return
		}
		_ = json.NewEncoder(w).Encode(map[string]any{
			"result": map[string]any{
				"links": []map[string]string{
					{
						"downloadType": "serverBedrockWindows",
						"downloadUrl":  "https://www.minecraft.net/bedrockdedicatedserver/bin-win/bedrock-server-1.21.132.3.zip",
					},
					{
						"downloadType": "serverBedrockLinux",
						"downloadUrl":  "https://www.minecraft.net/bedrockdedicatedserver/bin-linux/bedrock-server-1.21.132.3.zip",
					},
				},
			},
		})
	}))
}

func TestBedrockListVersionsAndResolveRelease(t *testing.T) {
	srv := newMockBedrockServer(t)
	defer srv.Close()

	d := &bedrockDriver{}
	src := driver.Source{Provider: driver.ProviderBedrock, Endpoint: srv.URL, Format: driver.FormatServerPackage}
	vers, err := d.ListServerVersions(context.Background(), stubRuntime{}, src, "bedrock")
	if err != nil {
		t.Fatalf("ListServerVersions: %v", err)
	}
	if !slices.Equal(vers, []string{"1.21.132.3"}) {
		t.Fatalf("unexpected versions: %v", vers)
	}

	rel, err := d.ResolveRelease(context.Background(), stubRuntime{}, src, driver.ResolveReleaseRequest{Package: "bedrock", Version: "latest"})
	if err != nil {
		t.Fatalf("ResolveRelease(latest): %v", err)
	}
	if rel.Version != "1.21.132.3" || rel.ArchiveFormat != driver.ArchiveFormatZip || rel.TargetPath != "." ||
		rel.DownloadURL != "https://www.minecraft.net/bedrockdedicatedserver/bin-linux/bedrock-server-1.21.132.3.zip" {
		t.Fatalf("unexpected latest release: %+v", rel)
	}

	pinned, err := d.ResolveRelease(context.Background(), stubRuntime{}, src, driver.ResolveReleaseRequest{
		Package: "bedrock", Version: "1.21.50.10", StrictVersion: true,
	})
	if err != nil {
		t.Fatalf("ResolveRelease(pinned): %v", err)
	}
	if pinned.Version != "1.21.50.10" ||
		pinned.DownloadURL != "https://www.minecraft.net/bedrockdedicatedserver/bin-linux/bedrock-server-1.21.50.10.zip" {
		t.Fatalf("unexpected pinned release: %+v", pinned)
	}
}

func TestBedrockResolveSourceURLAndErrorPropagation(t *testing.T) {
	d := &bedrockDriver{}
	src := driver.Source{Provider: driver.ProviderBedrock, Endpoint: "http://127.0.0.1:1"}
	override, err := d.ResolveRelease(context.Background(), stubRuntime{}, src, driver.ResolveReleaseRequest{
		Package:   "bedrock",
		SourceURL: "https://cdn.example.invalid/custom/bedrock-server-1.21.99.1.zip",
	})
	if err != nil {
		t.Fatalf("ResolveRelease(SourceURL): %v", err)
	}
	if override.Version != "1.21.99.1" || override.ArchiveFormat != driver.ArchiveFormatZip {
		t.Fatalf("unexpected sourceURL override: %+v", override)
	}

	if _, err := d.ListServerVersions(context.Background(), stubRuntime{}, src, "bedrock"); err == nil {
		t.Fatalf("expected unreachable bedrock endpoint error")
	}

	sub, ok := driver.LookupHTTPSubDriver("https://net-secondary.web.minecraft-services.net", "bedrock")
	if !ok || sub.Name() != driver.ProviderBedrock {
		t.Fatalf("expected HTTP sub-driver match for bedrock, got ok=%v sub=%v", ok, sub)
	}
}
