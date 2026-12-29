package cs16plugins

import (
	"context"
	"fmt"
	"regexp"
	"strings"
	"sync"

	"github.com/smartcat999/game-panel-cloud/pkg/infra/addonmirror/driver"
)

const resolveConcurrency = 4

var (
	ghURLRe   = regexp.MustCompile(`(?i)github\.com/([A-Za-z0-9._-]+)/([A-Za-z0-9._-]+)`)
	ghSlugRe  = regexp.MustCompile(`^([A-Za-z0-9._-]+)/([A-Za-z0-9._-]+)$`)
	amxxVerRe = regexp.MustCompile(`^amxmodx-(.+)-(?:base|cstrike)-linux\.tar\.gz$`)
)

func init() {
	driver.Register(driver.ProviderCS16Plugins, func() driver.Driver { return &cs16PluginsDriver{} })
}

type cs16PluginsDriver struct {
	driver.BaseDriver
}

func (d *cs16PluginsDriver) Name() string { return driver.ProviderCS16Plugins }

func (d *cs16PluginsDriver) Capabilities(src driver.Source) driver.Capabilities {
	isCatalog := src.Format != driver.FormatServerPackage
	return driver.Capabilities{Catalog: isCatalog, LiveDetailOverlay: isCatalog}
}

func (d *cs16PluginsDriver) ParseTokens(raw string) []string {
	var out []string
	add := func(tok string) {
		if tok != "" && !driver.ContainsString(out, tok) {
			out = append(out, tok)
		}
	}
	for _, m := range ghURLRe.FindAllStringSubmatch(raw, -1) {
		add(toCanonicalPackageID(m[1], strings.TrimSuffix(m[2], ".git")))
	}
	for _, tok := range driver.SplitPlainTokens(raw, normalizeToken) {
		add(tok)
	}
	return out
}

func normalizeToken(part string) (string, bool) {
	trimmed := strings.TrimSpace(part)
	if trimmed == "" {
		return "", false
	}
	if c, ok := findCurated(trimmed); ok {
		return c.ID, true
	}
	if m := ghSlugRe.FindStringSubmatch(trimmed); len(m) == 3 {
		return toCanonicalPackageID(m[1], strings.TrimSuffix(m[2], ".git")), true
	}
	return trimmed, true
}

func (d *cs16PluginsDriver) Search(ctx context.Context, rt driver.Runtime, src driver.Source, params driver.SearchParams) (*driver.Result, error) {
	q := strings.TrimSpace(params.Query)
	ck := driver.CacheHashKey("cs16p:search", fmt.Sprintf("%s|%s|%d|%d", src.Endpoint, q, params.Page, params.Limit))
	var cached driver.Result
	if rt.GetCachedJSON(ctx, ck, &cached) {
		return &cached, nil
	}
	items := buildSearchResults(ctx, rt, src, q)
	total := len(items)
	paged := paginateItems(items, params.Page, params.Limit)
	out := driver.Result{Configured: true, Total: total, Items: paged}
	rt.SetCachedJSON(ctx, ck, out)
	return &out, nil
}

func buildSearchResults(ctx context.Context, rt driver.Runtime, src driver.Source, query string) []driver.Item {
	var curated []curatedPlugin
	for _, c := range curatedCatalog {
		if matchesQuery(c, query) {
			curated = append(curated, c)
		}
	}
	resolved := resolveCuratedBatch(ctx, rt, src, curated)
	baseItems := make([]driver.Item, 0, len(curated))
	for i, c := range curated {
		if resolved[i] != nil {
			baseItems = append(baseItems, *resolved[i])
		} else {
			baseItems = append(baseItems, curatedBaseItem(c))
		}
	}
	return baseItems
}

func resolveCuratedBatch(ctx context.Context, rt driver.Runtime, src driver.Source, list []curatedPlugin) []*driver.Item {
	out := make([]*driver.Item, len(list))
	sem := make(chan struct{}, resolveConcurrency)
	var wg sync.WaitGroup
	for i, c := range list {
		wg.Add(1)
		go func(idx int, id string) {
			defer wg.Done()
			sem <- struct{}{}
			defer func() { <-sem }()
			if it, err := detailPlugin(ctx, rt, src, id); err == nil && it != nil {
				out[idx] = it
			}
		}(i, c.ID)
	}
	wg.Wait()
	return out
}

func paginateItems(items []driver.Item, page, limit int) []driver.Item {
	if page <= 0 {
		page = 1
	}
	if limit <= 0 {
		limit = 20
	}
	start := (page - 1) * limit
	if start >= len(items) {
		return nil
	}
	return items[start:min(start+limit, len(items))]
}

func (d *cs16PluginsDriver) Detail(ctx context.Context, rt driver.Runtime, src driver.Source, id, _ string) (*driver.Item, error) {
	return detailPlugin(ctx, rt, src, id)
}

func (d *cs16PluginsDriver) Resolve(ctx context.Context, rt driver.Runtime, src driver.Source, tokens []string, _ string) ([]driver.Item, error) {
	out := make([]driver.Item, 0, len(tokens))
	for _, tok := range tokens {
		if it, err := detailPlugin(ctx, rt, src, tok); err == nil && it != nil {
			out = append(out, *it)
		}
	}
	return out, nil
}

func (d *cs16PluginsDriver) ResolveRelease(ctx context.Context, rt driver.Runtime, src driver.Source, req driver.ResolveReleaseRequest) (*driver.ResolvedRelease, error) {
	if src.Format == driver.FormatServerPackage {
		return nil, driver.ErrUnsupportedSource
	}
	return resolveRelease(ctx, rt, src, req)
}

func (d *cs16PluginsDriver) ResolveLatestVersions(ctx context.Context, rt driver.Runtime, src driver.Source, pkgIDs []string) (map[string]string, error) {
	out := make(map[string]string, len(pkgIDs))
	for _, id := range pkgIDs {
		if it, err := detailPlugin(ctx, rt, src, id); err == nil && it != nil && it.LatestVersion != "" {
			out[it.ID] = it.LatestVersion
		}
	}
	return out, nil
}
