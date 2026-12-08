package vintagestorymod

import (
	"archive/zip"
	"encoding/json"
	"fmt"
	"io"
	"path/filepath"
	"strings"

	"github.com/smartcat999/game-panel-cloud/pkg/agent/driver"
	corev1 "github.com/smartcat999/game-panel-cloud/pkg/apis/core/v1"
	"github.com/smartcat999/game-panel-cloud/pkg/infra/volume"
)

const defaultTargetDir = "data/Mods"

type modInfoDoc struct {
	ModID string `json:"modid"`
	Side  string `json:"side"`
}

func init() {
	driver.RegisterAddonInjector(&Injector{})
}

// Injector materializes Vintage Story .zip/.cs/.dll mods directly into data/Mods and guards against client-only mods.
type Injector struct {
	driver.BaseInjector
}

// Mode returns the canonical vintagestory_mod addon installMode identifier.
func (*Injector) Mode() string {
	return corev1.AddonInstallModeVintageStoryMod
}

// Inject copies the cached mod archive into data/Mods and rejects archives explicitly declaring side=client.
func (*Injector) Inject(ws *driver.WorkspaceContext, addon corev1.InstanceAddon, meta *driver.CachedArtifactMeta) error {
	targetDir := driver.ResolveTargetDir(addon.TargetDir, defaultTargetDir)
	fileName := resolveModFileName(addon, meta)
	srcBlob := ws.BlobFilePath(meta.HexDigest)
	if strings.HasSuffix(strings.ToLower(fileName), ".zip") {
		if err := validateZipModSide(srcBlob, meta.Coordinate); err != nil {
			return err
		}
	}
	relFile := targetDir + "/" + fileName
	if err := volume.MaterializeFileInRoot(srcBlob, ws.Root, relFile, volume.MaterializeOptions{
		ForceReplace:   ws.ForceReplaceAddon(meta.Coordinate, meta.Digest),
		RequireReflink: ws.RequireReflink,
		DisableReflink: ws.DisableReflink,
	}); err != nil {
		return fmt.Errorf("materialize vintagestory_mod %s: %w", meta.Coordinate, err)
	}
	ws.Next.Files = driver.AppendUniqueStr(ws.Next.Files, relFile)
	return nil
}

func resolveModFileName(addon corev1.InstanceAddon, meta *driver.CachedArtifactMeta) string {
	base := filepath.Base(strings.TrimSpace(meta.FileName))
	low := strings.ToLower(base)
	if base != "" && base != "." && base != "/" && (strings.HasSuffix(low, ".zip") || strings.HasSuffix(low, ".dll") || strings.HasSuffix(low, ".cs")) {
		return base
	}
	pkg := driver.FirstNonEmpty(strings.TrimSpace(addon.Package), "mod")
	ver := driver.FirstNonEmpty(strings.TrimSpace(addon.Version), "1.0.0")
	return fmt.Sprintf("%s_%s.zip", filepath.Base(pkg), filepath.Base(ver))
}

func validateZipModSide(zipPath, coord string) error {
	zr, err := zip.OpenReader(zipPath)
	if err != nil {
		return nil
	}
	defer func() { _ = zr.Close() }()
	for _, f := range zr.File {
		if !strings.EqualFold(filepath.Base(f.Name), "modinfo.json") {
			continue
		}
		rc, oErr := f.Open()
		if oErr != nil {
			return nil
		}
		raw, rErr := io.ReadAll(io.LimitReader(rc, 256<<10))
		_ = rc.Close()
		if rErr != nil {
			return nil
		}
		var doc modInfoDoc
		if json.Unmarshal(raw, &doc) == nil && strings.EqualFold(strings.TrimSpace(doc.Side), "client") {
			return fmt.Errorf("vintagestory_mod %s declares side=client and cannot run on dedicated server", coord)
		}
		return nil
	}
	return nil
}
