package bohemiaworkshop

import (
	"path"
	"strings"

	corev1 "github.com/smartcat999/game-panel-cloud/pkg/apis/core/v1"
	"github.com/smartcat999/game-panel-cloud/pkg/models/core/app/driver"
)

const defaultTargetDir = "mods"

func init() {
	driver.RegisterAddonExtractor(&extractor{})
}

type extractor struct {
	driver.BaseExtractor
}

func (*extractor) Mode() string  { return corev1.AddonInstallModeBohemiaWorkshop }
func (*extractor) Priority() int { return 34 }

func (*extractor) NormalizePackageID(pkg string) string {
	return driver.StripWorkshopPrefix(pkg)
}

func (*extractor) InferBinding(ctx *driver.ExtractContext) *corev1.AppAddonBinding {
	for p, raw := range ctx.RelTextFiles() {
		if strings.EqualFold(path.Base(p), "gp_bohemia_mods.txt") && len(parseModList(raw)) > 0 {
			return &corev1.AppAddonBinding{InstallMode: corev1.AddonInstallModeBohemiaWorkshop, TargetDir: defaultTargetDir}
		}
	}
	for _, rel := range ctx.RelBinaryPaths() {
		if _, ok := extractBohemiaWorkshopID(rel); ok {
			return &corev1.AppAddonBinding{InstallMode: corev1.AddonInstallModeBohemiaWorkshop, TargetDir: defaultTargetDir}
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
	add := func(id, archPath string) {
		if seen[id] {
			return
		}
		seen[id] = true
		out = append(out, corev1.InstanceBackupAddon{
			Repository: repo, Package: id, Title: id,
			InstallMode: corev1.AddonInstallModeBohemiaWorkshop, TargetDir: targetDir, ArchivePath: archPath,
		})
	}
	extractFromListFile(ctx, add)
	extractFromBinaryPaths(ctx, add)
	return out
}

func extractFromListFile(ctx *driver.ExtractContext, add func(id, archPath string)) {
	for _, p := range ctx.SortedTextKeys() {
		rel, ok := driver.RelUnderArchiveSource(p, ctx.SourcePath)
		if !ok || !strings.EqualFold(path.Base(rel), "gp_bohemia_mods.txt") {
			continue
		}
		for _, id := range parseModList(ctx.TextFiles[p]) {
			add(id, rel)
		}
	}
}

func extractFromBinaryPaths(ctx *driver.ExtractContext, add func(id, archPath string)) {
	for _, rel := range ctx.RelBinaryPaths() {
		if id, ok := extractBohemiaWorkshopID(rel); ok {
			add(id, rel)
		}
	}
}

func parseModList(raw string) []string {
	var out []string
	for _, tok := range strings.Split(strings.TrimSpace(raw), ";") {
		seg := strings.TrimPrefix(path.Base(strings.ReplaceAll(strings.TrimSpace(tok), "\\", "/")), "@")
		if isDigitsOnly(seg) {
			out = append(out, seg)
		}
	}
	return out
}

func extractBohemiaWorkshopID(rel string) (string, bool) {
	low := strings.ToLower(strings.TrimLeft(strings.ReplaceAll(rel, "\\", "/"), "/"))
	const prefix = "mods/@"
	idx := strings.Index(low, prefix)
	if idx < 0 {
		return "", false
	}
	rest := low[idx+len(prefix):]
	seg, _, ok := strings.Cut(rest, "/")
	if !ok || !isDigitsOnly(seg) {
		return "", false
	}
	return seg, true
}

func isDigitsOnly(s string) bool {
	if s == "" {
		return false
	}
	for i := range len(s) {
		if s[i] < '0' || s[i] > '9' {
			return false
		}
	}
	return true
}
