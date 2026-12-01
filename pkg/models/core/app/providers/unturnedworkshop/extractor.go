package unturnedworkshop

import (
	"encoding/json"
	"path"
	"strconv"
	"strings"

	corev1 "github.com/smartcat999/game-panel-cloud/pkg/apis/core/v1"
	"github.com/smartcat999/game-panel-cloud/pkg/models/core/app/driver"
)

const (
	defaultTargetDir = "Servers/Default/Workshop/Steam/content/304930"
	contentMarker    = "workshop/steam/content/304930/"
)

func init() {
	driver.RegisterAddonExtractor(&extractor{})
}

type extractor struct {
	driver.BaseExtractor
}

func (*extractor) Mode() string  { return corev1.AddonInstallModeUnturnedWorkshop }
func (*extractor) Priority() int { return 22 }

func (*extractor) NormalizePackageID(pkg string) string {
	return driver.StripWorkshopPrefix(pkg)
}

func (*extractor) InferBinding(ctx *driver.ExtractContext) *corev1.AppAddonBinding {
	for p := range ctx.RelTextFiles() {
		if strings.EqualFold(path.Base(p), "WorkshopDownloadConfig.json") {
			return &corev1.AppAddonBinding{InstallMode: corev1.AddonInstallModeUnturnedWorkshop, TargetDir: defaultTargetDir}
		}
	}
	for _, f := range ctx.RelBinaryPaths() {
		if strings.Contains(strings.ToLower(f), contentMarker) {
			return &corev1.AppAddonBinding{InstallMode: corev1.AddonInstallModeUnturnedWorkshop, TargetDir: defaultTargetDir}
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
			InstallMode: corev1.AddonInstallModeUnturnedWorkshop, TargetDir: targetDir, ArchivePath: archPath,
		})
	}
	scanConfigFiles(ctx.RelTextFiles(), add)
	scanWorkshopDirs(ctx.RelBinaryPaths(), add)
	return out
}

func scanConfigFiles(textFiles map[string]string, add func(id, archPath string)) {
	for p, raw := range textFiles {
		if !strings.EqualFold(path.Base(p), "WorkshopDownloadConfig.json") {
			continue
		}
		var cfg struct {
			FileIDs []uint64 `json:"File_IDs"`
		}
		if json.Unmarshal([]byte(raw), &cfg) != nil {
			continue
		}
		for _, id := range cfg.FileIDs {
			if id > 0 {
				add(strconv.FormatUint(id, 10), p)
			}
		}
	}
}

func scanWorkshopDirs(paths []string, add func(id, archPath string)) {
	for _, f := range paths {
		low := strings.ToLower(f)
		idx := strings.Index(low, contentMarker)
		if idx < 0 {
			continue
		}
		rest := f[idx+len(contentMarker):]
		wid, _, _ := strings.Cut(rest, "/")
		if isDigitsOnly(wid) {
			add(wid, f[:idx+len(contentMarker)]+wid)
		}
	}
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
