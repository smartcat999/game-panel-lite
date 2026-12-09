package barotraumaworkshop

import (
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/smartcat999/game-panel-cloud/pkg/agent/driver"
	corev1 "github.com/smartcat999/game-panel-cloud/pkg/apis/core/v1"
)

func TestInjectOrderedPackagesAndCleanup(t *testing.T) {
	wsDir := t.TempDir()
	extDir := t.TempDir()
	root, err := os.OpenRoot(wsDir)
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = root.Close() }()

	h1, h2 := strings.Repeat("1", 64), strings.Repeat("2", 64)
	for _, h := range []string{h1, h2} {
		dir := filepath.Join(extDir, h)
		if err := os.MkdirAll(dir, 0o755); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(filepath.Join(dir, "filelist.xml"), []byte("<contentpackage />"), 0o644); err != nil {
			t.Fatal(err)
		}
	}

	ws := &driver.WorkspaceContext{
		Root:             root,
		DisableReflink:   true,
		Next:             &driver.AddonsManifest{Digests: make(map[string]string)},
		BlobExtractedDir: func(hex string) string { return filepath.Join(extDir, hex) },
	}
	inj := &Injector{}
	if err := inj.Inject(ws, corev1.InstanceAddon{Package: "2852315967"}, &driver.CachedArtifactMeta{
		Coordinate: "barotrauma-workshop.2852315967.1", HexDigest: h1, Digest: "sha256:" + h1,
	}); err != nil {
		t.Fatalf("Inject first mod failed: %v", err)
	}
	if err := inj.Inject(ws, corev1.InstanceAddon{Package: "2427316610"}, &driver.CachedArtifactMeta{
		Coordinate: "barotrauma-workshop.2427316610.1", HexDigest: h2, Digest: "sha256:" + h2,
	}); err != nil {
		t.Fatalf("Inject second mod failed: %v", err)
	}
	if err := inj.Finalize(ws); err != nil {
		t.Fatalf("Finalize failed: %v", err)
	}
	raw, err := os.ReadFile(filepath.Join(wsDir, configPlayerFile))
	if err != nil {
		t.Fatal(err)
	}
	txt := string(raw)
	i1 := strings.Index(txt, `LocalMods/2852315967/filelist.xml`)
	i2 := strings.Index(txt, `LocalMods/2427316610/filelist.xml`)
	if i1 < 0 || i2 < 0 || i1 >= i2 {
		t.Fatalf("expected ordered regularpackages in config_player.xml, got:\n%s", txt)
	}

	inj.Cleanup(root, driver.AddonsManifest{})
	cleaned, err := os.ReadFile(filepath.Join(wsDir, configPlayerFile))
	if err != nil {
		t.Fatal(err)
	}
	if strings.Contains(string(cleaned), "LocalMods/") || !strings.Contains(string(cleaned), "<regularpackages />") {
		t.Fatalf("expected cleaned regularpackages, got:\n%s", string(cleaned))
	}
}

func TestBarotraumaPreservesUserConfigPlayerAndDollarPaths(t *testing.T) {
	wsDir := t.TempDir()
	extDir := t.TempDir()
	root, err := os.OpenRoot(wsDir)
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = root.Close() }()

	userCfg := "<?xml version=\"1.0\" encoding=\"utf-8\"?>\n<config language=\"Simplified Chinese\">\n  <contentpackages>\n    <corepackage path=\"Content/ContentPackages/Vanilla.xml\" />\n    <regularpackages />\n  </contentpackages>\n</config>\n"
	if err := os.WriteFile(filepath.Join(wsDir, configPlayerFile), []byte(userCfg), 0o644); err != nil {
		t.Fatal(err)
	}
	h := strings.Repeat("a", 64)
	if err := os.MkdirAll(filepath.Join(extDir, h), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(extDir, h, "filelist.xml"), []byte("<contentpackage />"), 0o644); err != nil {
		t.Fatal(err)
	}
	ws := &driver.WorkspaceContext{
		Root:             root,
		DisableReflink:   true,
		Next:             &driver.AddonsManifest{Digests: make(map[string]string)},
		BlobExtractedDir: func(hex string) string { return filepath.Join(extDir, hex) },
	}
	inj := &Injector{}
	if err := inj.Inject(ws, corev1.InstanceAddon{Package: "123456"}, &driver.CachedArtifactMeta{
		Coordinate: "barotrauma.123456.1", HexDigest: h, Digest: "sha256:" + h,
	}); err != nil {
		t.Fatalf("Inject failed: %v", err)
	}
	for _, f := range ws.Next.Files {
		if f == configPlayerFile {
			t.Fatal("config_player.xml must not be registered in ws.Next.Files so user settings are not deleted")
		}
	}
	rendered := renderConfigPlayerXML(userCfg, []string{"LocalMods/123456/$1_special/filelist.xml"})
	if !strings.Contains(rendered, `LocalMods/123456/$1_special/filelist.xml`) || !strings.Contains(rendered, `language="Simplified Chinese"`) {
		t.Fatalf("expected literal $1 preserved and user language kept, got:\n%s", rendered)
	}
}
