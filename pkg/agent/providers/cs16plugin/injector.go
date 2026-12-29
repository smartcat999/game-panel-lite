package cs16plugin

import (
	"fmt"
	"io/fs"
	"os"
	"path/filepath"
	"strings"

	"github.com/smartcat999/game-panel-cloud/pkg/agent/driver"
	corev1 "github.com/smartcat999/game-panel-cloud/pkg/apis/core/v1"
	registryv1 "github.com/smartcat999/game-panel-cloud/pkg/apis/registry/v1"
	"github.com/smartcat999/game-panel-cloud/pkg/infra/volume"
)

const stateKey = corev1.AddonInstallModeCS16Plugin + ":state"

type cs16PluginState struct {
	hasMetamod bool
	hasAMXModX bool
	hasYaPB    bool
}

func init() {
	driver.RegisterAddonInjector(&Injector{})
}

// Injector installs Metamod-R, AMX Mod X, YaPB, ReHLDS, ReGameDLL_CS, AMXX plugins, and custom BSP maps.
type Injector struct{}

// Mode returns the canonical cs16_plugin addon installMode identifier.
func (*Injector) Mode() string { return corev1.AddonInstallModeCS16Plugin }

// Inject materializes a CS 1.6 plugin or map archive into ws.Root.
func (*Injector) Inject(ws *driver.WorkspaceContext, addon corev1.InstanceAddon, meta *driver.CachedArtifactMeta) error {
	targetDir := driver.ResolveTargetDir(addon.TargetDir, "cstrike/addons")
	cstrikeRoot := resolveCStrikeRoot(targetDir)
	force := ws.ForceReplaceAddon(meta.Coordinate, meta.Digest) || ws.ServerReplaced
	if meta.ArchiveFormat != registryv1.ArchiveFormatZip && meta.ArchiveFormat != registryv1.ArchiveFormatTarGz {
		return fmt.Errorf("cs16_plugin addon %s requires zip or tar.gz archive, got %q", meta.Coordinate, meta.ArchiveFormat)
	}
	srcDir := ws.BlobExtractedDir(meta.HexDigest)
	st := driver.GetOrInitState(ws, stateKey, func() *cs16PluginState { return &cs16PluginState{} })
	detectPluginKind(addon.Package, srcDir, st)
	return walkAndMaterializeCS16Archive(ws, srcDir, cstrikeRoot, targetDir, force)
}

// Finalize ensures cstrike/liblist.gam and addons/metamod/plugins.ini match installed CS 1.6 plugins.
func (*Injector) Finalize(ws *driver.WorkspaceContext) error {
	st := driver.GetOrInitState(ws, stateKey, func() *cs16PluginState { return &cs16PluginState{} })
	hasYaPB := st.hasYaPB || hasFileInRoot(ws.Root, yapbSoRelPath)
	if hasYaPB {
		ensureYaPBRuntimeDirs(ws.Root)
	}
	if st.hasMetamod || hasFileInRoot(ws.Root, metamodSoRelPath) {
		if err := patchLiblistMetamod(ws.Root); err != nil {
			return err
		}
		return syncMetamodPluginsINI(ws.Root, st.hasAMXModX || hasFileInRoot(ws.Root, amxxSoRelPath), hasYaPB)
	}
	return unpatchLiblistMetamod(ws.Root)
}

// Cleanup restores cstrike/liblist.gam and removes managed plugins.ini lines when all cs16_plugin addons are removed.
func (*Injector) Cleanup(root *os.Root, _ driver.AddonsManifest) {
	_ = unpatchLiblistMetamod(root)
	_ = syncMetamodPluginsINI(root, false, false)
}

func walkAndMaterializeCS16Archive(ws *driver.WorkspaceContext, srcDir, cstrikeRoot, addonsDir string, force bool) error {
	return filepath.WalkDir(srcDir, func(srcPath string, d fs.DirEntry, err error) error {
		if err != nil || d.IsDir() || d.Type()&fs.ModeSymlink != 0 {
			return err
		}
		rel := relSlash(srcDir, srcPath)
		if rel == "" || shouldSkipArchiveMeta(rel) {
			return nil
		}
		dstRel := mapCS16ArchivePath(rel, cstrikeRoot, addonsDir)
		if dstRel == "" || isYaPBRuntimeDir(dstRel) {
			return nil
		}
		if info, infoErr := d.Info(); infoErr == nil && info.Size() == 0 {
			if dstInfo, dstErr := ws.Root.Stat(dstRel); dstErr == nil && dstInfo.IsDir() {
				return nil
			}
		}
		if isPreservedCS16Config(dstRel) {
			return materializeIfAbsent(ws, srcPath, dstRel)
		}
		if err := materializeFile(ws, srcPath, dstRel, force); err != nil {
			return fmt.Errorf("materialize cs16 plugin file %q: %w", dstRel, err)
		}
		if ws.Next != nil {
			ws.Next.Files = driver.AppendUniqueStr(ws.Next.Files, dstRel)
		}
		return nil
	})
}

