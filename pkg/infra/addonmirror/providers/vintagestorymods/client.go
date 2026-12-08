package vintagestorymods

import (
	"context"
	"fmt"
	"net/url"
	"slices"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/smartcat999/game-panel-cloud/pkg/infra/addonmirror/driver"
)

const (
	catalogCacheTTL      = 15 * time.Minute
	maxAvailableVersions = 25
	modDateLayout        = "2006-01-02 15:04:05"
)

var (
	catalogMu      sync.RWMutex
	catalogFetchMu sync.Mutex
	catalogCache   = make(map[string]cachedCatalog)
)

type cachedCatalog struct {
	expiresAt time.Time
	entries   []modSummary
}

type modsListResponse struct {
	StatusCode string       `json:"statuscode"`
	Mods       []modSummary `json:"mods"`
}

type modDetailResponse struct {
	StatusCode string     `json:"statuscode"`
	Mod        *modDetail `json:"mod"`
}

type modSummary struct {
	ModID          int      `json:"modid"`
	AssetID        int      `json:"assetid"`
	Downloads      int64    `json:"downloads"`
	Follows        int64    `json:"follows"`
	TrendingPoints int64    `json:"trendingpoints"`
	Comments       int64    `json:"comments"`
	Name           string   `json:"name"`
	Summary        string   `json:"summary"`
	ModIDStrs      []string `json:"modidstrs"`
	Author         string   `json:"author"`
	URLAlias       string   `json:"urlalias"`
	Side           string   `json:"side"`
	Type           string   `json:"type"`
	Logo           string   `json:"logo"`
	Tags           []string `json:"tags"`
	LastReleased   string   `json:"lastreleased"`
}

type modRelease struct {
	ReleaseID  int64    `json:"releaseid"`
	Mainfile   string   `json:"mainfile"`
	Filename   string   `json:"filename"`
	FileID     int64    `json:"fileid"`
	Downloads  int64    `json:"downloads"`
	Tags       []string `json:"tags"`
	ModIDStr   string   `json:"modidstr"`
	ModVersion string   `json:"modversion"`
	Created    string   `json:"created"`
	Changelog  string   `json:"changelog"`
}

type modScreenshot struct {
	Mainfile string `json:"mainfile"`
}

type modDetail struct {
	ModID        int             `json:"modid"`
	AssetID      int             `json:"assetid"`
	Name         string          `json:"name"`
	Text         string          `json:"text"`
	Author       string          `json:"author"`
	URLAlias     string          `json:"urlalias"`
	LogoFile     string          `json:"logofile"`
	LogoFileName string          `json:"logofilename"`
	Downloads    int64           `json:"downloads"`
	Follows      int64           `json:"follows"`
	Side         string          `json:"side"`
	Type         string          `json:"type"`
	LastReleased string          `json:"lastreleased"`
	LastModified string          `json:"lastmodified"`
	Tags         []string        `json:"tags"`
	Releases     []modRelease    `json:"releases"`
	Screenshots  []modScreenshot `json:"screenshots"`
}

func normalizeEndpoint(raw string) string {
	ep := strings.TrimRight(strings.TrimSpace(raw), "/")
	if ep == "" {
		return driver.DefaultVintageStoryModsBaseURL
	}
	return ep
}

func loadCatalog(ctx context.Context, rt driver.Runtime, base, query, sortMode string) ([]modSummary, error) {
	if entries, ok := readCachedCatalog(base); ok {
		return entries, nil
	}
	if q := strings.TrimSpace(query); q != "" {
		return queryRemoteMods(ctx, rt, base, q, sortMode)
	}
	catalogFetchMu.Lock()
	defer catalogFetchMu.Unlock()
	if entries, ok := readCachedCatalog(base); ok {
		return entries, nil
	}
	entries, err := queryRemoteMods(ctx, rt, base, "", driver.SortDownloads)
	if err != nil {
		return nil, err
	}
	catalogMu.Lock()
	catalogCache[base] = cachedCatalog{expiresAt: time.Now().Add(catalogCacheTTL), entries: entries}
	catalogMu.Unlock()
	return entries, nil
}

