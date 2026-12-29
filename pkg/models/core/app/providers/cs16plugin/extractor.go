package cs16plugin

import (
	"path"
	"strings"

	corev1 "github.com/smartcat999/game-panel-cloud/pkg/apis/core/v1"
	"github.com/smartcat999/game-panel-cloud/pkg/models/core/app/driver"
)

func init() {
	driver.RegisterAddonExtractor(&extractor{})
}

type extractor struct {
	driver.BaseExtractor
}

func (*extractor) Mode() string  { return corev1.AddonInstallModeCS16Plugin }
func (*extractor) Priority() int { return 39 }

func (*extractor) InferBinding(ctx *driver.ExtractContext) *corev1.AppAddonBinding {
	for _, f := range ctx.RelBinaryPaths() {
		low := strings.ToLower(f)
		if strings.HasPrefix(low, "cstrike/addons/metamod/") ||
			strings.HasPrefix(low, "cstrike/addons/amxmodx/") ||
			strings.HasPrefix(low, "cstrike/addons/yapb/") {
			return &corev1.AppAddonBinding{InstallMode: corev1.AddonInstallModeCS16Plugin, TargetDir: "cstrike/addons"}
		}
	}
	return nil
}

func (*extractor) Extract(ctx *driver.ExtractContext, binding *corev1.AppAddonBinding) []corev1.InstanceBackupAddon {
	repo, rawTarget := "", ""
	if binding != nil {
		repo, rawTarget = binding.Repository, binding.TargetDir
	}
	targetDir := driver.FirstNonEmpty(rawTarget, "cstrike/addons")
	normTarget := strings.Trim(strings.ToLower(targetDir), "/")
	paths := ctx.RelBinaryPaths()
	var out []corev1.InstanceBackupAddon
	for _, marker := range []struct{ sub, pkg, title string }{
		{normTarget + "/metamod/", "metamod-r", "Metamod-R"},
		{normTarget + "/amxmodx/", "amxmodx-base", "AMX Mod X"},
		{normTarget + "/yapb/", "yapb", "YaPB Bot"},
	} {
		if hasAnyPrefix(paths, marker.sub) {
			out = append(out, corev1.InstanceBackupAddon{
				Repository: repo, Package: marker.pkg, Title: marker.title,
				InstallMode: corev1.AddonInstallModeCS16Plugin, TargetDir: targetDir,
				ArchivePath: strings.TrimSuffix(marker.sub, "/"),
			})
		}
	}
	return append(out, extractCustomAMXX(paths, repo, targetDir, normTarget)...)
}

func hasAnyPrefix(paths []string, pfx string) bool {
	for _, f := range paths {
		if strings.HasPrefix(strings.ToLower(f), pfx) {
			return true
		}
	}
	return false
}

func extractCustomAMXX(paths []string, repo, targetDir, normTarget string) []corev1.InstanceBackupAddon {
	pfx := normTarget + "/amxmodx/plugins/"
	var out []corev1.InstanceBackupAddon
	seen := map[string]bool{}
	for _, f := range paths {
		low := strings.ToLower(f)
		if !strings.HasPrefix(low, pfx) || !strings.HasSuffix(low, ".amxx") {
			continue
		}
		name := strings.TrimSuffix(path.Base(f), path.Ext(f))
		if name == "" || seen[strings.ToLower(name)] {
			continue
		}
		seen[strings.ToLower(name)] = true
		out = append(out, corev1.InstanceBackupAddon{
			Repository: repo, Package: name, Title: name,
			InstallMode: corev1.AddonInstallModeCS16Plugin, TargetDir: targetDir, ArchivePath: f,
		})
	}
	return out
}
