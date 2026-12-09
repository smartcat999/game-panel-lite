package mindustrymods

import (
	"context"
	"fmt"
	"net/url"
	"regexp"
	"sort"
	"strings"

	"github.com/smartcat999/game-panel-cloud/pkg/infra/addonmirror/driver"
)

var (
	ghURLRe     = regexp.MustCompile(`(?i)github\.com/([A-Za-z0-9._-]+)/([A-Za-z0-9._-]+)`)
	ghSlugRe    = regexp.MustCompile(`^([A-Za-z0-9._-]+)/([A-Za-z0-9._-]+)$`)
	colorTagRe  = regexp.MustCompile(`\[(?:#[0-9a-fA-F]{3,8}|[a-zA-Z0-9_-]{0,16})\]`)
	verUnsafeRe = regexp.MustCompile(`[^A-Za-z0-9._+-]+`)
)

func init() {
	driver.Register(driver.ProviderMindustryMods, func() driver.Driver { return &modsDriver{} })
}

type modsDriver struct {
	driver.BaseDriver
}

type indexEntry struct {
	Repo           string `json:"repo"`
	InternalName   string `json:"internalName"`
	Name           string `json:"name"`
	Author         string `json:"author"`
	LastUpdated    string `json:"lastUpdated"`
	Stars          int64  `json:"stars"`
	Version        string `json:"version"`
	MinGameVersion string `json:"minGameVersion"`
	HasIcon        bool   `json:"hasIcon"`
	HasScripts     bool   `json:"hasScripts"`
	HasJava        bool   `json:"hasJava"`
	Hidden         bool   `json:"hidden"`
	Description    string `json:"description"`
}

