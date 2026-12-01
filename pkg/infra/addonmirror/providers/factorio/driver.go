package factorio

import (
	"context"
	"fmt"
	"net/url"
	"path/filepath"
	"slices"
	"strings"

	"github.com/smartcat999/game-panel-cloud/pkg/infra/addonmirror/driver"
)

const defaultEndpoint = "https://factorio.com"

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
	pkg := driver.FirstNonEmpty(req.Package, "factorio")
	v := strings.TrimSpace(req.Version)
	if explicitURL := strings.TrimSpace(req.SourceURL); explicitURL != "" {
		ver := driver.FirstNonEmpty(v, "custom")
		return &driver.ResolvedRelease{
			Package: pkg, Version: ver, Build: explicitURL, DownloadURL: explicitURL,
			FileName: safeDownloadFileName(explicitURL, ver), ArchiveFormat: driver.ArchiveFormatTarGz,
			TargetPath: ".", UpstreamURL: defaultEndpoint,
		}, nil
	}
	var err error
	v, err = d.resolveVersion(ctx, rt, src, req, base, v)
	if err != nil {
		return nil, err
	}
	return &driver.ResolvedRelease{
		Package: pkg, Version: v, Build: "factorio-" + v,
		DownloadURL:   fmt.Sprintf("%s/get-download/%s/headless/linux64", base, url.PathEscape(v)),
		FileName:      fmt.Sprintf("factorio-headless-%s.tar.gz", filepath.Base(v)),
		ArchiveFormat: driver.ArchiveFormatTarGz, TargetPath: ".", UpstreamURL: defaultEndpoint,
	}, nil
}

func (d *factorioDriver) resolveVersion(ctx context.Context, rt driver.Runtime, src driver.Source, req driver.ResolveReleaseRequest, base, v string) (string, error) {
	if v == "" || driver.IsLatestAlias(v) {
		return resolveLatestVersion(ctx, rt, base)
	}
	if req.StrictVersion {
		vers, err := d.ListServerVersions(ctx, rt, src, req.Package)
		if err != nil {
			return "", err
		}
		if !slices.Contains(vers, v) {
			return "", fmt.Errorf("%w: factorio version %q not found", driver.ErrNotFound, v)
		}
	}
	return v, nil
}

func safeDownloadFileName(rawURL, ver string) string {
	fname := filepath.Base(strings.Split(rawURL, "?")[0])
	if fname != "" && fname != "." && fname != "/" {
		return fname
	}
	return fmt.Sprintf("factorio-headless-%s.tar.gz", filepath.Base(ver))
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

func resolveLatestVersion(ctx context.Context, rt driver.Runtime, base string) (string, error) {
	rel, err := fetchLatestReleases(ctx, rt, base)
	if err != nil {
		return "", err
	}
	if v := strings.TrimSpace(rel.Stable.Headless); v != "" {
		return v, nil
	}
	if v := strings.TrimSpace(rel.Experimental.Headless); v != "" {
		return v, nil
	}
	return "", fmt.Errorf("%w: factorio latest-releases returned empty headless version", driver.ErrNotFound)
}
