package vintagestorymod

import (
	"path"
	"strings"

	corev1 "github.com/smartcat999/game-panel-cloud/pkg/apis/core/v1"
	"github.com/smartcat999/game-panel-cloud/pkg/models/core/app/driver"
)

const defaultTargetDir = "data/Mods"

func init() {
	driver.RegisterAddonExtractor(&extractor{})
}

type extractor struct {
	driver.BaseExtractor
}

func (*extractor) Mode() string  { return corev1.AddonInstallModeVintageStoryMod }
func (*extractor) Priority() int { return 30 }

func (*extractor) InferBinding(ctx *driver.ExtractContext) *corev1.AppAddonBinding {
	for _, rel := range ctx.RelBinaryPaths() {
		if _, ok := extractModSlug(rel); ok {
			return &corev1.AppAddonBinding{InstallMode: corev1.AddonInstallModeVintageStoryMod, TargetDir: defaultTargetDir}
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
	for _, rel := range ctx.RelBinaryPaths() {
		slug, ok := extractModSlug(rel)
		if !ok || seen[slug] {
			continue
		}
		seen[slug] = true
		out = append(out, corev1.InstanceBackupAddon{
			Repository: repo, Package: slug, Title: slug,
			InstallMode: corev1.AddonInstallModeVintageStoryMod, TargetDir: targetDir, ArchivePath: rel,
		})
	}
	return out
}

func extractModSlug(rel string) (string, bool) {
	clean := strings.TrimLeft(strings.ReplaceAll(rel, "\\", "/"), "/")
	low := strings.ToLower(clean)
	if !strings.HasPrefix(low, "data/mods/") && !strings.Contains(low, "/data/mods/") {
		return "", false
	}
	if !strings.HasSuffix(low, ".zip") && !strings.HasSuffix(low, ".dll") && !strings.HasSuffix(low, ".cs") {
		return "", false
	}
	base := path.Base(clean)
	stem := strings.TrimSuffix(base, path.Ext(base))
	for i := 1; i < len(stem); i++ {
		if (stem[i] == '-' || stem[i] == '_') && isVersionStart(stem[i+1:]) {
			stem = stem[:i]
			break
		}
	}
	slug := strings.ToLower(strings.TrimSpace(stem))
	if slug == "" {
		return "", false
	}
	return slug, true
}

func isVersionStart(rest string) bool {
	if rest == "" {
		return false
	}
	if rest[0] >= '0' && rest[0] <= '9' {
		return true
	}
	return (rest[0] == 'v' || rest[0] == 'V') && len(rest) > 1 && rest[1] >= '0' && rest[1] <= '9'
}
