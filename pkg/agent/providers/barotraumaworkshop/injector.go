package barotraumaworkshop

import (
	"fmt"
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"strings"

	"github.com/smartcat999/game-panel-cloud/pkg/agent/driver"
	corev1 "github.com/smartcat999/game-panel-cloud/pkg/apis/core/v1"
	"github.com/smartcat999/game-panel-cloud/pkg/infra/volume"
)

const (
	stateKey         = corev1.AddonInstallModeBarotraumaWorkshop + ":state"
	defaultTargetDir = "LocalMods"
	configPlayerFile = "config_player.xml"
	vanillaCorePath  = "Content/ContentPackages/Vanilla.xml"
)

var (
	regularPackagesRe = regexp.MustCompile(`(?s)<regularpackages>.*?</regularpackages>`)
	regularSelfClose  = regexp.MustCompile(`<regularpackages\s*/>`)
	contentPkgEndRe   = regexp.MustCompile(`</contentpackages>`)
)

type barotraumaState struct {
	targetDir string
	packages  []string
}

func init() {
	driver.RegisterAddonInjector(&Injector{})
}

// Injector materializes Barotrauma Workshop mods under LocalMods/<wid> and updates config_player.xml in declared order.
type Injector struct{}

// Mode returns the canonical barotrauma_workshop addon installMode identifier.
func (*Injector) Mode() string {
	return corev1.AddonInstallModeBarotraumaWorkshop
}

// Inject validates the numeric Workshop ID, materializes LocalMods/<wid>, and locates filelist.xml.
func (*Injector) Inject(ws *driver.WorkspaceContext, addon corev1.InstanceAddon, meta *driver.CachedArtifactMeta) error {
	wid := strings.TrimSpace(addon.Package)
	if !isDigitsOnly(wid) {
		return fmt.Errorf("barotrauma_workshop addon %q requires a numeric Steam Workshop ID", addon.Package)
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
		return fmt.Errorf("materialize barotrauma_workshop mod %s: %w", meta.Coordinate, err)
	}
	filelists := collectFilelists(itemSubDir, materialized)
	if len(filelists) == 0 {
		return fmt.Errorf("barotrauma_workshop mod %s materialized zero filelist.xml entries", meta.Coordinate)
	}
	ws.Next.Dirs = driver.AppendUniqueStr(ws.Next.Dirs, itemSubDir)
	ws.Next.Files = driver.AppendUniqueStr(ws.Next.Files, configPlayerFile)
	st := driver.GetOrInitState(ws, stateKey, func() *barotraumaState { return &barotraumaState{targetDir: targetDir} })
	for _, fl := range filelists {
		st.packages = driver.AppendUniqueStr(st.packages, fl)
	}
	return nil
}

// Finalize writes or updates config_player.xml atomically with ordered <regularpackages> entries.
func (*Injector) Finalize(ws *driver.WorkspaceContext) error {
	st := driver.GetOrInitState(ws, stateKey, func() *barotraumaState { return &barotraumaState{targetDir: defaultTargetDir} })
	existing := readExistingConfig(ws.Root)
	updated := renderConfigPlayerXML(existing, st.packages)
	return volume.WriteFileAtomicInRoot(ws.Root, configPlayerFile, []byte(updated), 0o644)
}

// Cleanup clears managed <regularpackages> entries in config_player.xml when all Barotrauma mods are removed.
func (*Injector) Cleanup(root *os.Root, _ driver.AddonsManifest) {
	if root == nil {
		return
	}
	existing := readExistingConfig(root)
	if existing == "" {
		return
	}
	updated := renderConfigPlayerXML(existing, nil)
	_ = volume.WriteFileAtomicInRoot(root, configPlayerFile, []byte(updated), 0o644)
}

func readExistingConfig(root *os.Root) string {
	if root == nil {
		return ""
	}
	raw, err := root.ReadFile(configPlayerFile)
	if err != nil {
		return ""
	}
	return string(raw)
}

func renderConfigPlayerXML(existing string, pkgs []string) string {
	block := buildRegularPackagesBlock(pkgs)
	trimmed := strings.TrimSpace(existing)
	if trimmed == "" {
		return fmt.Sprintf("<?xml version=\"1.0\" encoding=\"utf-8\"?>\n<config language=\"English\">\n  <contentpackages>\n    <corepackage path=\"%s\" />\n    %s\n  </contentpackages>\n</config>\n", vanillaCorePath, block)
	}
	if regularPackagesRe.MatchString(existing) {
		return regularPackagesRe.ReplaceAllString(existing, block)
	}
	if regularSelfClose.MatchString(existing) {
		return regularSelfClose.ReplaceAllString(existing, block)
	}
	if contentPkgEndRe.MatchString(existing) {
		return contentPkgEndRe.ReplaceAllString(existing, "    "+block+"\n  </contentpackages>")
	}
	return existing
}

func buildRegularPackagesBlock(pkgs []string) string {
	if len(pkgs) == 0 {
		return "<regularpackages />"
	}
	var b strings.Builder
	b.WriteString("<regularpackages>\n")
	for _, p := range pkgs {
		fmt.Fprintf(&b, "      <package path=\"%s\" />\n", xmlEscapeAttr(p))
	}
	b.WriteString("    </regularpackages>")
	return b.String()
}

func collectFilelists(itemSubDir string, materialized []string) []string {
	var out []string
	for _, rel := range materialized {
		slash := filepath.ToSlash(strings.TrimLeft(rel, "/\\"))
		if strings.EqualFold(filepath.Base(slash), "filelist.xml") {
			out = append(out, itemSubDir+"/"+slash)
		}
	}
	slices.SortFunc(out, func(a, b string) int {
		if d := strings.Count(a, "/") - strings.Count(b, "/"); d != 0 {
			return d
		}
		return strings.Compare(a, b)
	})
	return out
}

func xmlEscapeAttr(s string) string {
	repl := strings.NewReplacer("&", "&amp;", "\"", "&quot;", "<", "&lt;", ">", "&gt;")
	return repl.Replace(s)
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