func detectPluginKind(pkg, srcDir string, st *cs16PluginState) {
	low := strings.ToLower(strings.TrimSpace(pkg))
	if low == "metamod-r" || low == "metamod" {
		st.hasMetamod = true
	}
	if strings.HasPrefix(low, "amxmodx") {
		st.hasAMXModX = true
	}
	if low == "yapb" {
		st.hasYaPB = true
	}
	_ = filepath.WalkDir(srcDir, func(p string, d fs.DirEntry, err error) error {
		if err != nil || d.IsDir() {
			return nil
		}
		base := strings.ToLower(d.Name())
		switch base {
		case "metamod_i386.so", "metamod.so":
			st.hasMetamod = true
		case "amxmodx_mm_i386.so":
			st.hasAMXModX = true
		case "yapb.so":
			st.hasYaPB = true
		}
		return nil
	})
}

func resolveCStrikeRoot(addonsTargetDir string) string {
	clean := strings.Trim(driver.CleanWorkspaceRelPath(addonsTargetDir), "/")
	if before, ok := strings.CutSuffix(clean, "/addons"); ok && before != "" {
		return before
	}
	if clean == "" || clean == "addons" {
		return "cstrike"
	}
	return clean
}

func mapCS16ArchivePath(rel, cstrikeRoot, addonsDir string) string {
	clean := driver.CleanWorkspaceRelPath(rel)
	if clean == "" {
		return ""
	}
	low := strings.ToLower(clean)
	// ReHLDS / ReGameDLL_CS zip layout: bin/linux32/...
	if idx := strings.Index(low, "bin/linux32/"); idx >= 0 {
		rest := clean[idx+len("bin/linux32/"):]
		return mapReHLDSLinuxPath(rest, cstrikeRoot)
	}
	if strings.Contains(low, "bin/win32/") || strings.HasSuffix(low, ".dll") || strings.HasSuffix(low, ".pdb") {
		return ""
	}
	if idx := findFoldSubpath(clean, "cstrike/"); idx >= 0 {
		if rest := clean[idx+len("cstrike/"):]; rest != "" {
			return cstrikeRoot + "/" + rest
		}
	}
	for _, seg := range []struct{ pfx, dst string }{
		{"addons/", addonsDir + "/"},
		{"amxmodx/", addonsDir + "/amxmodx/"},
		{"yapb/", addonsDir + "/yapb/"},
		{"metamod/", addonsDir + "/metamod/"},
		{"maps/", cstrikeRoot + "/maps/"},
		{"sound/", cstrikeRoot + "/sound/"},
		{"models/", cstrikeRoot + "/models/"},
		{"sprites/", cstrikeRoot + "/sprites/"},
	} {
		if idx := findFoldSubpath(clean, seg.pfx); idx >= 0 {
			if rest := clean[idx+len(seg.pfx):]; rest != "" {
				return seg.dst + rest
			}
		}
	}
	if strings.HasSuffix(low, ".amxx") {
		return addonsDir + "/amxmodx/plugins/" + filepath.Base(clean)
	}
	if strings.HasSuffix(low, ".bsp") {
		return cstrikeRoot + "/maps/" + filepath.Base(clean)
	}
	return ""
}

func mapReHLDSLinuxPath(rest, cstrikeRoot string) string {
	low := strings.ToLower(rest)
	if strings.HasPrefix(low, "cstrike/") {
		return cstrikeRoot + "/" + rest[len("cstrike/"):]
	}
	if low == "cs.so" {
		return cstrikeRoot + "/dlls/cs.so"
	}
	return rest
}

func findFoldSubpath(clean, sub string) int {
	low := strings.ToLower(clean)
	if strings.HasPrefix(low, sub) {
		return 0
	}
	if pos := strings.Index(low, "/"+sub); pos >= 0 {
		return pos + 1
	}
	return -1
}

func isPreservedCS16Config(dstRel string) bool {
	low := strings.ToLower(dstRel)
	return (strings.Contains(low, "/amxmodx/configs/") || strings.Contains(low, "/yapb/conf/")) &&
		(strings.HasSuffix(low, ".ini") || strings.HasSuffix(low, ".cfg"))
}

func materializeIfAbsent(ws *driver.WorkspaceContext, srcPath, dstRel string) error {
	if _, err := ws.Root.Stat(dstRel); err == nil {
		return nil
	}
	return materializeFile(ws, srcPath, dstRel, true)
}

func materializeFile(ws *driver.WorkspaceContext, srcPath, dstRel string, force bool) error {
	return volume.MaterializeFileInRoot(srcPath, ws.Root, dstRel, volume.MaterializeOptions{
		ForceReplace:   force,
		RequireReflink: ws.RequireReflink,
		DisableReflink: ws.DisableReflink,
	})
}

func relSlash(base, target string) string {
	rel, err := filepath.Rel(base, target)
	if err != nil {
		return ""
	}
	return filepath.ToSlash(rel)
}

func shouldSkipArchiveMeta(rel string) bool {
	base := filepath.Base(rel)
	return base == ".gp-extracted-ok" || base == ".DS_Store" || strings.HasPrefix(rel, "__MACOSX/")
}
