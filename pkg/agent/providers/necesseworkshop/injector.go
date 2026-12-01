package necesseworkshop

import (
	"fmt"
	"io/fs"
	"path/filepath"
	"slices"
	"strings"

	"github.com/smartcat999/game-panel-cloud/pkg/agent/driver"
	corev1 "github.com/smartcat999/game-panel-cloud/pkg/apis/core/v1"
	registryv1 "github.com/smartcat999/game-panel-cloud/pkg/apis/registry/v1"
	"github.com/smartcat999/game-panel-cloud/pkg/infra/volume"
)

const defaultTargetDir = "mods"

func init() {
	driver.RegisterAddonInjector(&Injector{})
}

// Injector extracts Necesse Steam Workshop .jar mod files into mods/<wid>-<name>.jar.
type Injector struct {
	driver.BaseInjector
}

// Mode returns the canonical necesse_workshop addon installMode identifier.
func (*Injector) Mode() string {
	return corev1.AddonInstallModeNecesseWorkshop
}

// Inject validates the numeric Workshop ID and materializes every .jar file into targetDir.
func (*Injector) Inject(ws *driver.WorkspaceContext, addon corev1.InstanceAddon, meta *driver.CachedArtifactMeta) error {
	wid := strings.TrimSpace(addon.Package)
	if !isDigitsOnly(wid) {
		return fmt.Errorf("necesse_workshop addon %q requires a numeric Steam Workshop ID", addon.Package)
	}
	targetDir := driver.ResolveTargetDir(addon.TargetDir, defaultTargetDir)
	force := ws.ForceReplaceAddon(meta.Coordinate, meta.Digest)
	if meta.ArchiveFormat == registryv1.ArchiveFormatJar {
		return injectSingleJar(ws, wid, targetDir, meta, force)
	}
	srcDir := ws.BlobExtractedDir(meta.HexDigest)
	jars, err := collectJarSources(srcDir)
	if err != nil {
		return fmt.Errorf("scan necesse_workshop mod %s: %w", meta.Coordinate, err)
	}
	if len(jars) == 0 {
		return fmt.Errorf("necesse_workshop mod %s extracted zero .jar files", meta.Coordinate)
	}
	return materializeJarList(ws, wid, targetDir, jars, force)
}

func injectSingleJar(ws *driver.WorkspaceContext, wid, targetDir string, meta *driver.CachedArtifactMeta, force bool) error {
	base := filepath.Base(driver.FirstNonEmpty(meta.FileName, "mod.jar"))
	relDst := targetDir + "/" + wid + "-" + base
	if err := materializeJarFile(ws, ws.BlobFilePath(meta.HexDigest), relDst, force); err != nil {
		return fmt.Errorf("materialize necesse_workshop jar %s: %w", meta.Coordinate, err)
	}
	ws.Next.Files = driver.AppendUniqueStr(ws.Next.Files, relDst)
	return nil
}

func materializeJarList(ws *driver.WorkspaceContext, wid, targetDir string, jars []string, force bool) error {
	used := make(map[string]int, len(jars))
	for _, srcPath := range jars {
		base := filepath.Base(srcPath)
		n := used[base]
		used[base] = n + 1
		name := wid + "-" + base
		if n > 0 {
			ext := filepath.Ext(base)
			name = fmt.Sprintf("%s-%s-%d%s", wid, strings.TrimSuffix(base, ext), n+1, ext)
		}
		relDst := targetDir + "/" + name
		if err := materializeJarFile(ws, srcPath, relDst, force); err != nil {
			return fmt.Errorf("materialize necesse_workshop jar %s: %w", relDst, err)
		}
		ws.Next.Files = driver.AppendUniqueStr(ws.Next.Files, relDst)
	}
	return nil
}

func materializeJarFile(ws *driver.WorkspaceContext, srcPath, relDst string, force bool) error {
	return volume.MaterializeFileInRoot(srcPath, ws.Root, relDst, volume.MaterializeOptions{
		ForceReplace:   force,
		RequireReflink: ws.RequireReflink,
		DisableReflink: ws.DisableReflink,
	})
}

func collectJarSources(srcDir string) ([]string, error) {
	var jars []string
	err := filepath.WalkDir(srcDir, func(p string, d fs.DirEntry, walkErr error) error {
		if walkErr != nil || d.IsDir() || d.Type()&fs.ModeSymlink != 0 {
			return walkErr
		}
		if strings.HasSuffix(strings.ToLower(d.Name()), ".jar") {
			jars = append(jars, p)
		}
		return nil
	})
	slices.Sort(jars)
	return jars, err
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
