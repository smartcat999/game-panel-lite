package cs16plugins

import (
	"context"
	"fmt"
	"net/url"
	"strings"
	"time"

	"github.com/smartcat999/game-panel-cloud/pkg/infra/addonmirror/driver"
)

type ghRelease struct {
	TagName     string    `json:"tag_name"`
	Draft       bool      `json:"draft"`
	Prerelease  bool      `json:"prerelease"`
	PublishedAt string    `json:"published_at"`
	HTMLURL     string    `json:"html_url"`
	Body        string    `json:"body"`
	Assets      []ghAsset `json:"assets"`
}

type ghAsset struct {
	Name               string `json:"name"`
	Size               int64  `json:"size"`
	BrowserDownloadURL string `json:"browser_download_url"`
}

func githubAPIBase(src driver.Source) string {
	ep := strings.TrimRight(strings.TrimSpace(src.Endpoint), "/")
	if ep == "" {
		return driver.DefaultGitHubAPIBaseURL
	}
	return ep
}

func githubHeaders(src driver.Source) map[string]string {
	h := map[string]string{
		"Accept":               "application/vnd.github+json",
		"X-GitHub-Api-Version": "2022-11-28",
	}
	if key := strings.TrimSpace(src.APIKey); key != "" {
		h["Authorization"] = "Bearer " + key
	}
	return h
}

func detailPlugin(ctx context.Context, rt driver.Runtime, src driver.Source, rawID string) (*driver.Item, error) {
	if c, ok := findCurated(rawID); ok && c.AMXXVariant != "" {
		return detailAMXModX(ctx, rt, c)
	}
	owner, repo, ok := parseGitHubSlug(rawID)
	if !ok {
		return nil, driver.ErrNotFound
	}
	canonical := toCanonicalPackageID(owner, repo)
	rels, err := fetchGitHubReleases(ctx, rt, src, owner, repo)
	if err != nil || len(rels) == 0 {
		if c, found := findCurated(canonical); found {
			it := curatedBaseItem(c)
			return &it, nil
		}
		return nil, driver.ErrNotFound
	}
	item := buildGitHubItem(canonical, owner, repo, rels)
	return &item, nil
}

func detailAMXModX(ctx context.Context, rt driver.Runtime, c curatedPlugin) (*driver.Item, error) {
	ver, dlURL, fileName, err := fetchLatestAMXModX(ctx, rt, c.AMXXVariant)
	it := curatedBaseItem(c)
	if err != nil {
		return &it, nil
	}
	it.LatestVersion = ver
	it.AvailableVersions = []string{ver}
	it.FileName = fileName
	it.FileURL = dlURL
	return &it, nil
}

func fetchLatestAMXModX(ctx context.Context, rt driver.Runtime, variant string) (ver, dlURL, fileName string, err error) {
	pointer := fmt.Sprintf("%s/amxmodx-latest-%s-linux", driver.DefaultAMXModXBaseURL, variant)
	body, err := rt.DoGetBytes(ctx, pointer)
	if err != nil {
		return "", "", "", err
	}
	fileName = strings.TrimSpace(string(body))
	if fileName == "" || !strings.HasSuffix(fileName, ".tar.gz") {
		return "", "", "", fmt.Errorf("unexpected amxmodx latest file %q", fileName)
	}
	ver = fileName
	if m := amxxVerRe.FindStringSubmatch(fileName); len(m) == 2 {
		ver = m[1]
	}
	return ver, fmt.Sprintf("%s/%s", driver.DefaultAMXModXBaseURL, fileName), fileName, nil
}

func fetchGitHubReleases(ctx context.Context, rt driver.Runtime, src driver.Source, owner, repo string) ([]ghRelease, error) {
	base := githubAPIBase(src)
	ck := driver.CacheHashKey("cs16p:ghrel", base+"|"+owner+"/"+repo)
	var cached []ghRelease
	if rt.GetCachedJSON(ctx, ck, &cached) && len(cached) > 0 {
		return cached, nil
	}
	endpoint := fmt.Sprintf("%s/repos/%s/%s/releases?per_page=10", base, url.PathEscape(owner), url.PathEscape(repo))
	var raw []ghRelease
	if err := rt.DoGetJSONWithHeaders(ctx, endpoint, githubHeaders(src), &raw); err != nil {
		return nil, err
	}
	out := make([]ghRelease, 0, len(raw))
	for _, r := range raw {
		if r.Draft || strings.TrimSpace(r.TagName) == "" {
			continue
		}
		if _, _, ok := pickPluginAsset(r.Assets); ok {
			out = append(out, r)
		}
	}
	if len(out) > 0 {
		rt.SetCachedJSON(ctx, ck, out)
	}
	return out, nil
}

