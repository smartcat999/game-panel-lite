package ecomod

import (
	"fmt"
	"io/fs"
	"path"
	"path/filepath"
	"strings"

	"github.com/smartcat999/game-panel-cloud/pkg/agent/driver"
	corev1 "github.com/smartcat999/game-panel-cloud/pkg/apis/core/v1"
	registryv1 "github.com/smartcat999/game-panel-cloud/pkg/apis/registry/v1"
	"github.com/smartcat999/game-panel-cloud/pkg/infra/volume"
)

const (
	defaultTargetDir      = "Mods/UserCode"
	blobExtractedOkMarker = ".gp-extracted-ok"
)

func init() {
	driver.RegisterAddonInjector(&Injector{})
}

// Injector materializes Eco ModKit (.cs/.dll/.unity3d) archives into Mods/UserCode/<pkg> while protecting __core__.
type Injector struct {
	driver.BaseInjector
}

// Mode returns the canonical eco_mod addon installMode identifier.
func (*Injector) Mode() string {
	return corev1.AddonInstallModeEcoMod
}

// Inject normalizes Eco mod archive layouts into Mods/UserCode/<pkg> and never overwrites Mods/__core__.
func (*Injector) Inject(ws *driver.WorkspaceContext, addon corev1.InstanceAddon, meta *driver.CachedArtifactMeta) error {
	targetDir := driver.ResolveTargetDir(addon.TargetDir, defaultTargetDir)
	pkgSeg := sanitizePkgSeg(addon.Package)
	force := ws.ForceReplaceAddon(meta.Coordinate, meta.Digest)
	if meta.ArchiveFormat != registryv1.ArchiveFormatZip && meta.ArchiveFormat != registryv1.ArchiveFormatTarGz {
		return injectSingleFile(ws, targetDir, pkgSeg, meta, force)
	}
	srcDir := ws.BlobExtractedDir(meta.HexDigest)
	modRoot := targetDir + "/" + pkgSeg
	count, err := copyNormalizedArchive(ws, srcDir, modRoot, force)
	if err != nil {
		return fmt.Errorf("materialize eco_mod %s: %w", meta.Coordinate, err)
	}
	if count == 0 {
		return fmt.Errorf("eco_mod %s materialized zero files", meta.Coordinate)
	}
	ws.Next.Dirs = driver.AppendUniqueStr(ws.Next.Dirs, modRoot)
	return nil
}

func injectSingleFile(ws *driver.WorkspaceContext, targetDir, pkgSeg string, meta *driver.CachedArtifactMeta, force bool) error {
	base := filepath.Base(driver.FirstNonEmpty(strings.TrimSpace(meta.FileName), pkgSeg+".dll"))
	modRoot := targetDir + "/" + pkgSeg
	relFile := modRoot + "/" + base
	if err := volume.MaterializeFileInRoot(ws.BlobFilePath(meta.HexDigest), ws.Root, relFile, volume.MaterializeOptions{
		ForceReplace: force, RequireReflink: ws.RequireReflink, DisableReflink: ws.DisableReflink,
	}); err != nil {
		return fmt.Errorf("materialize eco_mod %s: %w", meta.Coordinate, err)
	}
	ws.Next.Dirs = driver.AppendUniqueStr(ws.Next.Dirs, modRoot)
	return nil
}

func copyNormalizedArchive(ws *driver.WorkspaceContext, srcDir, modRoot string, force bool) (int, error) {
	count := 0
	err := filepath.WalkDir(srcDir, func(srcPath string, d fs.DirEntry, wErr error) error {
		if wErr != nil || d.IsDir() || d.Type()&fs.ModeSymlink != 0 {
			return wErr
		}
		rel, rErr := filepath.Rel(srcDir, srcPath)
		if rErr != nil {
			return nil
		}
		clean := normalizeEcoRelPath(filepath.ToSlash(rel))
		if clean == "" {
			return nil
		}
		if err := volume.MaterializeFileInRoot(srcPath, ws.Root, modRoot+"/"+clean, volume.MaterializeOptions{
			ForceReplace: force, RequireReflink: ws.RequireReflink, DisableReflink: ws.DisableReflink,
		}); err != nil {
			return err
		}
		count++
		return nil
	})
	return count, err
}

func normalizeEcoRelPath(raw string) string {
	clean := driver.CleanWorkspaceRelPath(raw)
	if clean == "" || path.Base(clean) == blobExtractedOkMarker {
		return ""
	}
	for _, pfx := range []string{"mods/usercode/", "usercode/", "mods/"} {
		if len(clean) > len(pfx) && strings.EqualFold(clean[:len(pfx)], pfx) {
			clean = clean[len(pfx):]
			break
		}
	}
	if strings.HasPrefix(strings.ToLower(clean), "__core__/") || strings.EqualFold(clean, "__core__") {
		return ""
	}
	return driver.CleanWorkspaceRelPath(clean)
}

func sanitizePkgSeg(raw string) string {
	clean := filepath.Base(strings.TrimSpace(raw))
	if clean == "" || clean == "." || clean == ".." || strings.EqualFold(clean, "__core__") {
		return "addon"
	}
	return clean
}
