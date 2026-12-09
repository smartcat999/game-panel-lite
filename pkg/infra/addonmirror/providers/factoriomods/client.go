package factoriomods

import (
	"context"
	"fmt"
	"net/url"
	"slices"
	"strings"
	"sync"
	"time"

	"github.com/smartcat999/game-panel-cloud/pkg/infra/addonmirror/driver"
)

const (
	catalogCacheTTL      = 15 * time.Minute
	maxAvailableVersions = 25
	assetsBaseURL        = "https://assets-mod.factorio.com"
)

var (
	catalogMu      sync.RWMutex
	catalogFetchMu sync.Mutex
	catalogCache   = make(map[string]cachedCatalog)
)

type cachedCatalog struct {
	expiresAt time.Time
	entries   []portalModEntry
}

type portalListResponse struct {
	Results []portalModEntry `json:"results"`
}

type portalRelease struct {
	DownloadURL string `json:"download_url"`
	FileName    string `json:"file_name"`
	Version     string `json:"version"`
	SHA1        string `json:"sha1"`
	ReleasedAt  string `json:"released_at"`
	InfoJSON    struct {
		FactorioVersion string   `json:"factorio_version"`
		Dependencies    []string `json:"dependencies"`
	} `json:"info_json"`
}

type portalModEntry struct {
	Name           string         `json:"name"`
	Title          string         `json:"title"`
	Owner          string         `json:"owner"`
	Summary        string         `json:"summary"`
	Category       string         `json:"category"`
	DownloadsCount int64          `json:"downloads_count"`
	Score          float64        `json:"score"`
	Thumbnail      string         `json:"thumbnail"`
	LatestRelease  *portalRelease `json:"latest_release"`
}

type portalFullMod struct {
	Name           string          `json:"name"`
	Title          string          `json:"title"`
	Owner          string          `json:"owner"`
	Summary        string          `json:"summary"`
	Description    string          `json:"description"`
	Changelog      string          `json:"changelog"`
	Category       string          `json:"category"`
	DownloadsCount int64           `json:"downloads_count"`
	Thumbnail      string          `json:"thumbnail"`
	UpdatedAt      string          `json:"updated_at"`
	Tags           []string        `json:"tags"`
	Releases       []portalRelease `json:"releases"`
}

func normalizeEndpoint(raw string) string {
	ep := strings.TrimRight(strings.TrimSpace(raw), "/")
	if ep == "" {
		return driver.DefaultFactorioModsBaseURL
	}
	return ep
}

func loadCatalogIndex(ctx context.Context, rt driver.Runtime, base string) ([]portalModEntry, error) {
	if entries, ok := readCachedCatalog(base); ok {
		return entries, nil
	}
	catalogFetchMu.Lock()
	defer catalogFetchMu.Unlock()
	if entries, ok := readCachedCatalog(base); ok {
		return entries, nil
	}
	var resp portalListResponse
	endpoint := base + "/api/mods?page_size=max&hide_deprecated=true"
	if err := rt.DoGetJSON(ctx, endpoint, &resp); err != nil {
		return nil, err
	}
	catalogMu.Lock()
	catalogCache[base] = cachedCatalog{expiresAt: time.Now().Add(catalogCacheTTL), entries: resp.Results}
	catalogMu.Unlock()
	return resp.Results, nil
}

func readCachedCatalog(base string) ([]portalModEntry, bool) {
	catalogMu.RLock()
	cached, ok := catalogCache[base]
	catalogMu.RUnlock()
	if ok && time.Now().Before(cached.expiresAt) {
		return cached.entries, true
	}
	return nil, false
}

func filterCatalog(entries []portalModEntry, query, gameVersion string) []portalModEntry {
	q := strings.ToLower(strings.TrimSpace(query))
	gv := factorioBranch(gameVersion)
	out := make([]portalModEntry, 0, min(len(entries), 1024))
	for _, e := range entries {
		if gv != "" && !matchesFactorioBranch(e, gv) {
			continue
		}
		if q != "" && !matchesQuery(e, q) {
			continue
		}
		out = append(out, e)
	}
	return out
}

func factorioBranch(raw string) string {
	trimmed := strings.TrimSpace(raw)
	if trimmed == "" || driver.IsLatestAlias(trimmed) {
		return ""
	}
	parts := strings.Split(trimmed, ".")
	if len(parts) >= 2 && parts[0] != "" && parts[1] != "" {
		return parts[0] + "." + parts[1]
	}
	return trimmed
}

