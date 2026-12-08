package openttd

import (
	"context"
	"fmt"
	"net/url"
	"strings"

	"gopkg.in/yaml.v3"

	"github.com/smartcat999/game-panel-cloud/pkg/infra/addonmirror/driver"
)

const upstreamHomeURL = "https://www.openttd.org/downloads/openttd-releases/latest"

type latestYAML struct {
	Latest []struct {
		Version string `yaml:"version"`
		Name    string `yaml:"name"`
	} `yaml:"latest"`
}

type releaseManifestYAML struct {
	Version string `yaml:"version"`
	Files   []struct {
		ID     string `yaml:"id"`
		MD5Sum string `yaml:"md5sum"`
	} `yaml:"files"`
}

func init() {
	driver.Register(driver.ProviderOpenTTD, func() driver.Driver { return &openTTDDriver{} })
}

type openTTDDriver struct {
	driver.BaseDriver
}

func (*openTTDDriver) Name() string { return driver.ProviderOpenTTD }

func (*openTTDDriver) Capabilities(driver.Source) driver.Capabilities {
	return driver.Capabilities{ServerPackages: true}
}

func (*openTTDDriver) ListServerVersions(ctx context.Context, rt driver.Runtime, src driver.Source, _ string) ([]string, error) {
	base := normalizeBase(src.Endpoint)
	raw, err := rt.DoGetBytes(ctx, base+"/openttd-releases/latest.yaml")
	if err != nil {
		return nil, err
	}
	var doc latestYAML
	if err := yaml.Unmarshal(raw, &doc); err != nil {
		return nil, fmt.Errorf("parse OpenTTD latest.yaml: %w", err)
	}
	var stable, others []string
	for _, item := range doc.Latest {
		v := strings.TrimSpace(item.Version)
		if v == "" {
			continue
		}
		if strings.EqualFold(strings.TrimSpace(item.Name), "stable") {
			stable = append(stable, v)
		} else {
			others = append(others, v)
		}
	}
	vers := driver.DedupeTrimmed(append(stable, others...))
	if len(vers) == 0 {
		return nil, driver.ErrNotFound
	}
	return vers, nil
}

func (d *openTTDDriver) ResolveRelease(ctx context.Context, rt driver.Runtime, src driver.Source, req driver.ResolveReleaseRequest) (*driver.ResolvedRelease, error) {
	base := normalizeBase(src.Endpoint)
	ver := strings.TrimSpace(req.Version)
	if ver == "" || driver.IsLatestAlias(ver) {
		vers, err := d.ListServerVersions(ctx, rt, src, req.Package)
		if err != nil {
			return nil, err
		}
		ver = vers[0]
	}
	fileID, md5 := resolveLinuxArchive(ctx, rt, base, ver)
	dlURL := fmt.Sprintf("%s/openttd-releases/%s/%s", base, url.PathEscape(ver), url.PathEscape(fileID))
	return &driver.ResolvedRelease{
		Package:       driver.FirstNonEmpty(req.Package, "openttd"),
		Version:       ver,
		Build:         driver.FirstNonEmpty(md5, "openttd-"+ver),
		DownloadURL:   dlURL,
		FileName:      fmt.Sprintf("openttd-server-%s.tar.gz", ver),
		ArchiveFormat: driver.ArchiveFormatTarGz,
		TargetPath:    ".",
		UpstreamURL:   upstreamHomeURL,
	}, nil
}

func resolveLinuxArchive(ctx context.Context, rt driver.Runtime, base, ver string) (string, string) {
	fallback := fmt.Sprintf("openttd-%s-linux-generic-amd64.tar.xz", ver)
	raw, err := rt.DoGetBytes(ctx, fmt.Sprintf("%s/openttd-releases/%s/manifest.yaml", base, url.PathEscape(ver)))
	if err != nil {
		return fallback, ""
	}
	var mf releaseManifestYAML
	if err := yaml.Unmarshal(raw, &mf); err != nil {
		return fallback, ""
	}
	for _, f := range mf.Files {
		id := strings.TrimSpace(f.ID)
		if strings.Contains(id, "linux-generic-amd64") && strings.HasSuffix(id, ".tar.xz") {
			return id, strings.TrimSpace(f.MD5Sum)
		}
	}
	return fallback, ""
}

func normalizeBase(raw string) string {
	ep := strings.TrimRight(strings.TrimSpace(raw), "/")
	if ep == "" {
		return driver.DefaultOpenTTDCDNBaseURL
	}
	return ep
}
