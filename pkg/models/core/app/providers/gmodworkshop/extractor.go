package gmodworkshop

import (
	"path"
	"regexp"
	"strings"

	corev1 "github.com/smartcat999/game-panel-cloud/pkg/apis/core/v1"
	"github.com/smartcat999/game-panel-cloud/pkg/models/core/app/driver"
)

const (
	defaultTargetDir = "garrysmod/addons"
	wsDirPrefix      = "gp_ws_"
)

var addWorkshopRe = regexp.MustCompile(`resource\.AddWorkshop\s*\(\s*["'](\d+)["']\s*\)`)

func init() {
	driver.RegisterAddonExtractor(&extractor{})
}

type extractor struct {
	driver.BaseExtractor
}

func (*extractor) Mode() string  { return corev1.AddonInstallModeGModWorkshop }
func (*extractor) Priority() int { return 24 }

func (*extractor) NormalizePackageID(pkg string) string {
	return driver.StripWorkshopPrefix(pkg)
}

func (*extractor) InferBinding(ctx *driver.ExtractContext) *corev1.AppAddonBinding {
	for p := range ctx.RelTextFiles() {
		if strings.EqualFold(path.Base(p), "gp_workshop_resources.lua") {
			return &corev1.AppAddonBinding{InstallMode: corev1.AddonInstallModeGModWorkshop, TargetDir: defaultTargetDir}
		}
	}
	for _, f := range ctx.RelBinaryPaths() {
		if _, _, ok := parseGModWorkshopDir(f, defaultTargetDir+"/"); ok {
			return &corev1.AppAddonBinding{InstallMode: corev1.AddonInstallModeGModWorkshop, TargetDir: defaultTargetDir}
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
		if !isDigitsOnly(id) || seen[id] {
			return
		}
		seen[id] = true
		out = append(out, corev1.InstanceBackupAddon{
			Repository: repo, Package: id, Title: id,
			InstallMode: corev1.AddonInstallModeGModWorkshop, TargetDir: targetDir, ArchivePath: archPath,
		})
	}
	for p, raw := range ctx.RelTextFiles() {
		if !strings.EqualFold(path.Base(p), "gp_workshop_resources.lua") {
			continue
		}
		for _, m := range addWorkshopRe.FindAllStringSubmatch(raw, -1) {
			if len(m) == 2 {
				add(m[1], p)
			}
		}
	}
	prefix := strings.ToLower(strings.Trim(targetDir, "/")) + "/"
	for _, f := range ctx.RelBinaryPaths() {
		if wid, archPath, ok := parseGModWorkshopDir(f, prefix); ok {
			add(wid, archPath)
		}
	}
	return out
}

func parseGModWorkshopDir(f, targetPrefix string) (string, string, bool) {
	low := strings.ToLower(f)
	if !strings.HasPrefix(low, targetPrefix+wsDirPrefix) {
		return "", "", false
	}
	rest := f[len(targetPrefix):]
	seg, _, _ := strings.Cut(rest, "/")
	wid := strings.TrimPrefix(seg, wsDirPrefix)
	if !isDigitsOnly(wid) {
		return "", "", false
	}
	return wid, strings.TrimSuffix(targetPrefix, "/") + "/" + seg, true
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