type ghRelease struct {
	TagName     string    `json:"tag_name"`
	Draft       bool      `json:"draft"`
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

func (*modsDriver) Name() string { return driver.ProviderMindustryMods }

func (*modsDriver) Capabilities(src driver.Source) driver.Capabilities {
	isCatalog := src.Format != driver.FormatServerPackage
	return driver.Capabilities{Catalog: isCatalog}
}

func (*modsDriver) ParseTokens(raw string) []string {
	var out []string
	add := func(tok string) {
		if tok != "" && !driver.ContainsString(out, tok) {
			out = append(out, tok)
		}
	}
	for _, m := range ghURLRe.FindAllStringSubmatch(raw, -1) {
		add(canonicalID(m[1], strings.TrimSuffix(m[2], ".git")))
	}
	for _, tok := range driver.SplitPlainTokens(raw, normalizeToken) {
		add(tok)
	}
	return out
}

func (d *modsDriver) Search(ctx context.Context, rt driver.Runtime, src driver.Source, params driver.SearchParams) (*driver.Result, error) {
	entries, err := fetchIndex(ctx, rt, src)
	if err != nil {
		return nil, err
	}
	q := strings.ToLower(strings.TrimSpace(params.Query))
	filtered := filterEntries(entries, q)
	sortEntries(filtered, params.Sort)
	page, limit := normalizePage(params.Page, params.Limit)
	start := (page - 1) * limit
	if start >= len(filtered) {
		return &driver.Result{Configured: true, Total: len(filtered)}, nil
	}
	base := indexBase(src.Endpoint)
	items := make([]driver.Item, 0, min(limit, len(filtered)-start))
	for _, e := range filtered[start:min(start+limit, len(filtered))] {
		items = append(items, entryToItem(e, base))
	}
	return &driver.Result{Configured: true, Total: len(filtered), Items: items}, nil
}

func (d *modsDriver) Detail(ctx context.Context, rt driver.Runtime, src driver.Source, id, _ string) (*driver.Item, error) {
	entries, err := fetchIndex(ctx, rt, src)
	if err != nil {
		return nil, err
	}
	entry, ok := findEntry(entries, id)
	if !ok {
		return nil, driver.ErrNotFound
	}
	item := entryToItem(entry, indexBase(src.Endpoint))
	return &item, nil
}

func (d *modsDriver) Resolve(ctx context.Context, rt driver.Runtime, src driver.Source, tokens []string, _ string) ([]driver.Item, error) {
	entries, err := fetchIndex(ctx, rt, src)
	if err != nil {
		return nil, err
	}
	base := indexBase(src.Endpoint)
	out := make([]driver.Item, 0, len(tokens))
	for _, tok := range tokens {
		if e, ok := findEntry(entries, tok); ok {
			out = append(out, entryToItem(e, base))
		}
	}
	return out, nil
}

func (d *modsDriver) ResolveLatestVersions(ctx context.Context, rt driver.Runtime, src driver.Source, pkgIDs []string) (map[string]string, error) {
	items, err := d.Resolve(ctx, rt, src, pkgIDs, "")
	if err != nil {
		return nil, err
	}
	out := make(map[string]string, len(items))
	for _, it := range items {
		if it.ID != "" && it.LatestVersion != "" {
			out[it.ID] = it.LatestVersion
		}
	}
	return out, nil
}

func (d *modsDriver) ResolveRelease(ctx context.Context, rt driver.Runtime, src driver.Source, req driver.ResolveReleaseRequest) (*driver.ResolvedRelease, error) {
	if src.Format == driver.FormatServerPackage {
		return nil, driver.ErrUnsupportedSource
	}
	entries, _ := fetchIndex(ctx, rt, src)
	entry, found := findEntry(entries, req.Package)
	owner, repo, ok := parseOwnerRepo(req.Package, entry.Repo)
	if !ok {
		return nil, driver.ErrNotFound
	}
	canonID := canonicalID(owner, repo)
	var item *driver.Item
	if found {
		it := entryToItem(entry, indexBase(src.Endpoint))
		item = &it
	}
	if rel := resolveGitHubRelease(ctx, rt, src, owner, repo, canonID, req.Version, entry.HasJava, item); rel != nil {
		return rel, nil
	}
	return resolveSourceZipFallback(ctx, rt, src, owner, repo, canonID, req.Version, entry, item), nil
}

func fetchIndex(ctx context.Context, rt driver.Runtime, src driver.Source) ([]indexEntry, error) {
	u := indexBase(src.Endpoint) + "/mods.json"
	ck := driver.CacheHashKey("mindustrymods:index", u)
	var cached []indexEntry
	if rt.GetCachedJSON(ctx, ck, &cached) && len(cached) > 0 {
		return cached, nil
	}
	var entries []indexEntry
	if err := rt.DoGetJSON(ctx, u, &entries); err != nil {
		return nil, err
	}
	rt.SetCachedJSON(ctx, ck, entries)
	return entries, nil
}

func resolveGitHubRelease(ctx context.Context, rt driver.Runtime, src driver.Source, owner, repo, canonID, reqVer string, preferJar bool, item *driver.Item) *driver.ResolvedRelease {
	var rels []ghRelease
	apiURL := fmt.Sprintf("%s/repos/%s/%s/releases?per_page=15", githubAPIBase(src.Endpoint), url.PathEscape(owner), url.PathEscape(repo))
	if err := rt.DoGetJSON(ctx, apiURL, &rels); err != nil || len(rels) == 0 {
		return nil
	}
	wantLatest := driver.IsLatestAlias(reqVer)
	trimmed := strings.TrimSpace(reqVer)
	wantSanitized := sanitizeVersion(trimmed)
	for _, r := range rels {
		if r.Draft {
			continue
		}
		rawTag := strings.TrimSpace(r.TagName)
		cleanTag := sanitizeVersion(rawTag)
		if !wantLatest && !strings.EqualFold(rawTag, trimmed) && (wantSanitized == "" || !strings.EqualFold(cleanTag, wantSanitized)) {
			continue
		}
		asset, ok := pickModAsset(r.Assets, preferJar)
		if !ok {
			continue
		}
		ver := driver.FirstNonEmpty(cleanTag, wantSanitized, "latest")
		return &driver.ResolvedRelease{
			Package: canonID, Version: ver, Build: ver + "/" + asset.Name,
			DownloadURL: asset.BrowserDownloadURL, FileName: asset.Name,
			ArchiveFormat: driver.ArchiveFormatRaw, SizeBytes: asset.Size,
			PublishedAt: driver.ParseRFC3339Ptr(r.PublishedAt),
			Changelog:   strings.TrimSpace(r.Body),
			UpstreamURL: driver.FirstNonEmpty(strings.TrimSpace(r.HTMLURL), "https://github.com/"+owner+"/"+repo),
			Item:        item,
		}
	}
	return nil
}

func resolveSourceZipFallback(ctx context.Context, rt driver.Runtime, src driver.Source, owner, repo, canonID, reqVer string, entry indexEntry, item *driver.Item) *driver.ResolvedRelease {
	branch := "master"
	var info struct {
		DefaultBranch string `json:"default_branch"`
	}
	infoURL := fmt.Sprintf("%s/repos/%s/%s", githubAPIBase(src.Endpoint), url.PathEscape(owner), url.PathEscape(repo))
	if err := rt.DoGetJSON(ctx, infoURL, &info); err == nil && strings.TrimSpace(info.DefaultBranch) != "" {
		branch = strings.TrimSpace(info.DefaultBranch)
	}
	ver := driver.FirstNonEmpty(sanitizeVersion(entry.Version), sanitizeVersion(reqVer), branch)
	if driver.IsLatestAlias(ver) {
		ver = branch
	}
	dlURL := fmt.Sprintf("https://github.com/%s/%s/archive/refs/heads/%s.zip", owner, repo, url.PathEscape(branch))
	return &driver.ResolvedRelease{
		Package: canonID, Version: ver, Build: ver + "/" + branch + ".zip",
		DownloadURL: dlURL, FileName: repo + "-" + ver + ".zip",
		ArchiveFormat: driver.ArchiveFormatRaw,
		PublishedAt:   driver.ParseRFC3339Ptr(entry.LastUpdated),
		UpstreamURL:   "https://github.com/" + owner + "/" + repo,
		Item:          item,
	}
}

func pickModAsset(assets []ghAsset, preferJar bool) (ghAsset, bool) {
	var firstJar, firstZip ghAsset
	for _, a := range assets {
		low := strings.ToLower(strings.TrimSpace(a.Name))
		if a.BrowserDownloadURL == "" || strings.Contains(low, "desktop") || strings.Contains(low, "android") {
			continue
		}
		if strings.HasSuffix(low, ".jar") && firstJar.Name == "" {
			firstJar = a
		}
		if strings.HasSuffix(low, ".zip") && firstZip.Name == "" {
			firstZip = a
		}
	}
	if preferJar && firstJar.Name != "" {
		return firstJar, true
	}
	if firstZip.Name != "" {
		return firstZip, true
	}
	if firstJar.Name != "" {
		return firstJar, true
	}
	return ghAsset{}, false
}

func entryToItem(e indexEntry, base string) driver.Item {
	owner, repo, _ := parseOwnerRepo("", e.Repo)
	id := canonicalID(owner, repo)
	title := driver.FirstNonEmpty(stripColorTags(e.Name), repo, id)
	author := stripColorTags(strings.Split(strings.ReplaceAll(e.Author, "\r\n", "\n"), "\n")[0])
	desc := stripColorTags(e.Description)
	summary := firstLine(desc)
	ver := driver.FirstNonEmpty(sanitizeVersion(e.Version), "latest")
	iconURL := driver.GitHubAvatarURL(owner)
	if e.HasIcon && owner != "" && repo != "" {
		iconURL = base + "/icons/" + owner + "_" + repo
	}
	var tags []string
	if e.HasJava {
		tags = append(tags, "Java")
	}
	if e.HasScripts {
		tags = append(tags, "JS")
	}
	if strings.TrimSpace(e.MinGameVersion) != "" {
		tags = append(tags, "v"+strings.TrimSpace(e.MinGameVersion)+"+")
	}
	ghURL := "https://github.com/" + owner + "/" + repo
	return driver.Item{
		ID: id, Title: title, Summary: summary, Description: desc,
		Author: author, IconURL: iconURL, SourceURL: ghURL, UpstreamURL: ghURL,
		LatestVersion: ver, AvailableVersions: []string{ver},
		Downloads: e.Stars, UpdatedAt: strings.TrimSpace(e.LastUpdated), Tags: tags,
	}
}

func filterEntries(entries []indexEntry, q string) []indexEntry {
	out := make([]indexEntry, 0, len(entries))
	for _, e := range entries {
		if e.Hidden || strings.TrimSpace(e.Repo) == "" {
			continue
		}
		if q != "" && !matchesQuery(e, q) {
			continue
		}
		out = append(out, e)
	}
	return out
}

func matchesQuery(e indexEntry, q string) bool {
	hay := strings.ToLower(strings.Join([]string{e.Repo, e.InternalName, e.Name, e.Author, e.Description}, "\n"))
	return strings.Contains(hay, q)
}

func sortEntries(entries []indexEntry, sortMode string) {
	switch strings.ToLower(strings.TrimSpace(sortMode)) {
	case driver.SortUpdated, driver.SortNewest:
		sort.SliceStable(entries, func(i, j int) bool { return entries[i].LastUpdated > entries[j].LastUpdated })
	default:
		sort.SliceStable(entries, func(i, j int) bool {
			if entries[i].Stars != entries[j].Stars {
				return entries[i].Stars > entries[j].Stars
			}
			return entries[i].LastUpdated > entries[j].LastUpdated
		})
	}
}

func findEntry(entries []indexEntry, rawID string) (indexEntry, bool) {
	needle := strings.ToLower(strings.TrimSpace(rawID))
	for _, e := range entries {
		owner, repo, ok := parseOwnerRepo("", e.Repo)
		if !ok {
			continue
		}
		if strings.EqualFold(canonicalID(owner, repo), needle) ||
			strings.EqualFold(e.Repo, needle) ||
			strings.EqualFold(e.InternalName, needle) {
			return e, true
		}
	}
	return indexEntry{}, false
}

func normalizeToken(part string) (string, bool) {
	trimmed := strings.TrimSpace(part)
	if trimmed == "" {
		return "", false
	}
	if m := ghSlugRe.FindStringSubmatch(trimmed); len(m) == 3 {
		return canonicalID(m[1], strings.TrimSuffix(m[2], ".git")), true
	}
	return trimmed, true
}

func canonicalID(owner, repo string) string {
	return strings.ToLower(strings.TrimSpace(owner) + "__" + strings.TrimSpace(repo))
}

func parseOwnerRepo(pkgID, fallbackRepo string) (string, string, bool) {
	for _, cand := range []string{fallbackRepo, pkgID} {
		s := strings.TrimSpace(cand)
		if s == "" {
			continue
		}
		if o, r, ok := strings.Cut(s, "/"); ok && o != "" && r != "" {
			return o, strings.TrimSuffix(r, ".git"), true
		}
		if o, r, ok := strings.Cut(s, "__"); ok && o != "" && r != "" {
			return o, strings.TrimSuffix(r, ".git"), true
		}
	}
	return "", "", false
}

func indexBase(endpoint string) string {
	ep := strings.TrimRight(strings.TrimSpace(endpoint), "/")
	if ep == "" {
		return driver.DefaultMindustryModsBaseURL
	}
	return ep
}

func githubAPIBase(endpoint string) string {
	ep := strings.TrimRight(strings.TrimSpace(endpoint), "/")
	if ep != "" && (strings.HasPrefix(ep, "http://127.0.0.1") || strings.HasPrefix(ep, "http://localhost")) {
		return ep
	}
	return driver.DefaultGitHubAPIBaseURL
}

func stripColorTags(raw string) string {
	return strings.TrimSpace(colorTagRe.ReplaceAllString(raw, ""))
}

func sanitizeVersion(raw string) string {
	clean := stripColorTags(raw)
	clean = verUnsafeRe.ReplaceAllString(clean, "-")
	return strings.Trim(clean, "-")
}

func firstLine(s string) string {
	for _, ln := range strings.Split(strings.ReplaceAll(s, "\r\n", "\n"), "\n") {
		if t := strings.TrimSpace(ln); t != "" {
			if rs := []rune(t); len(rs) > 160 {
				return string(rs[:160])
			}
			return t
		}
	}
	return ""
}

func normalizePage(page, limit int) (int, int) {
	if page <= 0 {
		page = 1
	}
	if limit <= 0 {
		limit = 20
	}
	return page, limit
}
