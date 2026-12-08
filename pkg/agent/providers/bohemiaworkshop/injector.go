package bohemiaworkshop

import (
	"fmt"
	"io/fs"
	"os"
	"path"
	"path/filepath"
	"strings"

	"github.com/smartcat999/game-panel-cloud/pkg/agent/driver"
	corev1 "github.com/smartcat999/game-panel-cloud/pkg/apis/core/v1"
	"github.com/smartcat999/game-panel-cloud/pkg/infra/volume"
)

const (
	stateKey              = corev1.AddonInstallModeBohemiaWorkshop + ":state"
	defaultTargetDir      = "mods"
	modsListFileRel       = "saves/gp_bohemia_mods.txt"
	keysDirRel            = "keys"
	blobExtractedOkMarker = ".gp-extracted-ok"
)

type bohemiaState struct {
	modDirs []string
}

func init() {
	driver.RegisterAddonInjector(&Injector{})
}

// Injector materializes DayZ/Arma 3 Workshop mods into lowercase mods/@<wid>/ trees, copies .bikey files to keys/, and writes saves/gp_bohemia_mods.txt.
type Injector struct{}

// Mode returns the canonical bohemia_workshop addon installMode identifier.
func (*Injector) Mode() string {
	return corev1.AddonInstallModeBohemiaWorkshop
}

// Inject lowercases all files under mods/@<wid>/, installs lowercase .bikey files into keys/, and records ordered mod paths.
func (*Injector) Inject(ws *driver.WorkspaceContext, addon corev1.InstanceAddon, meta *driver.CachedArtifactMeta) error {
	wid := strings.TrimSpace(addon.Package)
	if !isDigitsOnly(wid) {
		return fmt.Errorf("bohemia_workshop addon %q requires a numeric Steam Workshop ID", addon.Package)
	}
	targetDir := driver.ResolveTargetDir(addon.TargetDir, defaultTargetDir)
	modDir := targetDir + "/@" + wid
	srcDir := ws.BlobExtractedDir(meta.HexDigest)
	force := ws.ForceReplaceAddon(meta.Coordinate, meta.Digest)
	count, err := materializeLowercaseTreeAndKeys(ws, srcDir, modDir, force)
	if err != nil {
		return fmt.Errorf("materialize bohemia_workshop mod %s: %w", meta.Coordinate, err)
	}
	if count == 0 {
		return fmt.Errorf("bohemia_workshop mod %s materialized zero files", meta.Coordinate)
	}
	ws.Next.Dirs = driver.AppendUniqueStr(ws.Next.Dirs, modDir)
	ws.Next.Files = driver.AppendUniqueStr(ws.Next.Files, modsListFileRel)
	st := driver.GetOrInitState(ws, stateKey, func() *bohemiaState { return &bohemiaState{} })
	st.modDirs = driver.AppendUniqueStr(st.modDirs, modDir)
	return nil
}

// Finalize writes saves/gp_bohemia_mods.txt with ordered semicolon-separated mod paths for -mod=.
func (*Injector) Finalize(ws *driver.WorkspaceContext) error {
	st := driver.GetOrInitState(ws, stateKey, func() *bohemiaState { return &bohemiaState{} })
	content := strings.Join(st.modDirs, ";") + "\n"
	return volume.WriteFileAtomicInRoot(ws.Root, modsListFileRel, []byte(content), 0o644)
}

// Cleanup removes saves/gp_bohemia_mods.txt when all Bohemia Workshop mods are removed.
func (*Injector) Cleanup(root *os.Root, _ driver.AddonsManifest) {
	if root != nil {
		_ = root.Remove(filepath.FromSlash(modsListFileRel))
	}
}

func materializeLowercaseTreeAndKeys(ws *driver.WorkspaceContext, srcDir, modDir string, force bool) (int, error) {
	count := 0
	opts := volume.MaterializeOptions{ForceReplace: force, RequireReflink: ws.RequireReflink, DisableReflink: ws.DisableReflink}
	err := filepath.WalkDir(srcDir, func(srcPath string, d fs.DirEntry, wErr error) error {
		if wErr != nil || d.IsDir() || d.Type()&fs.ModeSymlink != 0 {
			return wErr
		}
		rel, rErr := filepath.Rel(srcDir, srcPath)
		if rErr != nil {
			return nil
		}
		clean := driver.CleanWorkspaceRelPath(filepath.ToSlash(rel))
		if clean == "" || path.Base(clean) == blobExtractedOkMarker {
			return nil
		}
		lowerRel := strings.ToLower(clean)
		if err := volume.MaterializeFileInRoot(srcPath, ws.Root, modDir+"/"+lowerRel, opts); err != nil {
			return err
		}
		count++
		if strings.HasSuffix(lowerRel, ".bikey") {
			keyDst := keysDirRel + "/" + path.Base(lowerRel)
			if err := volume.MaterializeFileInRoot(srcPath, ws.Root, keyDst, opts); err != nil {
				return err
			}
			ws.Next.Files = driver.AppendUniqueStr(ws.Next.Files, keyDst)
		}
		return nil
	})
	return count, err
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
