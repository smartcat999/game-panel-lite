package arkworkshop

import (
	"path"
	"strings"

	corev1 "github.com/smartcat999/game-panel-cloud/pkg/apis/core/v1"
	"github.com/smartcat999/game-panel-cloud/pkg/models/core/app/driver"
)

const defaultTargetDir = "ShooterGame/Content/Mods"

func init() {
	driver.RegisterAddonExtractor(&extractor{})
}

type extractor struct {
	driver.BaseExtractor
}

func (*extractor) Mode() string  { return corev1.AddonInstallModeARKWorkshop }
func (*extractor) Priority() int { return 26 }

func (*extractor) NormalizePackageID(pkg string) string {
	return driver.StripWorkshopPrefix(pkg)
}

func (*extractor) InferBinding(ctx *driver.ExtractContext) *corev1.AppAddonBinding {
	for p, raw := range ctx.RelTextFiles() {
		base := strings.ToLower(path.Base(p))
		if base == "gp_active_mods.txt" && len(parseCSVDigits(raw)) > 0 {
			return &corev1.AppAddonBinding{InstallMode: corev1.AddonInstallModeARKWorkshop, TargetDir: defaultTargetDir}
		}
		if base == "gameusersettings.ini" && len(extractActiveModsINI(raw)) > 0 {
			return &corev1.AppAddonBinding{InstallMode: corev1.AddonInstallModeARKWorkshop, TargetDir: defaultTargetDir}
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
	addList := func(ids []string, archPath string) {
		for _, id := range ids {
			if seen[id] {
				continue
			}
			seen[id] = true
			out = append(out, corev1.InstanceBackupAddon{
				Repository: repo, Package: id, Title: id,
				InstallMode: corev1.AddonInstallModeARKWorkshop, TargetDir: targetDir, ArchivePath: archPath,
			})
		}
	}
	for _, p := range ctx.SortedTextKeys() {
		raw := ctx.TextFiles[p]
		rel, ok := driver.RelUnderArchiveSource(p, ctx.SourcePath)
		if !ok {
			continue
		}
		switch strings.ToLower(path.Base(rel)) {
		case "gp_active_mods.txt":
			addList(parseCSVDigits(raw), rel)
		case "gameusersettings.ini":
			addList(extractActiveModsINI(raw), rel)
		}
	}
	return out
}

func extractActiveModsINI(raw string) []string {
	for _, line := range strings.Split(strings.ReplaceAll(raw, "\r\n", "\n"), "\n") {
		k, v, ok := strings.Cut(line, "=")
		if ok && strings.EqualFold(strings.TrimSpace(k), "ActiveMods") {
			return parseCSVDigits(v)
		}
	}
	return nil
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
