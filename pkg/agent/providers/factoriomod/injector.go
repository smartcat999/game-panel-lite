package factoriomod

import (
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"strings"

	"github.com/smartcat999/game-panel-cloud/pkg/agent/driver"
	corev1 "github.com/smartcat999/game-panel-cloud/pkg/apis/core/v1"
	"github.com/smartcat999/game-panel-cloud/pkg/infra/volume"
)

const (
	stateKey         = corev1.AddonInstallModeFactorioMod + ":state"
	defaultTargetDir = "mods"
	modListFileName  = "mod-list.json"
)

type factorioModState struct {
	targetDir string
	mods      []string
}

type modListEntry struct {
	Name    string `json:"name"`
	Enabled bool   `json:"enabled"`
}

type modListDoc struct {
	Mods []modListEntry `json:"mods"`
}

func init() {
	driver.RegisterAddonInjector(&Injector{})
}

// Injector materializes Factorio .zip mod archives into mods/ and manages mods/mod-list.json.
type Injector struct{}

// Mode returns the canonical factorio_mod addon installMode identifier.
func (*Injector) Mode() string {
	return corev1.AddonInstallModeFactorioMod
}

// Inject copies the cached mod .zip archive into mods/ and records its canonical mod name.
func (*Injector) Inject(ws *driver.WorkspaceContext, addon corev1.InstanceAddon, meta *driver.CachedArtifactMeta) error {
	targetDir := driver.ResolveTargetDir(addon.TargetDir, defaultTargetDir)
	fileName := resolveZipFileName(addon, meta)
	relFile := targetDir + "/" + fileName
	srcBlob := ws.BlobFilePath(meta.HexDigest)
	if err := volume.MaterializeFileInRoot(srcBlob, ws.Root, relFile, volume.MaterializeOptions{
		ForceReplace:   ws.ForceReplaceAddon(meta.Coordinate, meta.Digest),
		RequireReflink: ws.RequireReflink,
		DisableReflink: ws.DisableReflink,
	}); err != nil {
		return fmt.Errorf("materialize factorio_mod %s: %w", meta.Coordinate, err)
	}
	ws.Next.Files = driver.AppendUniqueStr(ws.Next.Files, relFile)
	ws.Next.Files = driver.AppendUniqueStr(ws.Next.Files, targetDir+"/"+modListFileName)
	st := driver.GetOrInitState(ws, stateKey, func() *factorioModState { return &factorioModState{targetDir: targetDir} })
	if st.targetDir == "" {
		st.targetDir = targetDir
	}
	if modName := canonicalModName(addon.Package, fileName); modName != "" && modName != "base" {
		st.mods = driver.AppendUniqueStr(st.mods, modName)
	}
	return nil
}

// Finalize writes mods/mod-list.json atomically enabling base plus all materialized mods.
func (*Injector) Finalize(ws *driver.WorkspaceContext) error {
	st := driver.GetOrInitState(ws, stateKey, func() *factorioModState {
		return &factorioModState{targetDir: defaultTargetDir}
	})
	targetDir := driver.FirstNonEmpty(st.targetDir, defaultTargetDir)
	return writeModListJSON(ws.Root, targetDir, st.mods)
}

// Cleanup resets mods/mod-list.json to only the base game when all Factorio mods are removed.
func (*Injector) Cleanup(root *os.Root, _ driver.AddonsManifest) {
	if root != nil {
		_ = root.Remove(filepath.FromSlash(defaultTargetDir + "/" + modListFileName))
	}
}

func resolveZipFileName(addon corev1.InstanceAddon, meta *driver.CachedArtifactMeta) string {
	base := filepath.Base(strings.TrimSpace(meta.FileName))
	if base != "" && base != "." && base != "/" && strings.HasSuffix(strings.ToLower(base), ".zip") {
		return base
	}
	pkg := driver.FirstNonEmpty(strings.TrimSpace(addon.Package), "mod")
	ver := driver.FirstNonEmpty(strings.TrimSpace(addon.Version), "1.0.0")
	return fmt.Sprintf("%s_%s.zip", filepath.Base(pkg), filepath.Base(ver))
}

func canonicalModName(pkg, fileName string) string {
	if p := strings.TrimSpace(pkg); p != "" {
		return p
	}
	stem := strings.TrimSuffix(fileName, filepath.Ext(fileName))
	if idx := strings.LastIndex(stem, "_"); idx > 0 {
		return stem[:idx]
	}
	return stem
}

func writeModListJSON(root *os.Root, targetDir string, modNames []string) error {
	doc := modListDoc{
		Mods: make([]modListEntry, 0, len(modNames)+1),
	}
	doc.Mods = append(doc.Mods, modListEntry{Name: "base", Enabled: true})
	for _, name := range modNames {
		if n := strings.TrimSpace(name); n != "" && n != "base" {
			doc.Mods = append(doc.Mods, modListEntry{Name: n, Enabled: true})
		}
	}
	raw, err := json.MarshalIndent(doc, "", "  ")
	if err != nil {
		return err
	}
	return volume.WriteFileAtomicInRoot(root, targetDir+"/"+modListFileName, append(raw, '\n'), 0o644)
}
