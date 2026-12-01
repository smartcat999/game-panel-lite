package gmodworkshop

import (
	"fmt"
	"io/fs"
	"os"
	"path/filepath"
	"slices"
	"strings"

	"github.com/smartcat999/game-panel-cloud/pkg/agent/driver"
	corev1 "github.com/smartcat999/game-panel-cloud/pkg/apis/core/v1"
	registryv1 "github.com/smartcat999/game-panel-cloud/pkg/apis/registry/v1"
	"github.com/smartcat999/game-panel-cloud/pkg/infra/volume"
)

const (
	stateKey           = corev1.AddonInstallModeGModWorkshop + ":state"
	defaultAddonsDir   = "garrysmod/addons"
	workshopLuaRelPath = "garrysmod/lua/autorun/server/gp_workshop_resources.lua"
)

type gmodWorkshopState struct {
	ids []string
}

func init() {
	driver.RegisterAddonInjector(&Injector{})
}

// Injector extracts GMod Workshop .gma/tree addons into garrysmod/addons and writes resource.AddWorkshop().
type Injector struct{}

// Mode returns the canonical gmod_workshop addon installMode identifier.
func (*Injector) Mode() string {
	return corev1.AddonInstallModeGModWorkshop
}

// Inject extracts GMAD packages or materializes addon trees under garrysmod/addons/gp_ws_<id>.
func (*Injector) Inject(ws *driver.WorkspaceContext, addon corev1.InstanceAddon, meta *driver.CachedArtifactMeta) error {
	wid := strings.TrimSpace(addon.Package)
	if !isDigitsOnly(wid) {
		return fmt.Errorf("gmod_workshop addon %q requires a numeric Steam Workshop ID", addon.Package)
	}
	targetDir := driver.ResolveTargetDir(addon.TargetDir, defaultAddonsDir)
	addonDir := targetDir + "/gp_ws_" + wid
	force := ws.ForceReplaceAddon(meta.Coordinate, meta.Digest)
	if err := materializeGModPayload(ws, addonDir, meta, force); err != nil {
		return err
	}
	ws.Next.Dirs = driver.AppendUniqueStr(ws.Next.Dirs, addonDir)
	st := driver.GetOrInitState(ws, stateKey, func() *gmodWorkshopState { return &gmodWorkshopState{} })
	st.ids = driver.AppendUniqueStr(st.ids, wid)
	ws.Next.Files = driver.AppendUniqueStr(ws.Next.Files, workshopLuaRelPath)
	return nil
}

// Finalize writes garrysmod/lua/autorun/server/gp_workshop_resources.lua with resource.AddWorkshop calls.
func (*Injector) Finalize(ws *driver.WorkspaceContext) error {
	st := driver.GetOrInitState(ws, stateKey, func() *gmodWorkshopState { return &gmodWorkshopState{} })
	return volume.WriteFileAtomicInRoot(ws.Root, workshopLuaRelPath, buildWorkshopLua(st.ids), 0o644)
}

// Cleanup removes garrysmod/lua/autorun/server/gp_workshop_resources.lua when all GMod addons are removed.
func (*Injector) Cleanup(root *os.Root, _ driver.AddonsManifest) {
	if root != nil {
		_ = root.Remove(filepath.FromSlash(workshopLuaRelPath))
	}
}

func materializeGModPayload(ws *driver.WorkspaceContext, addonDir string, meta *driver.CachedArtifactMeta, force bool) error {
	if meta.ArchiveFormat != registryv1.ArchiveFormatTarGz && meta.ArchiveFormat != registryv1.ArchiveFormatZip {
		srcFile := ws.BlobFilePath(meta.HexDigest)
		if strings.HasSuffix(strings.ToLower(meta.FileName), ".gma") || isGMADFile(srcFile) {
			return extractGMAFileInRoot(srcFile, ws.Root, addonDir, force)
		}
		return fmt.Errorf("gmod_workshop artifact %s requires .gma or archive payload", meta.Coordinate)
	}
	srcDir := ws.BlobExtractedDir(meta.HexDigest)
	gmaFiles, err := findGMAFiles(srcDir)
	if err != nil {
		return err
	}
	if len(gmaFiles) > 0 {
		for _, gmaPath := range gmaFiles {
			if err := extractGMAFileInRoot(gmaPath, ws.Root, addonDir, force); err != nil {
				return fmt.Errorf("extract gmad %s for %s: %w", filepath.Base(gmaPath), meta.Coordinate, err)
			}
		}
		return nil
	}
	materialized, err := volume.MaterializeTreeInRoot(srcDir, ws.Root, addonDir, volume.MaterializeOptions{
		ForceReplace:   force,
		RequireReflink: ws.RequireReflink,
		DisableReflink: ws.DisableReflink,
	})
	if err != nil {
		return fmt.Errorf("materialize gmod_workshop addon %s: %w", meta.Coordinate, err)
	}
	if len(materialized) == 0 {
		return fmt.Errorf("gmod_workshop addon %s extracted zero files", meta.Coordinate)
	}
	return nil
}

func findGMAFiles(srcDir string) ([]string, error) {
	var found []string
	err := filepath.WalkDir(srcDir, func(p string, d fs.DirEntry, walkErr error) error {
		if walkErr != nil || d.IsDir() {
			return walkErr
		}
		if strings.HasSuffix(strings.ToLower(d.Name()), ".gma") {
			found = append(found, p)
		}
		return nil
	})
	slices.Sort(found)
	return found, err
}

func buildWorkshopLua(ids []string) []byte {
	var b strings.Builder
	b.WriteString("-- Managed by GamePanel Cloud\n")
	for _, id := range ids {
		fmt.Fprintf(&b, "resource.AddWorkshop(%q)\n", id)
	}
	return []byte(b.String())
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
