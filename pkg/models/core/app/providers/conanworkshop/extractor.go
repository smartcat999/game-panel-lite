package conanworkshop

import (
	"path"
	"strings"

	corev1 "github.com/smartcat999/game-panel-cloud/pkg/apis/core/v1"
	"github.com/smartcat999/game-panel-cloud/pkg/models/core/app/driver"
)

const defaultTargetDir = "ConanSandbox/Mods"

func init() {
	driver.RegisterAddonExtractor(&extractor{})
}

type extractor struct {
	driver.BaseExtractor
}

func (*extractor) Mode() string  { return corev1.AddonInstallModeConanWorkshop }
func (*extractor) Priority() int { return 27 }

func (*extractor) NormalizePackageID(pkg string) string {
	return driver.StripWorkshopPrefix(pkg)
}

func (*extractor) InferBinding(ctx *driver.ExtractContext) *corev1.AppAddonBinding {
	for p, raw := range ctx.RelTextFiles() {
		if strings.EqualFold(path.Base(p), "modlist.txt") && len(parseModlistIDs(raw)) > 0 {
			return &corev1.AppAddonBinding{InstallMode: corev1.AddonInstallModeConanWorkshop, TargetDir: defaultTargetDir}
		}
	}
	for _, f := range ctx.RelBinaryPaths() {
		if _, ok := extractWorkshopIDFromPakPath(f); ok {
			return &corev1.AppAddonBinding{InstallMode: corev1.AddonInstallModeConanWorkshop, TargetDir: defaultTargetDir}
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
			InstallMode: corev1.AddonInstallModeConanWorkshop, TargetDir: targetDir, ArchivePath: archPath,
		})
	}
	extractFromModlist(ctx, addID)
	extractFromBinaryPaks(ctx, addID)
	return out
}

func extractFromModlist(ctx *driver.ExtractContext, addID func(id, archPath string)) {
	for _, p := range ctx.SortedTextKeys() {
		rel, ok := driver.RelUnderArchiveSource(p, ctx.SourcePath)
		if !ok || !strings.EqualFold(path.Base(rel), "modlist.txt") {
			continue
		}
		for _, id := range parseModlistIDs(ctx.TextFiles[p]) {
			addID(id, rel)
		}
	}
}

func extractFromBinaryPaks(ctx *driver.ExtractContext, addID func(id, archPath string)) {
	for _, rel := range ctx.RelBinaryPaths() {
		if id, ok := extractWorkshopIDFromPakPath(rel); ok {
			addID(id, rel)
		}
	}
}

func parseModlistIDs(raw string) []string {
	var out []string
	for _, line := range strings.Split(strings.ReplaceAll(raw, "\r\n", "\n"), "\n") {
		tok := strings.TrimSpace(strings.TrimPrefix(strings.TrimSpace(line), "*"))
		tok = strings.ReplaceAll(tok, "\\", "/")
		if tok == "" || strings.HasPrefix(tok, "#") {
			continue
		}
		first, _, _ := strings.Cut(strings.TrimLeft(tok, "/"), "/")
		if isDigitsOnly(first) && strings.HasSuffix(strings.ToLower(tok), ".pak") {
			out = append(out, first)
		}
	}
	return out
}

func extractWorkshopIDFromPakPath(rel string) (string, bool) {
	low := strings.ToLower(strings.TrimLeft(rel, "/"))
	const prefix = "conansandbox/mods/"
	idx := strings.Index(low, prefix)
	if idx < 0 || !strings.HasSuffix(low, ".pak") {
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