func matchesFactorioBranch(e portalModEntry, branch string) bool {
	if e.LatestRelease == nil {
		return false
	}
	fv := strings.TrimSpace(e.LatestRelease.InfoJSON.FactorioVersion)
	if fv == "" {
		return true
	}
	if fv == branch {
		return true
	}
	// Factorio 2.0 mods are forward-compatible with 2.1 unless filtered strictly to 1.x.
	return branch == "2.1" && fv == "2.0"
}

func matchesQuery(e portalModEntry, q string) bool {
	return strings.Contains(strings.ToLower(e.Name), q) ||
		strings.Contains(strings.ToLower(e.Title), q) ||
		strings.Contains(strings.ToLower(e.Summary), q) ||
		strings.Contains(strings.ToLower(e.Owner), q)
}

func sortCatalog(entries []portalModEntry, sortMode string) {
	slices.SortStableFunc(entries, func(a, b portalModEntry) int {
		switch sortMode {
		case driver.SortTopRated:
			if a.Score != b.Score {
				if a.Score > b.Score {
					return -1
				}
				return 1
			}
		case driver.SortUpdated, driver.SortNewest:
			ra, rb := releaseDateString(a.LatestRelease), releaseDateString(b.LatestRelease)
			if ra != rb {
				return strings.Compare(rb, ra)
			}
		}
		if a.DownloadsCount != b.DownloadsCount {
			if a.DownloadsCount > b.DownloadsCount {
				return -1
			}
			return 1
		}
		return strings.Compare(a.Name, b.Name)
	})
}

func releaseDateString(rel *portalRelease) string {
	if rel == nil {
		return ""
	}
	return rel.ReleasedAt
}