func buildGitHubItem(id, owner, repo string, rels []ghRelease) driver.Item {
	var item driver.Item
	if c, found := findCurated(id); found {
		item = curatedBaseItem(c)
	} else {
		srcURL := fmt.Sprintf("https://github.com/%s/%s", owner, repo)
		item = driver.Item{
			ID: id, Title: repo, Author: owner,
			IconURL: driver.GitHubAvatarURL(owner), SourceURL: srcURL, UpstreamURL: srcURL,
		}
	}
	var versions []string
	for _, r := range rels {
		asset, _, ok := pickPluginAsset(r.Assets)
		if !ok {
			continue
		}
		versions = append(versions, r.TagName)
		if item.LatestVersion == "" {
			item.LatestVersion = r.TagName
			item.UpdatedAt = r.PublishedAt
			item.FileName = asset.Name
			item.FileURL = asset.BrowserDownloadURL
		}
	}
	item.AvailableVersions = versions
	return item
}

func pickPluginAsset(assets []ghAsset) (ghAsset, string, bool) {
	bestScore := -1
	var best ghAsset
	var bestFmt string
	for _, a := range assets {
		score, format := scoreCS16Asset(a.Name)
		if score > bestScore {
			bestScore, best, bestFmt = score, a, format
		}
	}
	return best, bestFmt, bestScore >= 0
}

func scoreCS16Asset(name string) (int, string) {
	low := strings.ToLower(strings.TrimSpace(name))
	if strings.HasSuffix(low, ".asc") || strings.HasSuffix(low, ".sig") || strings.HasSuffix(low, ".sha256") ||
		strings.Contains(low, "-dbg-") || strings.Contains(low, "extras") || strings.HasSuffix(low, ".exe") {
		return -1, ""
	}
	format := ""
	switch {
	case strings.HasSuffix(low, ".tar.gz") || strings.HasSuffix(low, ".tgz"):
		format = driver.ArchiveFormatTarGz
	case strings.HasSuffix(low, ".tar.xz"):
		format = driver.ArchiveFormatTarGz // transcoded by registryworker/providers/cs16
	case strings.HasSuffix(low, ".zip"):
		format = driver.ArchiveFormatZip
	default:
		return -1, ""
	}
	score := 10
	if strings.Contains(low, "linux") {
		score += 40
	}
	if strings.Contains(low, "windows") || strings.Contains(low, "win32") || strings.Contains(low, "macos") {
		score -= 25
	}
	if strings.Contains(low, "bin") {
		score += 10
	}
	return score, format
}

func resolveRelease(ctx context.Context, rt driver.Runtime, src driver.Source, req driver.ResolveReleaseRequest) (*driver.ResolvedRelease, error) {
	if c, ok := findCurated(req.Package); ok && c.AMXXVariant != "" {
		ver, dlURL, fileName, err := fetchLatestAMXModX(ctx, rt, c.AMXXVariant)
		if err != nil {
			return nil, fmt.Errorf("resolve amxmodx %q: %w", c.ID, err)
		}
		return &driver.ResolvedRelease{
			Package: c.ID, Version: ver, Build: ver,
			DownloadURL: dlURL, FileName: fileName,
			ArchiveFormat: driver.ArchiveFormatTarGz, TargetPath: "cstrike/addons",
			UpstreamURL:  "https://www.amxmodx.org/downloads-new.php",
			Dependencies: append([]driver.Dependency(nil), c.Dependencies...),
		}, nil
	}
	return resolveGitHubRelease(ctx, rt, src, req)
}

func resolveGitHubRelease(ctx context.Context, rt driver.Runtime, src driver.Source, req driver.ResolveReleaseRequest) (*driver.ResolvedRelease, error) {
	owner, repo, ok := parseGitHubSlug(req.Package)
	if !ok {
		return nil, driver.ErrNotFound
	}
	rels, err := fetchGitHubReleases(ctx, rt, src, owner, repo)
	if err != nil || len(rels) == 0 {
		return nil, fmt.Errorf("cs16 plugin %q has no downloadable release: %w", req.Package, err)
	}
	chosen := rels[0]
	want := strings.TrimSpace(req.Version)
	if want != "" && !strings.EqualFold(want, "latest") && !strings.EqualFold(want, "stable") {
		for _, r := range rels {
			if strings.EqualFold(r.TagName, want) {
				chosen = r
				break
			}
		}
	}
	asset, format, found := pickPluginAsset(chosen.Assets)
	if !found {
		return nil, driver.ErrNotFound
	}
	canon := toCanonicalPackageID(owner, repo)
	var deps []driver.Dependency
	if c, ok := findCurated(canon); ok {
		deps = append([]driver.Dependency(nil), c.Dependencies...)
	}
	var pubAt *time.Time
	if parsed, pErr := time.Parse(time.RFC3339, strings.TrimSpace(chosen.PublishedAt)); pErr == nil {
		pubAt = &parsed
	}
	return &driver.ResolvedRelease{
		Package: canon, Version: chosen.TagName, Build: chosen.TagName,
		DownloadURL: asset.BrowserDownloadURL, FileName: asset.Name,
		ArchiveFormat: format, TargetPath: "cstrike/addons",
		PublishedAt: pubAt, UpstreamURL: fmt.Sprintf("https://github.com/%s/%s", owner, repo),
		Dependencies: deps, Changelog: chosen.Body,
	}, nil
}