func readCachedCatalog(base string) ([]modSummary, bool) {
	catalogMu.RLock()
	cached, ok := catalogCache[base]
	catalogMu.RUnlock()
	if ok && time.Now().Before(cached.expiresAt) {
		return cached.entries, true
	}
	return nil, false
}

func queryRemoteMods(ctx context.Context, rt driver.Runtime, base, query, sortMode string) ([]modSummary, error) {
	q := url.Values{}
	q.Set("orderby", mapOrderBy(sortMode))
	q.Set("orderdirection", "desc")
	if trimmed := strings.TrimSpace(query); trimmed != "" {
		q.Set("text", trimmed)
	}
	var resp modsListResponse
	if err := rt.DoGetJSON(ctx, base+"/api/mods?"+q.Encode(), &resp); err != nil {
		return nil, err
	}
	return resp.Mods, nil
}

func mapOrderBy(sortMode string) string {
	switch sortMode {
	case driver.SortUpdated:
		return "lastreleased"
	case driver.SortNewest:
		return "asset.created"
	case driver.SortTrend:
		return "trendingpoints"
	case driver.SortTopRated:
		return "follows"
	default:
		return "downloads"
	}
}

func filterCatalog(entries []modSummary, query string) []modSummary {
	q := strings.ToLower(strings.TrimSpace(query))
	out := make([]modSummary, 0, min(len(entries), 512))
	for _, e := range entries {
		if isClientOnlySide(e.Side) {
			continue
		}
		if q != "" && !matchesQuery(e, q) {
			continue
		}
		out = append(out, e)
	}
	return out
}

func isClientOnlySide(side string) bool {
	return strings.EqualFold(strings.TrimSpace(side), "client")
}

func matchesQuery(e modSummary, q string) bool {
	if strings.Contains(strings.ToLower(e.Name), q) ||
		strings.Contains(strings.ToLower(e.Summary), q) ||
		strings.Contains(strings.ToLower(e.Author), q) ||
		strings.Contains(strings.ToLower(e.URLAlias), q) {
		return true
	}
	for _, idStr := range e.ModIDStrs {
		if strings.Contains(strings.ToLower(idStr), q) {
			return true
		}
	}
	return false
}

func sortCatalog(entries []modSummary, sortMode string) {
	slices.SortStableFunc(entries, func(a, b modSummary) int {
		if cmp := compareByMode(a, b, sortMode); cmp != 0 {
			return cmp
		}
		if a.Downloads != b.Downloads {
			if a.Downloads > b.Downloads {
				return -1
			}
			return 1
		}
		return strings.Compare(canonicalSummaryID(a), canonicalSummaryID(b))
	})
}

func compareByMode(a, b modSummary, sortMode string) int {
	switch sortMode {
	case driver.SortTopRated:
		return cmpInt64Desc(a.Follows, b.Follows)
	case driver.SortTrend:
		return cmpInt64Desc(a.TrendingPoints, b.TrendingPoints)
	case driver.SortUpdated, driver.SortNewest:
		return strings.Compare(b.LastReleased, a.LastReleased)
	default:
		return cmpInt64Desc(a.Downloads, b.Downloads)
	}
}

func cmpInt64Desc(a, b int64) int {
	if a > b {
		return -1
	}
	if a < b {
		return 1
	}
	return 0
}

func paginateCatalog(entries []modSummary, page, limit int) *driver.Result {
	lim := min(max(limit, 1), 30)
	p := max(page, 1)
	start := (p - 1) * lim
	if start >= len(entries) {
		return &driver.Result{Configured: true, Total: len(entries)}
	}
	end := min(start+lim, len(entries))
	items := make([]driver.Item, 0, end-start)
	for _, e := range entries[start:end] {
		items = append(items, buildSummaryItem(e))
	}
	return &driver.Result{Configured: true, Total: len(entries), Items: items}
}

