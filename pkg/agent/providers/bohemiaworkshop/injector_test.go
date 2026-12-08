package bohemiaworkshop

import (
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/smartcat999/game-panel-cloud/pkg/agent/driver"
	corev1 "github.com/smartcat999/game-panel-cloud/pkg/apis/core/v1"
)

func TestInjectLowercasesPathsCopiesBiKeyAndWritesModList(t *testing.T) {
	wsDir := t.TempDir()
	extDir := t.TempDir()
	root, err := os.OpenRoot(wsDir)
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = root.Close() }()

	hex := strings.Repeat("e", 64)
	src := filepath.Join(extDir, hex)
	for _, rel := range []string{"Addons/MyMod.PBO", "Keys/MyModKey.BiKey"} {
		full := filepath.Join(src, filepath.FromSlash(rel))
		if err := os.MkdirAll(filepath.Dir(full), 0o755); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(full, []byte("data"), 0o644); err != nil {
			t.Fatal(err)
		}
	}

	ws := &driver.WorkspaceContext{
		Root:             root,
		DisableReflink:   true,
		Next:             &driver.AddonsManifest{Digests: make(map[string]string)},
		BlobExtractedDir: func(h string) string { return filepath.Join(extDir, h) },
	}
	inj := &Injector{}
	if err := inj.Inject(ws, corev1.InstanceAddon{Package: "1559212036"}, &driver.CachedArtifactMeta{
		Coordinate: "dayz-workshop.1559212036.1", HexDigest: hex, Digest: "sha256:" + hex,
	}); err != nil {
		t.Fatalf("Inject failed: %v", err)
	}
	if err := inj.Finalize(ws); err != nil {
		t.Fatalf("Finalize failed: %v", err)
	}
	if _, err := os.Stat(filepath.Join(wsDir, "mods", "@1559212036", "addons", "mymod.pbo")); err != nil {
		t.Fatalf("expected lowercased pbo: %v", err)
	}
	if _, err := os.Stat(filepath.Join(wsDir, "keys", "mymodkey.bikey")); err != nil {
		t.Fatalf("expected lowercased bikey in keys/: %v", err)
	}
	raw, err := os.ReadFile(filepath.Join(wsDir, "saves", "gp_bohemia_mods.txt"))
	if err != nil || strings.TrimSpace(string(raw)) != "mods/@1559212036" {
		t.Fatalf("unexpected gp_bohemia_mods.txt: %q err=%v", string(raw), err)
	}
}
