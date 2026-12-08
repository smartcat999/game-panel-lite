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
