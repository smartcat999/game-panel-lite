package factoriomod

import (
	"encoding/json"
	"path"
	"strings"

	corev1 "github.com/smartcat999/game-panel-cloud/pkg/apis/core/v1"
	"github.com/smartcat999/game-panel-cloud/pkg/models/core/app/driver"
)

const defaultTargetDir = "mods"

type modListDoc struct {
	Mods []struct {
		Name    string `json:"name"`
		Enabled bool   `json:"enabled"`
	} `json:"mods"`
}

func init() {
	driver.RegisterAddonExtractor(&extractor{})
}

type extractor struct {
	driver.BaseExtractor
}

func (*extractor) Mode() string  { return corev1.AddonInstallModeFactorioMod }
func (*extractor) Priority() int { return 29 }

func (*extractor) InferBinding(ctx *driver.ExtractContext) *corev1.AppAddonBinding {
	for p, raw := range ctx.RelTextFiles() {
		if strings.EqualFold(path.Base(p), "mod-list.json") && len(parseEnabledMods(raw)) > 0 {
			return &corev1.AppAddonBinding{InstallMode: corev1.AddonInstallModeFactorioMod, TargetDir: defaultTargetDir}
		}
	}
	for _, rel := range ctx.RelBinaryPaths() {
		if _, ok := extractModSlugFromZip(rel); ok {
			return &corev1.AppAddonBinding{InstallMode: corev1.AddonInstallModeFactorioMod, TargetDir: defaultTargetDir}
		}
	}
	return nil
}

func (*extractor) Extract(ctx *driver.ExtractContext, binding *corev1.AppAddonBinding) []corev1.InstanceBackupAddon {
	repo, targetDir := "", defaultTargetDir
	if binding != nil {
		repo = binding.Repository
		targetDir = driver.FirstNonEmpty(binding.TargetDir, defaultTargetDir)
	}
	seen := make(map[string]bool)
	var out []corev1.InstanceBackupAddon
	add := func(slug, archPath string) {
		if slug == "" || isBuiltinFactorioMod(slug) || seen[slug] {
			return
		}
		seen[slug] = true
		out = append(out, corev1.InstanceBackupAddon{
			Repository: repo, Package: slug, Title: slug,
			InstallMode: corev1.AddonInstallModeFactorioMod, TargetDir: targetDir, ArchivePath: archPath,
		})
	}
	extractFromModList(ctx, add)
	extractFromZipFiles(ctx, add)
	return out
}

func extractFromModList(ctx *driver.ExtractContext, add func(slug, archPath string)) {
	for _, p := range ctx.SortedTextKeys() {
		rel, ok := driver.RelUnderArchiveSource(p, ctx.SourcePath)
		if !ok || !strings.EqualFold(path.Base(rel), "mod-list.json") {
			continue
		}
		for _, name := range parseEnabledMods(ctx.TextFiles[p]) {
			add(name, rel)
		}
	}
}

func extractFromZipFiles(ctx *driver.ExtractContext, add func(slug, archPath string)) {
	for _, rel := range ctx.RelBinaryPaths() {
		if slug, ok := extractModSlugFromZip(rel); ok {
			add(slug, rel)
		}
	}
}

func parseEnabledMods(raw string) []string {
	var doc modListDoc
	if err := json.Unmarshal([]byte(raw), &doc); err != nil {
		return nil
	}
	var out []string
	for _, m := range doc.Mods {
		name := strings.TrimSpace(m.Name)
		if m.Enabled && name != "" && !isBuiltinFactorioMod(name) {
			out = append(out, name)
		}
	}
	return out
}

func extractModSlugFromZip(rel string) (string, bool) {
	clean := strings.TrimLeft(strings.ReplaceAll(rel, "\\", "/"), "/")
	low := strings.ToLower(clean)
	if !strings.HasSuffix(low, ".zip") {
		return "", false
	}
	if !strings.HasPrefix(low, "mods/") && !strings.Contains(low, "/mods/") {
		return "", false
	}
	base := path.Base(clean)
	stem := strings.TrimSuffix(base, path.Ext(base))
	idx := strings.LastIndex(stem, "_")
	if idx <= 0 {
		return "", false
	}
	return stem[:idx], true
}

func isBuiltinFactorioMod(name string) bool {
	switch strings.ToLower(strings.TrimSpace(name)) {
	case "base", "space-age", "elevated-rails", "quality":
		return true
	default:
		return false
	}
}
