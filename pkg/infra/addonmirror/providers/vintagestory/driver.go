package vintagestory

import (
	"context"
	"fmt"
	"path/filepath"
	"slices"
	"strings"

	"github.com/smartcat999/game-panel-cloud/pkg/infra/addonmirror/driver"
)

const (
	defaultEndpoint = "https://api.vintagestory.at"
	upstreamHubURL  = "https://www.vintagestory.at"
)

func init() {
	drv := &vintageStoryDriver{}
	driver.Register(driver.ProviderVintageStory, func() driver.Driver { return drv })
	driver.RegisterHTTPSubDriver(httpAdapter{d: drv})
}

type vintageStoryDriver struct {
	driver.BaseDriver
}

type releaseAsset struct {
	Filename string `json:"filename"`
	MD5      string `json:"md5"`
	URLs     struct {
		CDN   string `json:"cdn"`
		Local string `json:"local"`
	} `json:"urls"`
	Latest int `json:"latest"`
}

type versionEntry struct {
	LinuxServer releaseAsset `json:"linuxserver"`
}

func (d *vintageStoryDriver) Name() string { return driver.ProviderVintageStory }

func (d *vintageStoryDriver) Capabilities(driver.Source) driver.Capabilities {
	return driver.Capabilities{ServerPackages: true}
}

func (d *vintageStoryDriver) Match(endpoint, pkgName string) bool {
	lowEnd := strings.ToLower(strings.TrimSpace(endpoint))
	lowPkg := strings.ToLower(strings.TrimSpace(pkgName))
	return strings.Contains(lowEnd, "vintagestory.at") ||
		lowPkg == "vintagestory" ||
		lowPkg == "vintage-story"
}

func (d *vintageStoryDriver) ListServerVersions(ctx context.Context, rt driver.Runtime, src driver.Source, _ string) ([]string, error) {
	catalog, err := fetchStableCatalog(ctx, rt, src.Endpoint)
	if err != nil {
		return nil, err
	}
	return sortedLinuxVersions(catalog)
}

func (d *vintageStoryDriver) ResolveRelease(ctx context.Context, rt driver.Runtime, src driver.Source, req driver.ResolveReleaseRequest) (*driver.ResolvedRelease, error) {
	return resolveRelease(ctx, rt, src.Endpoint, req)
}

type httpAdapter struct {
	d *vintageStoryDriver
}

func (a httpAdapter) Name() string               { return a.d.Name() }
func (a httpAdapter) Match(end, pkg string) bool { return a.d.Match(end, pkg) }
func (a httpAdapter) ListServerVersions(ctx context.Context, rt driver.Runtime, end, _ string) ([]string, error) {
	return a.d.ListServerVersions(ctx, rt, driver.Source{Endpoint: end}, "")
}
func (a httpAdapter) ResolveRelease(ctx context.Context, rt driver.Runtime, end, pkg, ver string) (*driver.ResolvedRelease, error) {
	return resolveRelease(ctx, rt, end, driver.ResolveReleaseRequest{Package: pkg, Version: ver})
}

func resolveRelease(ctx context.Context, rt driver.Runtime, endpoint string, req driver.ResolveReleaseRequest) (*driver.ResolvedRelease, error) {
	pkg := driver.FirstNonEmpty(req.Package, "vintagestory")
	if srcURL := strings.TrimSpace(req.SourceURL); strings.HasPrefix(srcURL, "http://") || strings.HasPrefix(srcURL, "https://") {
		ver := driver.FirstNonEmpty(strings.TrimSpace(req.Version), "custom")
		fname := safeFileName(srcURL, ver)
		return buildRelease(pkg, ver, "", srcURL, nil, fname), nil
	}
	catalog, err := fetchStableCatalog(ctx, rt, endpoint)
	if err != nil {
		return nil, err
	}
	ver, entry, err := pickRelease(catalog, req.Version, req.StrictVersion)
	if err != nil {
		return nil, err
	}
	dlURL, fallbacks := assetURLs(entry.LinuxServer)
	if dlURL == "" {
		return nil, fmt.Errorf("%w: vintagestory %s has no linuxserver download URL", driver.ErrNotFound, ver)
	}
	fname := driver.FirstNonEmpty(filepath.Base(strings.TrimSpace(entry.LinuxServer.Filename)), fmt.Sprintf("vs_server_linux-x64_%s.tar.gz", ver))
	return buildRelease(pkg, ver, entry.LinuxServer.MD5, dlURL, fallbacks, fname), nil
}