func paginateCatalog(entries []portalModEntry, page, limit int) *driver.Result {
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

func fetchFullMod(ctx context.Context, rt driver.Runtime, src driver.Source, id string) (*portalFullMod, error) {
	slug := strings.TrimSpace(id)
	if slug == "" {
		return nil, driver.ErrInvalidRequest
	}
	base := normalizeEndpoint(src.Endpoint)
	endpoint := fmt.Sprintf("%s/api/mods/%s/full", base, url.PathEscape(slug))
	var mod portalFullMod
	if err := rt.DoGetJSON(ctx, endpoint, &mod); err != nil {
		return nil, err
	}
	if strings.TrimSpace(mod.Name) == "" {
		return nil, driver.ErrNotFound
	}
	return &mod, nil
}

func buildSummaryItem(e portalModEntry) driver.Item {
	it := driver.Item{
		ID:        e.Name,
		Title:     driver.FirstNonEmpty(e.Title, e.Name),
		Summary:   strings.TrimSpace(e.Summary),
		Author:    strings.TrimSpace(e.Owner),
		IconURL:   resolveAssetURL(e.Thumbnail),
		SourceURL: fmt.Sprintf("%s/mod/%s", driver.DefaultFactorioModsBaseURL, url.PathEscape(e.Name)),
		Downloads: e.DownloadsCount,
	}
	if strings.TrimSpace(e.Category) != "" {
		it.Tags = []string{strings.TrimSpace(e.Category)}
	}
	if e.LatestRelease != nil {
		it.LatestVersion = strings.TrimSpace(e.LatestRelease.Version)
		it.FileName = strings.TrimSpace(e.LatestRelease.FileName)
		it.UpdatedAt = strings.TrimSpace(e.LatestRelease.ReleasedAt)
	}
	return it
}

func buildFullItem(m *portalFullMod) driver.Item {
	it := driver.Item{
		ID:          m.Name,
		Title:       driver.FirstNonEmpty(m.Title, m.Name),
		Summary:     strings.TrimSpace(m.Summary),
		Description: strings.TrimSpace(m.Description),
		Changelog:   strings.TrimSpace(m.Changelog),
		Author:      strings.TrimSpace(m.Owner),
		IconURL:     resolveAssetURL(m.Thumbnail),
		SourceURL:   fmt.Sprintf("%s/mod/%s", driver.DefaultFactorioModsBaseURL, url.PathEscape(m.Name)),
		Downloads:   m.DownloadsCount,
		UpdatedAt:   strings.TrimSpace(m.UpdatedAt),
		Tags:        buildTags(m.Category, m.Tags),
	}
	if len(m.Releases) > 0 {
		vers := collectSortedVersions(m.Releases)
		it.AvailableVersions = vers
		it.LatestVersion = vers[0]
		latest := m.Releases[len(m.Releases)-1]
		it.FileName = strings.TrimSpace(latest.FileName)
		it.Dependencies = parseDependencies(latest.InfoJSON.Dependencies)
		if it.UpdatedAt == "" {
			it.UpdatedAt = strings.TrimSpace(latest.ReleasedAt)
		}
	}
	return it
}

func resolveAssetURL(thumb string) string {
	t := strings.TrimSpace(thumb)
	if t == "" || t == "/assets/.thumb.png" {
		return ""
	}
	if strings.HasPrefix(t, "http://") || strings.HasPrefix(t, "https://") {
		return t
	}
	return assetsBaseURL + "/" + strings.TrimLeft(t, "/")
}

func buildTags(category string, tags []string) []string {
	var out []string
	if c := strings.TrimSpace(category); c != "" {
		out = append(out, c)
	}
	for _, t := range tags {
		if trimmed := strings.TrimSpace(t); trimmed != "" && !driver.ContainsString(out, trimmed) {
			out = append(out, trimmed)
		}
	}
	return out
}

func collectSortedVersions(releases []portalRelease) []string {
	vers := make([]string, 0, len(releases))
	for i := len(releases) - 1; i >= 0; i-- {
		v := strings.TrimSpace(releases[i].Version)
		if v != "" && !driver.ContainsString(vers, v) {
			vers = append(vers, v)
		}
		if len(vers) >= maxAvailableVersions {
			break
		}
	}
	return vers
}

func parseDependencies(rawDeps []string) []driver.Dependency {
	var deps []driver.Dependency
	seen := make(map[string]bool)
	for _, raw := range rawDeps {
		s := strings.TrimSpace(raw)
		if s == "" || strings.HasPrefix(s, "?") || strings.HasPrefix(s, "(?)") || strings.HasPrefix(s, "!") || strings.HasPrefix(s, "~") {
			continue
		}
		fields := strings.Fields(s)
		if len(fields) == 0 {
			continue
		}
		name := fields[0]
		switch name {
		case "base", "space-age", "elevated-rails", "quality":
			continue
		}
		if !seen[name] {
			seen[name] = true
			deps = append(deps, driver.Dependency{ID: name, Title: name})
		}
	}
	return deps
}

func pickModRelease(releases []portalRelease, requested string, strict bool) (portalRelease, bool) {
	if len(releases) == 0 {
		return portalRelease{}, false
	}
	v := strings.TrimSpace(requested)
	if v == "" || driver.IsLatestAlias(v) {
		return releases[len(releases)-1], true
	}
	for i := len(releases) - 1; i >= 0; i-- {
		if strings.EqualFold(strings.TrimSpace(releases[i].Version), v) {
			return releases[i], true
		}
	}
	if !strict {
		return releases[len(releases)-1], true
	}
	return portalRelease{}, false
}

func parseFactorioAuth(raw string) (username, token string, ok bool) {
	trimmed := strings.TrimSpace(raw)
	if trimmed == "" {
		return "", "", false
	}
	if u, t, found := strings.Cut(trimmed, ":"); found && strings.TrimSpace(u) != "" && strings.TrimSpace(t) != "" {
		return strings.TrimSpace(u), strings.TrimSpace(t), true
	}
	if q, err := url.ParseQuery(trimmed); err == nil {
		u, t := strings.TrimSpace(q.Get("username")), strings.TrimSpace(q.Get("token"))
		if u != "" && t != "" {
			return u, t, true
		}
	}
	return "", "", false
}

func buildDownloadURL(base, relPath string) string {
	return fmt.Sprintf("%s/%s", base, strings.TrimLeft(strings.TrimSpace(relPath), "/"))
}

func sameDownloadOrigin(target *url.URL, base string) bool {
	if target == nil || target.Host == "" {
		return false
	}
	parsed, err := url.Parse(base)
	if err != nil || parsed.Host == "" {
		return false
	}
	return strings.EqualFold(target.Host, parsed.Host)
}

func parseReleasedAt(raw string) *time.Time {
	trimmed := strings.TrimSpace(raw)
	if trimmed == "" {
		return nil
	}
	if t, err := time.Parse(time.RFC3339Nano, trimmed); err == nil {
		utc := t.UTC()
		return &utc
	}
	return nil
}