func fetchModDetail(ctx context.Context, rt driver.Runtime, src driver.Source, id string) (*modDetail, error) {
	slug := strings.TrimSpace(id)
	if slug == "" {
		return nil, driver.ErrInvalidRequest
	}
	base := normalizeEndpoint(src.Endpoint)
	var resp modDetailResponse
	if err := rt.DoGetJSON(ctx, base+"/api/mod/"+url.PathEscape(slug), &resp); err != nil {
		return nil, err
	}
	if resp.Mod == nil || (resp.Mod.ModID == 0 && strings.TrimSpace(resp.Mod.Name) == "") {
		return nil, driver.ErrNotFound
	}
	return resp.Mod, nil
}

func canonicalSummaryID(e modSummary) string {
	for _, s := range e.ModIDStrs {
		if trimmed := strings.TrimSpace(s); trimmed != "" {
			return trimmed
		}
	}
	if alias := strings.TrimSpace(e.URLAlias); alias != "" {
		return alias
	}
	return strconv.Itoa(e.ModID)
}

func canonicalDetailID(m *modDetail) string {
	for _, rel := range m.Releases {
		if s := strings.TrimSpace(rel.ModIDStr); s != "" {
			return s
		}
	}
	if alias := strings.TrimSpace(m.URLAlias); alias != "" {
		return alias
	}
	return strconv.Itoa(m.ModID)
}

func buildSourceURL(alias string, modID int) string {
	if a := strings.TrimSpace(alias); a != "" {
		return fmt.Sprintf("%s/%s", driver.DefaultVintageStoryModsBaseURL, url.PathEscape(a))
	}
	return fmt.Sprintf("%s/show/mod/%d", driver.DefaultVintageStoryModsBaseURL, modID)
}

func buildSideTags(side string, tags []string) []string {
	var out []string
	switch strings.ToLower(strings.TrimSpace(side)) {
	case "server":
		out = append(out, "仅服务端")
	case "both":
		out = append(out, "服务端+客户端")
	case "client":
		out = append(out, "仅客户端")
	}
	for _, t := range tags {
		if trimmed := strings.TrimSpace(t); trimmed != "" && !driver.ContainsString(out, trimmed) {
			out = append(out, trimmed)
		}
	}
	return out
}

func buildSummaryItem(e modSummary) driver.Item {
	id := canonicalSummaryID(e)
	return driver.Item{
		ID:        id,
		Title:     driver.FirstNonEmpty(strings.TrimSpace(e.Name), id),
		Summary:   strings.TrimSpace(e.Summary),
		Author:    strings.TrimSpace(e.Author),
		IconURL:   strings.TrimSpace(e.Logo),
		SourceURL: buildSourceURL(e.URLAlias, e.ModID),
		Downloads: e.Downloads,
		UpdatedAt: strings.TrimSpace(e.LastReleased),
		Tags:      buildSideTags(e.Side, e.Tags),
	}
}

func buildDetailItem(m *modDetail, gameVersion string) driver.Item {
	id := canonicalDetailID(m)
	it := driver.Item{
		ID:          id,
		Title:       driver.FirstNonEmpty(strings.TrimSpace(m.Name), id),
		Description: strings.TrimSpace(m.Text),
		Author:      strings.TrimSpace(m.Author),
		IconURL:     driver.FirstNonEmpty(strings.TrimSpace(m.LogoFile), strings.TrimSpace(m.LogoFileName)),
		SourceURL:   buildSourceURL(m.URLAlias, m.ModID),
		Downloads:   m.Downloads,
		UpdatedAt:   driver.FirstNonEmpty(strings.TrimSpace(m.LastReleased), strings.TrimSpace(m.LastModified)),
		Tags:        buildSideTags(m.Side, m.Tags),
		GalleryURLs: collectGallery(m.Screenshots),
	}
	if len(m.Releases) > 0 {
		vers := collectAvailableVersions(m.Releases, gameVersion)
		it.AvailableVersions = vers
		if len(vers) > 0 {
			it.LatestVersion = vers[0]
		}
		if rel, ok := pickRelease(m.Releases, "", gameVersion, false); ok {
			it.FileName = strings.TrimSpace(rel.Filename)
			it.Changelog = strings.TrimSpace(rel.Changelog)
		}
	}
	return it
}

