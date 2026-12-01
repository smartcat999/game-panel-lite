package soulmaskworkshop

import (
	"path"
	"strings"

	corev1 "github.com/smartcat999/game-panel-cloud/pkg/apis/core/v1"
	"github.com/smartcat999/game-panel-cloud/pkg/models/core/app/driver"
)

const defaultTargetDir = "WS/Saved/Mods"

func init() {
	driver.RegisterAddonExtractor(&extractor{})
}

type extractor struct {
	driver.BaseExtractor
}

func (*extractor) Mode() string  { return corev1.AddonInstallModeSoulmaskWorkshop }
func (*extractor) Priority() int { return 28 }

func (*extractor) NormalizePackageID(pkg string) string {
	return driver.StripWorkshopPrefix(pkg)
}

func (*extractor) InferBinding(ctx *driver.ExtractContext) *corev1.AppAddonBinding {
	for p, raw := range ctx.RelTextFiles() {
		if strings.EqualFold(path.Base(p), "gp_workshop_mods.txt") && len(parseCSVDigits(raw)) > 0 {
			return &corev1.AppAddonBinding{InstallMode: corev1.AddonInstallModeSoulmaskWorkshop, TargetDir: defaultTargetDir}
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
	for p, raw := range ctx.RelTextFiles() {
		if !strings.EqualFold(path.Base(p), "gp_workshop_mods.txt") {
			continue
		}
		for _, id := range parseCSVDigits(raw) {
			if seen[id] {
				continue
			}
			seen[id] = true
			out = append(out, corev1.InstanceBackupAddon{
				Repository: repo, Package: id, Title: id,
				InstallMode: corev1.AddonInstallModeSoulmaskWorkshop, TargetDir: targetDir, ArchivePath: p,
			})
		}
	}
	return out
}

func parseCSVDigits(raw string) []string {
	var out []string
	for _, part := range strings.Split(raw, ",") {
		tok := strings.TrimSpace(part)
		if isDigitsOnly(tok) {
			out = append(out, tok)
		}
	}
	return out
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
