package starboundworkshop

import (
	"fmt"
	"io/fs"
	"path/filepath"
	"slices"
	"strings"

	"github.com/smartcat999/game-panel-cloud/pkg/agent/driver"
	corev1 "github.com/smartcat999/game-panel-cloud/pkg/apis/core/v1"
	"github.com/smartcat999/game-panel-cloud/pkg/infra/volume"
)

const defaultTargetDir = "mods"

func init() {
	driver.RegisterAddonInjector(&Injector{})
}

// Injector materializes Starbound Workshop .pak archives as uniquely named mods/<wid>.pak (avoiding contents.pak collisions).
type Injector struct {
	driver.BaseInjector
}

// Mode returns the canonical starbound_workshop addon installMode identifier.
func (*Injector) Mode() string {
	return corev1.AddonInstallModeStarboundWorkshop
}

// Inject locates .pak archives (e.g. contents.pak) and renames them under mods/<wid>.pak, or copies unpacked mod trees to mods/<wid>/.
func (*Injector) Inject(ws *driver.WorkspaceContext, addon corev1.InstanceAddon, meta *driver.CachedArtifactMeta) error {
	wid := strings.TrimSpace(addon.Package)
	if !isDigitsOnly(wid) {
		return fmt.Errorf("starbound_workshop addon %q requires a numeric Steam Workshop ID", addon.Package)
	}
	targetDir := driver.ResolveTargetDir(addon.TargetDir, defaultTargetDir)
	srcDir := ws.BlobExtractedDir(meta.HexDigest)
	force := ws.ForceReplaceAddon(meta.Coordinate, meta.Digest)
	paks := collectPakFiles(srcDir)
	if len(paks) > 0 {
		return injectPakFiles(ws, targetDir, wid, paks, meta.Coordinate, force)
	}
	itemSubDir := targetDir + "/" + wid
	if _, err := volume.MaterializeTreeInRoot(srcDir, ws.Root, itemSubDir, volume.MaterializeOptions{
		ForceReplace: force, RequireReflink: ws.RequireReflink, DisableReflink: ws.DisableReflink,
	}); err != nil {
		return fmt.Errorf("materialize starbound_workshop mod %s: %w", meta.Coordinate, err)
	}
	ws.Next.Dirs = driver.AppendUniqueStr(ws.Next.Dirs, itemSubDir)
	return nil
}

func injectPakFiles(ws *driver.WorkspaceContext, targetDir, wid string, paks []string, coord string, force bool) error {
	for idx, srcPath := range paks {
		name := wid + ".pak"
		if len(paks) > 1 {
			name = fmt.Sprintf("%s-%d.pak", wid, idx+1)
		}
		relFile := targetDir + "/" + name
		if err := volume.MaterializeFileInRoot(srcPath, ws.Root, relFile, volume.MaterializeOptions{
			ForceReplace: force, RequireReflink: ws.RequireReflink, DisableReflink: ws.DisableReflink,
		}); err != nil {
			return fmt.Errorf("materialize starbound_workshop pak %s: %w", coord, err)
		}
		ws.Next.Files = driver.AppendUniqueStr(ws.Next.Files, relFile)
	}
	return nil
}

func collectPakFiles(srcDir string) []string {
	var paks []string
	_ = filepath.WalkDir(srcDir, func(p string, d fs.DirEntry, err error) error {
		if err != nil || d.IsDir() || d.Type()&fs.ModeSymlink != 0 {
			return err
		}
		if strings.HasSuffix(strings.ToLower(d.Name()), ".pak") {
			paks = append(paks, p)
		}
		return nil
	})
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
