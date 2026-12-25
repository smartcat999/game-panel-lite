package vintagestorymods

import (
	"context"
	"fmt"
	"regexp"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/smartcat999/game-panel-cloud/pkg/infra/addonmirror/driver"
)

const resolveConcurrency = 4

var (
	vsModShowURLRe  = regexp.MustCompile(`(?i)mods\.vintagestory\.at/show/mod/([0-9]+)`)
	vsModAliasURLRe = regexp.MustCompile(`(?i)mods\.vintagestory\.at/([A-Za-z0-9][A-Za-z0-9._-]{0,127})`)
	vsSlugRe        = regexp.MustCompile(`^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$`)
)

func init() {
	driver.Register(driver.ProviderVintageStoryMods, func() driver.Driver { return &vintageStoryModsDriver{} })
}

type vintageStoryModsDriver struct {
	driver.BaseDriver
}

func (d *vintageStoryModsDriver) Name() string { return driver.ProviderVintageStoryMods }

func (d *vintageStoryModsDriver) Capabilities(src driver.Source) driver.Capabilities {
	isCatalog := src.Format != driver.FormatServerPackage
	return driver.Capabilities{Catalog: isCatalog, LiveDetailOverlay: isCatalog}
}

func (d *vintageStoryModsDriver) ParseTokens(raw string) []string {
	var out []string
	add := func(tok string) {
		if tok != "" && !driver.ContainsString(out, tok) {
			out = append(out, tok)
		}
	}
	for _, m := range vsModShowURLRe.FindAllStringSubmatch(raw, -1) {
		add(strings.TrimSpace(m[1]))
	}
	for _, m := range vsModAliasURLRe.FindAllStringSubmatch(raw, -1) {
		if !strings.EqualFold(m[1], "show") && !strings.EqualFold(m[1], "list") {
			add(strings.TrimSpace(m[1]))
		}
	}
	for _, tok := range driver.SplitPlainTokens(raw, normalizeToken) {
		add(tok)
	}
	return out
}

func normalizeToken(part string) (string, bool) {
	trimmed := strings.TrimSpace(part)
	if trimmed == "" || !vsSlugRe.MatchString(trimmed) {
		return "", false
	}
	return trimmed, true
}

func (d *vintageStoryModsDriver) Search(ctx context.Context, rt driver.Runtime, src driver.Source, params driver.SearchParams) (*driver.Result, error) {
	if src.Format == driver.FormatServerPackage {
		return nil, driver.ErrUnsupportedSource
	}
	entries, err := loadCatalog(ctx, rt, normalizeEndpoint(src.Endpoint), params.Query, params.Sort)
	if err != nil {
		return nil, err
	}
	filtered := filterCatalog(entries, params.Query)
	sortCatalog(filtered, params.Sort)
	return paginateCatalog(filtered, params.Page, params.Limit), nil
}

func (d *vintageStoryModsDriver) Detail(ctx context.Context, rt driver.Runtime, src driver.Source, id, gameVersion string) (*driver.Item, error) {
	if src.Format == driver.FormatServerPackage {
		return nil, driver.ErrUnsupportedSource
	}
	mod, err := fetchModDetail(ctx, rt, src, id)
	if err != nil {
		return nil, err
	}
	item := buildDetailItem(mod, gameVersion)
	return &item, nil
}

func (d *vintageStoryModsDriver) Resolve(ctx context.Context, rt driver.Runtime, src driver.Source, tokens []string, gameVersion string) ([]driver.Item, error) {
	return resolveBatch(ctx, rt, src, tokens, gameVersion), nil
}

func (d *vintageStoryModsDriver) ResolveRelease(ctx context.Context, rt driver.Runtime, src driver.Source, req driver.ResolveReleaseRequest) (*driver.ResolvedRelease, error) {
	if src.Format == driver.FormatServerPackage {
		return nil, driver.ErrUnsupportedSource
	}
	mod, err := fetchModDetail(ctx, rt, src, req.Package)
	if err != nil {
		return nil, err
	}
	if isClientOnlySide(mod.Side) {
		return nil, fmt.Errorf("%w: Vintage Story Mod %q 仅支持客户端（side=client），无法安装到专用服务器", driver.ErrInvalidRequest, driver.FirstNonEmpty(mod.Name, req.Package))
	}
	rel, ok := pickRelease(mod.Releases, req.Version, req.GameVersion, req.StrictVersion)
	if !ok {
		return nil, driver.ErrNotFound
	}
	dlURL := resolveDownloadURL(normalizeEndpoint(src.Endpoint), rel.Mainfile)
	if dlURL == "" {
		return nil, driver.ErrNotFound
	}
	item := buildDetailItem(mod, req.GameVersion)
	pkgID := canonicalDetailID(mod)
	fname := driver.FirstNonEmpty(strings.TrimSpace(rel.Filename), fmt.Sprintf("%s_%s.zip", pkgID, rel.ModVersion))
	return &driver.ResolvedRelease{
		Package:       pkgID,
		Version:       driver.FirstNonEmpty(strings.TrimSpace(rel.ModVersion), "latest"),
		Build:         strconv.FormatInt(rel.ReleaseID, 10),
		DownloadURL:   dlURL,
		FileName:      fname,
		ArchiveFormat: driver.InferArchiveFormat(fname),
		TargetPath:    "data/Mods",
		GameVersions:  rel.Tags,
		PublishedAt:   parseCreatedAt(rel.Created),
		Changelog:     strings.TrimSpace(rel.Changelog),
		UpstreamURL:   item.SourceURL,
		Item:          &item,
	}, nil
}

func resolveBatch(ctx context.Context, rt driver.Runtime, src driver.Source, tokens []string, gameVersion string) []driver.Item {
	items := make([]driver.Item, 0, len(tokens))
	var (
		mu  sync.Mutex
		wg  sync.WaitGroup
		sem = make(chan struct{}, resolveConcurrency)
	)
	ordered := make([]*driver.Item, len(tokens))
	for i, tok := range tokens {
		wg.Add(1)
		go func(idx int, slug string) {
			defer wg.Done()
			sem <- struct{}{}
			defer func() { <-sem }()
			rCtx, cancel := context.WithTimeout(ctx, 8*time.Second)
			defer cancel()
			if mod, err := fetchModDetail(rCtx, rt, src, slug); err == nil && mod != nil {
				it := buildDetailItem(mod, gameVersion)
				mu.Lock()
				ordered[idx] = &it
				mu.Unlock()
			}
		}(i, tok)
	}
	wg.Wait()
	for _, it := range ordered {
		if it != nil {
			items = append(items, *it)
		}
	}
	return items
}
