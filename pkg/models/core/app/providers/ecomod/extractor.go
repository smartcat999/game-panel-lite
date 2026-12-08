package ecomod

import (
	"strings"

	corev1 "github.com/smartcat999/game-panel-cloud/pkg/apis/core/v1"
	"github.com/smartcat999/game-panel-cloud/pkg/models/core/app/driver"
)

const defaultTargetDir = "Mods/UserCode"

func init() {
	driver.RegisterAddonExtractor(&extractor{})
}

type extractor struct {
	driver.BaseExtractor
}

func (*extractor) Mode() string  { return corev1.AddonInstallModeEcoMod }
func (*extractor) Priority() int { return 32 }

func (*extractor) InferBinding(ctx *driver.ExtractContext) *corev1.AppAddonBinding {
	for _, rel := range allCandidatePaths(ctx) {
		if _, ok := extractEcoModSlug(rel); ok {
			return &corev1.AppAddonBinding{InstallMode: corev1.AddonInstallModeEcoMod, TargetDir: defaultTargetDir}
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
	for _, rel := range allCandidatePaths(ctx) {
		slug, ok := extractEcoModSlug(rel)
		if !ok || seen[slug] {
			continue
		}
		seen[slug] = true
		out = append(out, corev1.InstanceBackupAddon{
			Repository: repo, Package: slug, Title: slug,
			InstallMode: corev1.AddonInstallModeEcoMod, TargetDir: targetDir, ArchivePath: rel,
		})
	}
	return out
}

func allCandidatePaths(ctx *driver.ExtractContext) []string {
	var paths []string
	for _, p := range ctx.SortedTextKeys() {
		if rel, ok := driver.RelUnderArchiveSource(p, ctx.SourcePath); ok {
			paths = append(paths, rel)
		}
	}
	return append(paths, ctx.RelBinaryPaths()...)
}

func extractEcoModSlug(rel string) (string, bool) {
	clean := strings.TrimLeft(strings.ReplaceAll(rel, "\\", "/"), "/")
	low := strings.ToLower(clean)
	const prefix = "mods/usercode/"
	idx := strings.Index(low, prefix)
	if idx < 0 {
		return "", false
	}
	rest := clean[idx+len(prefix):]
	seg, _, ok := strings.Cut(rest, "/")
	if !ok || seg == "" || strings.EqualFold(seg, "__core__") {
		return "", false
	}
	return seg, true
}
