package bedrock

import (
	"context"
	"fmt"
	"net/url"
	"path"
	"path/filepath"
	"regexp"
	"strings"

	"github.com/smartcat999/game-panel-cloud/pkg/infra/addonmirror/driver"
)

const (
	defaultEndpoint      = "https://net-secondary.web.minecraft-services.net"
	fallbackDownloadBase = "https://www.minecraft.net/bedrockdedicatedserver/bin-linux"
	upstreamHubURL       = "https://www.minecraft.net/en-us/download/server/bedrock"
)

var bedrockZipVersionRe = regexp.MustCompile(`bedrock-server-([0-9]+(?:\.[0-9]+)+)\.zip`)

func init() {
	drv := &bedrockDriver{}
	driver.Register(driver.ProviderBedrock, func() driver.Driver { return drv })
	driver.RegisterHTTPSubDriver(httpAdapter{d: drv})
}

type bedrockDriver struct {
	driver.BaseDriver
}

type downloadLinksResp struct {
	Result struct {
		Links []downloadLinkItem `json:"links"`
	} `json:"result"`
}

type downloadLinkItem struct {
	DownloadType string `json:"downloadType"`
	DownloadURL  string `json:"downloadUrl"`
}

func (d *bedrockDriver) Name() string { return driver.ProviderBedrock }

func (d *bedrockDriver) Capabilities(driver.Source) driver.Capabilities {
	return driver.Capabilities{ServerPackages: true}
}

func (d *bedrockDriver) Match(endpoint, pkgName string) bool {
	lowEnd := strings.ToLower(strings.TrimSpace(endpoint))
	lowPkg := strings.ToLower(strings.TrimSpace(pkgName))
	return strings.Contains(lowEnd, "minecraft-services.net") ||
		strings.Contains(lowEnd, "minecraft.net") ||
		lowPkg == "bedrock" ||
		lowPkg == "minecraft-bedrock"
}

func (d *bedrockDriver) ListServerVersions(ctx context.Context, rt driver.Runtime, src driver.Source, _ string) ([]string, error) {
	_, ver, err := fetchBedrockLinuxLink(ctx, rt, src.Endpoint)
	if err != nil {
		return nil, err
	}
	if ver == "" {
		return nil, fmt.Errorf("%w: could not parse minecraft bedrock server version", driver.ErrNotFound)
	}
	return []string{ver}, nil
}

func (d *bedrockDriver) ResolveRelease(ctx context.Context, rt driver.Runtime, src driver.Source, req driver.ResolveReleaseRequest) (*driver.ResolvedRelease, error) {
	return resolveRelease(ctx, rt, src.Endpoint, req)
}

type httpAdapter struct {
	d *bedrockDriver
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
	pkg := driver.FirstNonEmpty(req.Package, "bedrock")
	if srcURL := strings.TrimSpace(req.SourceURL); strings.HasPrefix(srcURL, "http://") || strings.HasPrefix(srcURL, "https://") {
		ver := strings.TrimSpace(req.Version)
		if ver == "" || driver.IsLatestAlias(ver) {
			if m := bedrockZipVersionRe.FindStringSubmatch(srcURL); len(m) == 2 {
				ver = m[1]
			} else {
				ver = "latest"
			}
		}
		fname := filepath.Base(strings.Split(srcURL, "?")[0])
		if fname == "" || fname == "." {
			fname = "bedrock-server-" + ver + ".zip"
		}
		return buildRelease(pkg, ver, srcURL, fname), nil
	}
	latestURL, latestVer, err := fetchBedrockLinuxLink(ctx, rt, endpoint)
	if err != nil {
		return nil, err
	}
	v := strings.TrimSpace(req.Version)
	if v == "" || driver.IsLatestAlias(v) || v == latestVer {
		ver := driver.FirstNonEmpty(latestVer, "latest")
		return buildRelease(pkg, ver, latestURL, filepath.Base(strings.Split(latestURL, "?")[0])), nil
	}
	fname := "bedrock-server-" + url.PathEscape(v) + ".zip"
	dlURL := buildPinnedURL(latestURL, fname)
	return buildRelease(pkg, v, dlURL, fname), nil
}

func fetchBedrockLinuxLink(ctx context.Context, rt driver.Runtime, endpoint string) (string, string, error) {
	base := normalizeEndpoint(endpoint)
	var resp downloadLinksResp
	if err := rt.DoGetJSON(ctx, base+"/api/v1.0/download/links", &resp); err != nil {
		return "", "", err
	}
	for _, item := range resp.Result.Links {
		if strings.EqualFold(strings.TrimSpace(item.DownloadType), "serverBedrockLinux") {
			dlURL := strings.TrimSpace(item.DownloadURL)
			if dlURL == "" {
				continue
			}
			ver := ""
			if m := bedrockZipVersionRe.FindStringSubmatch(dlURL); len(m) == 2 {
				ver = m[1]
			}
			return dlURL, ver, nil
		}
	}
	return "", "", fmt.Errorf("%w: serverBedrockLinux download link not found", driver.ErrNotFound)
}

func normalizeEndpoint(raw string) string {
	trimmed := strings.TrimRight(strings.TrimSpace(raw), "/")
	if trimmed == "" {
		return defaultEndpoint
	}
	return trimmed
}

func buildPinnedURL(latestURL, fname string) string {
	u, err := url.Parse(latestURL)
	if err != nil || u.Scheme == "" || u.Host == "" {
		return fallbackDownloadBase + "/" + fname
	}
	dir := path.Dir(u.Path)
	if dir == "" || dir == "." {
		u.Path = "/" + fname
	} else {
		u.Path = strings.TrimRight(dir, "/") + "/" + fname
	}
	return u.String()
}

func buildRelease(pkg, ver, dlURL, fname string) *driver.ResolvedRelease {
	return &driver.ResolvedRelease{
		Package:       pkg,
		Version:       ver,
		Build:         ver,
		DownloadURL:   dlURL,
		FileName:      fname,
		ArchiveFormat: driver.ArchiveFormatZip,
		TargetPath:    ".",
		UpstreamURL:   upstreamHubURL,
	}
}
