package forge

import (
	"context"
	"fmt"
	"net/url"
	"slices"
	"strconv"
	"strings"
	"time"

	"github.com/smartcat999/game-panel-cloud/pkg/infra/addonmirror/driver"
)

const (
	officialTimeout = 8 * time.Second
	forgeHomeURL    = "https://files.minecraftforge.net/"
)

type forgeCatalog struct {
	MCVersions []string          `json:"mcVersions"`
	ByMC       map[string]string `json:"byMC"`
}

func init() {
	driver.Register(driver.ProviderForge, func() driver.Driver { return &forgeDriver{} })
}

type forgeDriver struct {
	driver.BaseDriver
}

func (*forgeDriver) Name() string { return driver.ProviderForge }

func (*forgeDriver) Capabilities(driver.Source) driver.Capabilities {
	return driver.Capabilities{ServerPackages: true}
}

func (*forgeDriver) ListServerVersions(ctx context.Context, rt driver.Runtime, src driver.Source, _ string) ([]string, error) {
	cat, err := fetchCatalog(ctx, rt, src.Endpoint)
	if err != nil {
		return nil, err
	}
	return cat.MCVersions, nil
}

func (*forgeDriver) ResolveRelease(ctx context.Context, rt driver.Runtime, src driver.Source, req driver.ResolveReleaseRequest) (*driver.ResolvedRelease, error) {
	return resolveWithBases(ctx, rt, src.Endpoint, req.Version, driver.DefaultNeoForgeMirrorBase)
}

func resolveWithBases(ctx context.Context, rt driver.Runtime, endpoint, version, mirrorBase string) (*driver.ResolvedRelease, error) {
	cat, err := fetchCatalog(ctx, rt, endpoint)
	if err != nil {
		return nil, err
	}
	mcVer := strings.TrimSpace(version)
	if mcVer == "" || driver.IsLatestAlias(mcVer) {
		if len(cat.MCVersions) == 0 {
			return nil, driver.ErrNotFound
		}
		mcVer = cat.MCVersions[0]
	}
	forgeVer := cat.ByMC[mcVer]
	if forgeVer == "" {
		return nil, fmt.Errorf("%w: minecraft forge version for %q not found", driver.ErrNotFound, mcVer)
	}
	dlURL, fallbacks := buildInstallerURLs(endpoint, mcVer, forgeVer, mirrorBase)
	return &driver.ResolvedRelease{
		Package:              driver.ProviderForge,
		Version:              mcVer,
		Build:                mcVer + "+" + forgeVer,
		DownloadURL:          dlURL,
		FallbackDownloadURLs: fallbacks,
		FileName:             fmt.Sprintf("forge-server-%s-%s.tar.gz", mcVer, forgeVer),
		ArchiveFormat:        driver.ArchiveFormatTarGz,
		TargetPath:           ".",
		GameVersions:         []string{mcVer},
		Loaders:              []string{driver.ProviderForge},
		UpstreamURL:          forgeHomeURL,
	}, nil
}

func fetchCatalog(ctx context.Context, rt driver.Runtime, endpoint string) (*forgeCatalog, error) {
	promoURL := resolvePromotionsURL(endpoint)
	ck := driver.CacheHashKey("forge:promos_v1", promoURL)
	var cached forgeCatalog
	if rt.GetCachedJSON(ctx, ck, &cached) && len(cached.ByMC) > 0 {
		return &cached, nil
	}
	reqCtx, cancel := context.WithTimeout(ctx, officialTimeout)
	defer cancel()
	var payload struct {
		Promos map[string]string `json:"promos"`
	}
	if err := rt.DoGetJSON(reqCtx, promoURL, &payload); err != nil {
		return nil, fmt.Errorf("query Minecraft Forge promotions: %w", err)
	}
	cat := buildForgeCatalog(payload.Promos)
	if len(cat.ByMC) == 0 {
		return nil, driver.ErrNotFound
	}
	rt.SetCachedJSON(ctx, ck, cat)
	return cat, nil
}

func resolvePromotionsURL(endpoint string) string {
	ep := strings.TrimRight(strings.TrimSpace(endpoint), "/")
	if ep == "" || strings.EqualFold(ep, strings.TrimRight(driver.DefaultForgeMavenBaseURL, "/")) {
		return driver.DefaultForgePromotionsURL
	}
	if strings.HasSuffix(strings.ToLower(ep), ".json") {
		return ep
	}
	return ep + "/net/minecraftforge/forge/promotions_slim.json"
}

func buildForgeCatalog(promos map[string]string) *forgeCatalog {
	rec := make(map[string]string)
	lat := make(map[string]string)
	for key, ver := range promos {
		v := strings.TrimSpace(ver)
		if v == "" {
			continue
		}
		if mc, ok := strings.CutSuffix(key, "-recommended"); ok && isModernForgeMC(mc) {
			rec[mc] = v
		} else if mc, ok := strings.CutSuffix(key, "-latest"); ok && isModernForgeMC(mc) {
			lat[mc] = v
		}
	}
	byMC := make(map[string]string, len(lat)+len(rec))
	for mc, v := range lat {
		byMC[mc] = v
	}
	for mc, v := range rec {
		byMC[mc] = v
	}
	mcVers := make([]string, 0, len(byMC))
	for mc := range byMC {
		mcVers = append(mcVers, mc)
	}
	slices.SortFunc(mcVers, driver.CompareSemanticDesc)
	return &forgeCatalog{MCVersions: mcVers, ByMC: byMC}
}

// isModernForgeMC limits versions to Forge 1.17+ (including 26.x) which use the modern unix_args.txt installer.
func isModernForgeMC(mc string) bool {
	parts := strings.Split(strings.TrimSpace(mc), ".")
	if len(parts) < 2 {
		return false
	}
	major, err1 := strconv.Atoi(parts[0])
	minor, err2 := strconv.Atoi(parts[1])
	if err1 != nil || err2 != nil {
		return false
	}
	if major >= 26 {
		return true
	}
	return major == 1 && minor >= 17
}

func buildInstallerURLs(endpoint, mcVer, forgeVer, mirrorBase string) (string, []string) {
	coord := url.PathEscape(mcVer + "-" + forgeVer)
	base := strings.TrimRight(strings.TrimSpace(endpoint), "/")
	isDefault := base == "" || strings.EqualFold(base, strings.TrimRight(driver.DefaultForgeMavenBaseURL, "/"))
	if isDefault {
		base = strings.TrimRight(driver.DefaultForgeMavenBaseURL, "/")
	}
	official := fmt.Sprintf("%s/net/minecraftforge/forge/%s/forge-%s-installer.jar", base, coord, coord)
	if !isDefault || strings.TrimSpace(mirrorBase) == "" {
		return official, nil
	}
	mirror := fmt.Sprintf("%s/maven/net/minecraftforge/forge/%s/forge-%s-installer.jar",
		strings.TrimRight(strings.TrimSpace(mirrorBase), "/"), coord, coord)
	return official, []string{mirror}
}
