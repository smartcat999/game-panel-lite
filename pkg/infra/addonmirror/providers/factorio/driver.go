package factorio

import (
	"context"
	"fmt"
	"slices"
	"strings"

	"github.com/smartcat999/game-panel-cloud/pkg/infra/addonmirror/driver"
)

const (
	defaultEndpoint        = "https://factorio.com"
	defaultFallbackVersion = "2.1.25"
)

func init() {
	driver.Register(driver.ProviderFactorio, func() driver.Driver { return &factorioDriver{} })
}

type factorioDriver struct {
	driver.BaseDriver
}

type releaseChannel struct {
	Headless string `json:"headless"`
}

type latestReleasesResp struct {
	Stable       releaseChannel `json:"stable"`
	Experimental releaseChannel `json:"experimental"`
}

func (d *factorioDriver) Name() string { return driver.ProviderFactorio }

func (d *factorioDriver) Capabilities(driver.Source) driver.Capabilities {
	return driver.Capabilities{ServerPackages: true}
}

func (d *factorioDriver) ListServerVersions(ctx context.Context, rt driver.Runtime, src driver.Source, _ string) ([]string, error) {
	rel, err := fetchLatestReleases(ctx, rt, src.Endpoint)
	if err != nil {
		return nil, err
	}
	seen := make(map[string]struct{})
	var vers []string
	for _, v := range []string{strings.TrimSpace(rel.Stable.Headless), strings.TrimSpace(rel.Experimental.Headless)} {
		if v == "" {
			continue
		}
		if _, dup := seen[v]; !dup {
			seen[v] = struct{}{}
			vers = append(vers, v)
		}
	}
	slices.SortFunc(vers, driver.CompareSemanticDesc)
	return vers, nil
}

func (d *factorioDriver) ResolveRelease(ctx context.Context, rt driver.Runtime, src driver.Source, req driver.ResolveReleaseRequest) (*driver.ResolvedRelease, error) {
	base := normalizeEndpoint(src.Endpoint)
	v := strings.TrimSpace(req.Version)
	if driver.IsLatestAlias(v) {
		v = resolveLatestVersion(ctx, rt, base)
	}
	fname := fmt.Sprintf("factorio-headless-%s.tar.gz", v)
	return &driver.ResolvedRelease{
		Package:       driver.FirstNonEmpty(req.Package, "factorio"),
		Version:       v,
		Build:         "factorio-" + v,
		DownloadURL:   base + "/get-download/" + v + "/headless/linux64",
		FileName:      fname,
		ArchiveFormat: driver.ArchiveFormatTarGz,
		TargetPath:    ".",
		UpstreamURL:   defaultEndpoint,
	}, nil
}

func normalizeEndpoint(endpoint string) string {
	base := strings.TrimRight(strings.TrimSpace(endpoint), "/")
	if base == "" {
		return defaultEndpoint
	}
	return base
}

func fetchLatestReleases(ctx context.Context, rt driver.Runtime, endpoint string) (*latestReleasesResp, error) {
	var resp latestReleasesResp
	if err := rt.DoGetJSON(ctx, normalizeEndpoint(endpoint)+"/api/latest-releases", &resp); err != nil {
		return nil, err
	}
	return &resp, nil
}

func resolveLatestVersion(ctx context.Context, rt driver.Runtime, base string) string {
	rel, err := fetchLatestReleases(ctx, rt, base)
	if err == nil {
		if v := strings.TrimSpace(rel.Stable.Headless); v != "" {
			return v
		}
		if v := strings.TrimSpace(rel.Experimental.Headless); v != "" {
			return v
		}
	}
	return defaultFallbackVersion
}
