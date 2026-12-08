package barotraumaworkshop

import (
	"path"
	"regexp"
	"strings"

	corev1 "github.com/smartcat999/game-panel-cloud/pkg/apis/core/v1"
	"github.com/smartcat999/game-panel-cloud/pkg/models/core/app/driver"
)

const defaultTargetDir = "LocalMods"

var pkgAttrRe = regexp.MustCompile(`(?i)path\s*=\s*["']([^"']*localmods/([0-9]+)/[^"']*filelist\.xml)["']`)

func init() {
	driver.RegisterAddonExtractor(&extractor{})
}

type extractor struct {
	driver.BaseExtractor
}

func (*extractor) Mode() string  { return corev1.AddonInstallModeBarotraumaWorkshop }
func (*extractor) Priority() int { return 31 }

func (*extractor) NormalizePackageID(pkg string) string {
	return driver.StripWorkshopPrefix(pkg)
}

func (*extractor) InferBinding(ctx *driver.ExtractContext) *corev1.AppAddonBinding {
	for p, raw := range ctx.RelTextFiles() {
		if strings.EqualFold(path.Base(p), "config_player.xml") && len(parseConfigPlayerIDs(raw)) > 0 {
			return &corev1.AppAddonBinding{InstallMode: corev1.AddonInstallModeBarotraumaWorkshop, TargetDir: defaultTargetDir}
		}
	}
	for _, rel := range ctx.RelBinaryPaths() {
		if _, ok := extractWorkshopIDFromPath(rel); ok {
			return &corev1.AppAddonBinding{InstallMode: corev1.AddonInstallModeBarotraumaWorkshop, TargetDir: defaultTargetDir}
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
	addID := func(id, archPath string) {
		if seen[id] {
			return
		}
		seen[id] = true
		out = append(out, corev1.InstanceBackupAddon{
			Repository: repo, Package: id, Title: id,
			InstallMode: corev1.AddonInstallModeBarotraumaWorkshop, TargetDir: targetDir, ArchivePath: archPath,
		})
	}
	extractFromConfigPlayer(ctx, addID)
	extractFromLocalMods(ctx, addID)
	return out
}

func extractFromConfigPlayer(ctx *driver.ExtractContext, addID func(id, archPath string)) {
	for _, p := range ctx.SortedTextKeys() {
		rel, ok := driver.RelUnderArchiveSource(p, ctx.SourcePath)
		if !ok || !strings.EqualFold(path.Base(rel), "config_player.xml") {
			continue
		}
		for _, id := range parseConfigPlayerIDs(ctx.TextFiles[p]) {
			addID(id, rel)
		}
	}
}

func extractFromLocalMods(ctx *driver.ExtractContext, addID func(id, archPath string)) {
	for _, p := range ctx.SortedTextKeys() {
		rel, ok := driver.RelUnderArchiveSource(p, ctx.SourcePath)
		if !ok {
			continue
		}
		if id, ok := extractWorkshopIDFromPath(rel); ok {
			addID(id, rel)
		}
	}
	for _, rel := range ctx.RelBinaryPaths() {
		if id, ok := extractWorkshopIDFromPath(rel); ok {
			addID(id, rel)
		}
	}
}

func parseConfigPlayerIDs(raw string) []string {
	var out []string
	for _, m := range pkgAttrRe.FindAllStringSubmatch(strings.ReplaceAll(raw, "\\", "/"), -1) {
		if len(m) >= 3 && isDigitsOnly(m[2]) {
			out = append(out, m[2])
		}
	}
	return out
}

func extractWorkshopIDFromPath(rel string) (string, bool) {
	low := strings.ToLower(strings.TrimLeft(strings.ReplaceAll(rel, "\\", "/"), "/"))
	const prefix = "localmods/"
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
