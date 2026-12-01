package conanworkshop

import (
	"fmt"
	"os"
	"path/filepath"
	"slices"
	"strings"

	"github.com/smartcat999/game-panel-cloud/pkg/agent/driver"
	corev1 "github.com/smartcat999/game-panel-cloud/pkg/apis/core/v1"
	"github.com/smartcat999/game-panel-cloud/pkg/infra/volume"
)

const (
	stateKey         = corev1.AddonInstallModeConanWorkshop + ":state"
	defaultTargetDir = "ConanSandbox/Mods"
	modlistFileName  = "modlist.txt"
)

type conanWorkshopState struct {
	targetDir string
	paks      []string
}

func init() {
	driver.RegisterAddonInjector(&Injector{})
}

// Injector materializes Conan Exiles Steam Workshop .pak trees and writes ordered modlist.txt.
type Injector struct{}

// Mode returns the canonical conan_workshop addon installMode identifier.
func (*Injector) Mode() string {
	return corev1.AddonInstallModeConanWorkshop
}

// Inject validates wid, materializes the mod directory, and records ordered .pak entries.
func (*Injector) Inject(ws *driver.WorkspaceContext, addon corev1.InstanceAddon, meta *driver.CachedArtifactMeta) error {
	wid := strings.TrimSpace(addon.Package)
	if !isDigitsOnly(wid) {
		return fmt.Errorf("conan_workshop addon %q requires a numeric Steam Workshop ID", addon.Package)
	}
	targetDir := driver.ResolveTargetDir(addon.TargetDir, defaultTargetDir)
	itemSubDir := targetDir + "/" + wid
	srcDir := ws.BlobExtractedDir(meta.HexDigest)
	materialized, err := volume.MaterializeTreeInRoot(srcDir, ws.Root, itemSubDir, volume.MaterializeOptions{
		ForceReplace:   ws.ForceReplaceAddon(meta.Coordinate, meta.Digest),
		RequireReflink: ws.RequireReflink,
		DisableReflink: ws.DisableReflink,
	})
	if err != nil {
		return fmt.Errorf("materialize conan_workshop mod %s: %w", meta.Coordinate, err)
	}
	paks := collectModlistPaks(wid, materialized)
	if len(paks) == 0 {
		return fmt.Errorf("conan_workshop mod %s materialized zero .pak files", meta.Coordinate)
	}
	ws.Next.Dirs = driver.AppendUniqueStr(ws.Next.Dirs, itemSubDir)
	modlistRel := targetDir + "/" + modlistFileName
	ws.Next.Files = driver.AppendUniqueStr(ws.Next.Files, modlistRel)
	st := driver.GetOrInitState(ws, stateKey, func() *conanWorkshopState { return &conanWorkshopState{targetDir: targetDir} })
	if st.targetDir == "" {
		st.targetDir = targetDir
	}
	for _, pak := range paks {
		st.paks = driver.AppendUniqueStr(st.paks, pak)
	}
	return nil
}

// Finalize writes ConanSandbox/Mods/modlist.txt atomically with ordered relative .pak paths.
func (*Injector) Finalize(ws *driver.WorkspaceContext) error {
	st := driver.GetOrInitState(ws, stateKey, func() *conanWorkshopState {
		return &conanWorkshopState{targetDir: defaultTargetDir}
	})
	targetDir := driver.FirstNonEmpty(st.targetDir, defaultTargetDir)
	content := strings.Join(st.paks, "\n") + "\n"
	return volume.WriteFileAtomicInRoot(ws.Root, targetDir+"/"+modlistFileName, []byte(content), 0o644)
}

// Cleanup removes default ConanSandbox/Mods/modlist.txt when all Conan addons are removed.
func (*Injector) Cleanup(root *os.Root, _ driver.AddonsManifest) {
	if root != nil {
		_ = root.Remove(filepath.FromSlash(defaultTargetDir + "/" + modlistFileName))
	}
}

func collectModlistPaks(wid string, materialized []string) []string {
	var paks []string
	for _, rel := range materialized {
		slash := filepath.ToSlash(strings.TrimLeft(rel, "/\\"))
		if strings.HasSuffix(strings.ToLower(slash), ".pak") {
			paks = append(paks, wid+"/"+slash)
		}
	}
	slices.Sort(paks)
	return paks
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
