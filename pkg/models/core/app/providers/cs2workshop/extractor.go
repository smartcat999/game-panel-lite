package cs2workshop

import (
	"regexp"
	"strings"

	corev1 "github.com/smartcat999/game-panel-cloud/pkg/apis/core/v1"
	"github.com/smartcat999/game-panel-cloud/pkg/models/core/app/driver"
)

const cfgRelPath = "game/csgo/cfg/gp_workshop_maps.cfg"

var workshopLineRe = regexp.MustCompile(`(?i)^\s*//\s*host_workshop_map\s+([0-9A-Za-z._-]+)(?:\s+\(([^)]+)\))?`)

func init() {
	driver.RegisterAddonExtractor(&extractor{})
}

type extractor struct {
	driver.BaseExtractor
}

func (*extractor) Mode() string  { return corev1.AddonInstallModeCS2Workshop }
func (*extractor) Priority() int { return 37 }

func (*extractor) InferBinding(ctx *driver.ExtractContext) *corev1.AppAddonBinding {
	if _, _, ok := lookupWorkshopCFG(ctx); ok {
		return &corev1.AppAddonBinding{InstallMode: corev1.AddonInstallModeCS2Workshop, TargetDir: "game/csgo/cfg"}
	}
	return nil
}

func (*extractor) Extract(ctx *driver.ExtractContext, binding *corev1.AppAddonBinding) []corev1.InstanceBackupAddon {
	archPath, content, ok := lookupWorkshopCFG(ctx)
	if !ok || strings.TrimSpace(content) == "" {
		return nil
	}
	repo, targetDir := "", "game/csgo/cfg"
	if binding != nil {
		repo = binding.Repository
		targetDir = driver.FirstNonEmpty(binding.TargetDir, targetDir)
	}
	seen := make(map[string]bool)
	var out []corev1.InstanceBackupAddon
	for _, line := range strings.Split(strings.ReplaceAll(content, "\r\n", "\n"), "\n") {
		m := workshopLineRe.FindStringSubmatch(line)
		if len(m) < 2 {
			continue
		}
		id := strings.TrimSpace(m[1])
		if id == "" || seen[strings.ToLower(id)] {
			continue
		}
		seen[strings.ToLower(id)] = true
		title := id
		if len(m) >= 3 && strings.TrimSpace(m[2]) != "" {
			title = strings.TrimSpace(m[2])
		}
		out = append(out, corev1.InstanceBackupAddon{
			Repository:  repo,
			Package:     id,
			Title:       title,
			InstallMode: corev1.AddonInstallModeCS2Workshop,
			TargetDir:   targetDir,
			ArchivePath: archPath,
		})
	}
	return out
}

func lookupWorkshopCFG(ctx *driver.ExtractContext) (string, string, bool) {
	if ctx == nil {
		return "", "", false
	}
	for p, raw := range ctx.RelTextFiles() {
		low := strings.ToLower(strings.TrimLeft(p, "/"))
		if low == cfgRelPath || strings.HasSuffix(low, "/"+cfgRelPath) {
			return p, raw, true
		}
	}
	return "", "", false
}