func fetchStableCatalog(ctx context.Context, rt driver.Runtime, endpoint string) (map[string]versionEntry, error) {
	base := normalizeEndpoint(endpoint)
	var catalog map[string]versionEntry
	if err := rt.DoGetJSON(ctx, base+"/stable.json", &catalog); err != nil {
		return nil, err
	}
	return catalog, nil
}

func sortedLinuxVersions(catalog map[string]versionEntry) ([]string, error) {
	var vers []string
	for ver, item := range catalog {
		if dl, _ := assetURLs(item.LinuxServer); dl != "" {
			vers = append(vers, strings.TrimSpace(ver))
		}
	}
	slices.SortFunc(vers, driver.CompareSemanticDesc)
	if len(vers) == 0 {
		return nil, fmt.Errorf("%w: vintagestory catalog returned zero linuxserver releases", driver.ErrNotFound)
	}
	return vers, nil
}

func pickRelease(catalog map[string]versionEntry, requested string, strict bool) (string, versionEntry, error) {
	v := strings.TrimSpace(requested)
	if v == "" || driver.IsLatestAlias(v) {
		return pickLatestRelease(catalog)
	}
	if entry, ok := catalog[v]; ok {
		return v, entry, nil
	}
	if !strict {
		if latestVer, entry, err := pickLatestRelease(catalog); err == nil {
			return latestVer, entry, nil
		}
	}
	return "", versionEntry{}, fmt.Errorf("%w: vintagestory version %q not found", driver.ErrNotFound, v)
}

func pickLatestRelease(catalog map[string]versionEntry) (string, versionEntry, error) {
	for ver, entry := range catalog {
		if entry.LinuxServer.Latest == 1 {
			if dl, _ := assetURLs(entry.LinuxServer); dl != "" {
				return ver, entry, nil
			}
		}
	}
	vers, err := sortedLinuxVersions(catalog)
	if err != nil {
		return "", versionEntry{}, err
	}
	return vers[0], catalog[vers[0]], nil
}

func assetURLs(a releaseAsset) (string, []string) {
	cdn := strings.TrimSpace(a.URLs.CDN)
	local := strings.TrimSpace(a.URLs.Local)
	if cdn != "" && local != "" && cdn != local {
		return cdn, []string{local}
	}
	return driver.FirstNonEmpty(cdn, local), nil
}

func normalizeEndpoint(raw string) string {
	trimmed := strings.TrimRight(strings.TrimSpace(raw), "/")
	if trimmed == "" {
		return defaultEndpoint
	}
	return trimmed
}

func safeFileName(rawURL, ver string) string {
	fname := filepath.Base(strings.Split(rawURL, "?")[0])
	if fname != "" && fname != "." && fname != "/" {
		return fname
	}
	return fmt.Sprintf("vs_server_linux-x64_%s.tar.gz", filepath.Base(ver))
}

func buildRelease(pkg, ver, md5, dlURL string, fallbacks []string, fname string) *driver.ResolvedRelease {
	return &driver.ResolvedRelease{
		Package:              pkg,
		Version:              ver,
		Build:                driver.FirstNonEmpty(strings.TrimSpace(md5), "vintagestory-"+ver),
		DownloadURL:          dlURL,
		FallbackDownloadURLs: fallbacks,
		FileName:             fname,
		ArchiveFormat:        driver.ArchiveFormatTarGz,
		TargetPath:           ".",
		UpstreamURL:          upstreamHubURL,
	}
}
