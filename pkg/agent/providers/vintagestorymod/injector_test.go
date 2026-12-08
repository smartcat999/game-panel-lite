package vintagestorymod

import (
	"archive/zip"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/smartcat999/game-panel-cloud/pkg/agent/driver"
	corev1 "github.com/smartcat999/game-panel-cloud/pkg/apis/core/v1"
)

func writeZipBlob(t *testing.T, dst, modInfoJSON string) {
	t.Helper()
	f, err := os.Create(dst)
	if err != nil {
		t.Fatal(err)
	}
	zw := zip.NewWriter(f)
	if modInfoJSON != "" {
		w, err := zw.Create("modinfo.json")
		if err != nil {
			t.Fatal(err)
		}
		if _, err := w.Write([]byte(modInfoJSON)); err != nil {
			t.Fatal(err)
		}
	}
	if err := zw.Close(); err != nil {
		t.Fatal(err)
	}
	_ = f.Close()
}

func TestInjectValidServerModAndRejectClientOnly(t *testing.T) {
	wsDir := t.TempDir()
	blobDir := t.TempDir()
	root, err := os.OpenRoot(wsDir)
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = root.Close() }()

	okHex := strings.Repeat("a", 64)
	writeZipBlob(t, filepath.Join(blobDir, okHex+".blob"), `{"modid":"carryon","side":"both"}`)
	badHex := strings.Repeat("b", 64)
	writeZipBlob(t, filepath.Join(blobDir, badHex+".blob"), `{"modid":"hud","side":"client"}`)

	ws := &driver.WorkspaceContext{
		Root:           root,
		DisableReflink: true,
		Next:           &driver.AddonsManifest{Digests: make(map[string]string)},
		BlobFilePath:   func(hex string) string { return filepath.Join(blobDir, hex+".blob") },
	}
	inj := &Injector{}
	err = inj.Inject(ws, corev1.InstanceAddon{Package: "carryon", Version: "2.0.0"}, &driver.CachedArtifactMeta{
		Coordinate: "vintagestory-mods.carryon.2.0.0", HexDigest: okHex, Digest: "sha256:" + okHex, FileName: "CarryOn_2.0.0.zip",
	})
	if err != nil {
		t.Fatalf("Inject server/both mod failed: %v", err)
	}
	if _, err := os.Stat(filepath.Join(wsDir, "data", "Mods", "CarryOn_2.0.0.zip")); err != nil {
		t.Fatalf("expected materialized zip in data/Mods: %v", err)
	}

	err = inj.Inject(ws, corev1.InstanceAddon{Package: "hud", Version: "1.0.0"}, &driver.CachedArtifactMeta{
		Coordinate: "vintagestory-mods.hud.1.0.0", HexDigest: badHex, Digest: "sha256:" + badHex, FileName: "HUD_1.0.0.zip",
	})
	if err == nil || !strings.Contains(err.Error(), "side=client") {
		t.Fatalf("expected side=client rejection, got %v", err)
	}
}
