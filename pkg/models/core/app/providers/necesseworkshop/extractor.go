package necesseworkshop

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

func (*extractor) Mode() string  { return corev1.AddonInstallModeNecesseWorkshop }
func (*extractor) Priority() int { return 26 }

func (*extractor) NormalizePackageID(pkg string) string {
	return driver.StripWorkshopPrefix(pkg)
}

func (*extractor) InferBinding(ctx *driver.ExtractContext) *corev1.AppAddonBinding {
	for _, rel := range ctx.RelBinaryPaths() {
		if _, ok := extractWorkshopIDFromModJar(rel); ok {
			return &corev1.AppAddonBinding{InstallMode: corev1.AddonInstallModeNecesseWorkshop, TargetDir: defaultTargetDir}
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
		id, ok := extractWorkshopIDFromModJar(rel)
		if !ok || seen[id] {
			continue
		}
		seen[id] = true
		out = append(out, corev1.InstanceBackupAddon{
			Repository: repo, Package: id, Title: id,
			InstallMode: corev1.AddonInstallModeNecesseWorkshop, TargetDir: targetDir, ArchivePath: rel,
		})
	}
	return out
}

func extractWorkshopIDFromModJar(rel string) (string, bool) {
	clean := strings.TrimLeft(strings.ReplaceAll(rel, "\\", "/"), "/")
	low := strings.ToLower(clean)
	if !strings.HasSuffix(low, ".jar") {
		return "", false
	}
	if !strings.HasPrefix(low, "mods/") && !strings.Contains(low, "/mods/") {
		return "", false
	}
	base := path.Base(clean)
	id, _, ok := strings.Cut(base, "-")
	if !ok || !isDigitsOnly(id) {
		return "", false
	}
	return id, true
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