func collectGallery(shots []modScreenshot) []string {
	out := make([]string, 0, min(len(shots), 6))
	for _, sc := range shots {
		if u := strings.TrimSpace(sc.Mainfile); u != "" && !driver.ContainsString(out, u) {
			out = append(out, u)
			if len(out) >= 6 {
				break
			}
		}
	}
	return out
}

func collectAvailableVersions(releases []modRelease, gameVersion string) []string {
	filtered := filterReleasesByGameVersion(releases, gameVersion)
	if len(filtered) == 0 {
		filtered = releases
	}
	vers := make([]string, 0, min(len(filtered), maxAvailableVersions))
	for _, r := range filtered {
		if v := strings.TrimSpace(r.ModVersion); v != "" && !driver.ContainsString(vers, v) {
			vers = append(vers, v)
			if len(vers) >= maxAvailableVersions {
				break
			}
		}
	}
	return vers
}

func filterReleasesByGameVersion(releases []modRelease, gameVersion string) []modRelease {
	gv := strings.TrimSpace(gameVersion)
	if gv == "" || driver.IsLatestAlias(gv) {
		return releases
	}
	var exact, minor []modRelease
	branch := majorMinorPrefix(gv)
	for _, r := range releases {
		if matchesExactGameVersion(r.Tags, gv) {
			exact = append(exact, r)
		} else if branch != "" && matchesMinorGameVersion(r.Tags, branch) {
			minor = append(minor, r)
		}
	}
	if len(exact) > 0 {
		return exact
	}
	return minor
}

func majorMinorPrefix(v string) string {
	parts := strings.Split(strings.TrimPrefix(strings.TrimSpace(v), "v"), ".")
	if len(parts) >= 2 && parts[0] != "" && parts[1] != "" {
		return parts[0] + "." + parts[1] + "."
	}
	return ""
}

func matchesExactGameVersion(tags []string, gv string) bool {
	want := strings.TrimPrefix(strings.ToLower(strings.TrimSpace(gv)), "v")
	for _, t := range tags {
		if strings.TrimPrefix(strings.ToLower(strings.TrimSpace(t)), "v") == want {
			return true
		}
	}
	return false
}

func matchesMinorGameVersion(tags []string, branch string) bool {
	lowBranch := strings.ToLower(branch)
	for _, t := range tags {
		norm := strings.TrimPrefix(strings.ToLower(strings.TrimSpace(t)), "v")
		if strings.HasPrefix(norm, lowBranch) {
			return true
		}
	}
	return false
}

func pickRelease(releases []modRelease, requested, gameVersion string, strict bool) (modRelease, bool) {
	if len(releases) == 0 {
		return modRelease{}, false
	}
	v := strings.TrimSpace(requested)
	if v != "" && !driver.IsLatestAlias(v) {
		for _, r := range releases {
			if strings.EqualFold(strings.TrimSpace(r.ModVersion), v) {
				return r, true
			}
		}
		if strict {
			return modRelease{}, false
		}
	}
	compat := filterReleasesByGameVersion(releases, gameVersion)
	if len(compat) > 0 {
		return compat[0], true
	}
	if strict && strings.TrimSpace(gameVersion) != "" && !driver.IsLatestAlias(gameVersion) {
		return modRelease{}, false
	}
	return releases[0], true
}

func parseCreatedAt(raw string) *time.Time {
	trimmed := strings.TrimSpace(raw)
	if trimmed == "" {
		return nil
	}
	if t, err := time.Parse(modDateLayout, trimmed); err == nil {
		utc := t.UTC()
		return &utc
	}
	return nil
}

func resolveDownloadURL(base, mainfile string) string {
	mf := strings.TrimSpace(mainfile)
	if mf == "" {
		return ""
	}
	if strings.HasPrefix(mf, "http://") || strings.HasPrefix(mf, "https://") {
		return mf
	}
	return strings.TrimRight(base, "/") + "/" + strings.TrimLeft(mf, "/")
}
