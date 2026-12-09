package factoriomods

import (
	"context"
	"fmt"
	"net/http"
	"net/url"
	"regexp"
	"strings"
	"sync"
	"time"

	"github.com/smartcat999/game-panel-cloud/pkg/infra/addonmirror/driver"
)

const resolveConcurrency = 4

var (
	factorioModURLRe = regexp.MustCompile(`(?i)mods\.factorio\.com/mod/([A-Za-z0-9][A-Za-z0-9._-]{0,127})`)
	factorioSlugRe   = regexp.MustCompile(`^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$`)
)

func init() {
	driver.Register(driver.ProviderFactorioMods, func() driver.Driver { return &factorioModsDriver{} })
}

type factorioModsDriver struct {
	driver.BaseDriver
}

func (d *factorioModsDriver) Name() string { return driver.ProviderFactorioMods }

func (d *factorioModsDriver) Capabilities(src driver.Source) driver.Capabilities {
	isCatalog := src.Format != driver.FormatServerPackage
	return driver.Capabilities{Catalog: isCatalog, LiveDetailOverlay: isCatalog}
}

func (d *factorioModsDriver) ParseTokens(raw string) []string {
	var out []string
	add := func(tok string) {
		if tok != "" && !driver.ContainsString(out, tok) {
			out = append(out, tok)
		}
	}
	for _, m := range factorioModURLRe.FindAllStringSubmatch(raw, -1) {
		add(strings.TrimSpace(m[1]))
	}
	for _, tok := range driver.SplitPlainTokens(raw, normalizeToken) {
		add(tok)
	}
	return out
}

func normalizeToken(part string) (string, bool) {
	trimmed := strings.TrimSpace(part)
	if trimmed == "" || !factorioSlugRe.MatchString(trimmed) {
		return "", false
	}
	return trimmed, true
}

func (d *factorioModsDriver) Search(ctx context.Context, rt driver.Runtime, src driver.Source, params driver.SearchParams) (*driver.Result, error) {
	if src.Format == driver.FormatServerPackage {
		return nil, driver.ErrUnsupportedSource
	}
	entries, err := loadCatalogIndex(ctx, rt, normalizeEndpoint(src.Endpoint))
	if err != nil {
		return nil, err
	}
	filtered := filterCatalog(entries, params.Query, params.GameVersion)
	sortCatalog(filtered, params.Sort)
	return paginateCatalog(filtered, params.Page, params.Limit), nil
}

func (d *factorioModsDriver) Detail(ctx context.Context, rt driver.Runtime, src driver.Source, id, _ string) (*driver.Item, error) {
	if src.Format == driver.FormatServerPackage {
		return nil, driver.ErrUnsupportedSource
	}
	mod, err := fetchFullMod(ctx, rt, src, id)
	if err != nil {
		return nil, err
	}
	item := buildFullItem(mod)
	return &item, nil
}

func (d *factorioModsDriver) Resolve(ctx context.Context, rt driver.Runtime, src driver.Source, tokens []string, _ string) ([]driver.Item, error) {
	return resolveBatch(ctx, rt, src, tokens), nil
}

func (d *factorioModsDriver) ResolveRelease(ctx context.Context, rt driver.Runtime, src driver.Source, req driver.ResolveReleaseRequest) (*driver.ResolvedRelease, error) {
	if src.Format == driver.FormatServerPackage {
		return nil, driver.ErrUnsupportedSource
	}
	mod, err := fetchFullMod(ctx, rt, src, req.Package)
	if err != nil {
		return nil, err
	}
	rel, ok := pickModRelease(mod.Releases, req.Version, req.StrictVersion)
	if !ok || strings.TrimSpace(rel.DownloadURL) == "" {
		return nil, driver.ErrNotFound
	}
	if _, _, ok := parseFactorioAuth(driver.FirstNonEmpty(src.APIKey, rt.FactorioModsAuth())); !ok {
		return nil, fmt.Errorf("%w: 请在镜像设置中填写 Factorio 账号凭据（格式：username:token）", driver.ErrFactorioAuthMissing)
	}
	dlURL := buildDownloadURL(normalizeEndpoint(src.Endpoint), rel.DownloadURL)
	item := buildFullItem(mod)
	fname := driver.FirstNonEmpty(rel.FileName, fmt.Sprintf("%s_%s.zip", mod.Name, rel.Version))
	return &driver.ResolvedRelease{
		Package:       mod.Name,
		Version:       rel.Version,
		Build:         driver.FirstNonEmpty(rel.SHA1, rel.Version),
		DownloadURL:   dlURL,
		FileName:      fname,
		ArchiveFormat: driver.ArchiveFormatZip,
		TargetPath:    "mods",
		Dependencies:  item.Dependencies,
		PublishedAt:   parseReleasedAt(rel.ReleasedAt),
		Changelog:     strings.TrimSpace(mod.Changelog),
		UpstreamURL:   fmt.Sprintf("%s/mod/%s", driver.DefaultFactorioModsBaseURL, url.PathEscape(mod.Name)),
		Item:          &item,
	}, nil
}

// AuthenticateDownload injects Factorio Mod Portal query credentials at download time without
// persisting them in Artifact.Spec.SourceURL.
func (d *factorioModsDriver) AuthenticateDownload(rt driver.Runtime, src driver.Source, req *http.Request) error {
	if req == nil || req.URL == nil {
		return nil
	}
	if !sameDownloadOrigin(req.URL, normalizeEndpoint(src.Endpoint)) {
		return nil
	}
	user, tok, ok := parseFactorioAuth(driver.FirstNonEmpty(src.APIKey, rt.FactorioModsAuth()))
	if !ok {
		return fmt.Errorf("%w: 请在镜像设置中填写 Factorio 账号凭据（格式：username:token）", driver.ErrFactorioAuthMissing)
	}
	q := req.URL.Query()
	q.Set("username", user)
	q.Set("token", tok)
	req.URL.RawQuery = q.Encode()
	return nil
}

func resolveBatch(ctx context.Context, rt driver.Runtime, src driver.Source, tokens []string) []driver.Item {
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
			if mod, err := fetchFullMod(rCtx, rt, src, slug); err == nil && mod != nil {
				it := buildFullItem(mod)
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
