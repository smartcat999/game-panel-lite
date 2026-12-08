package ecomod

import (
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/smartcat999/game-panel-cloud/pkg/agent/driver"
	corev1 "github.com/smartcat999/game-panel-cloud/pkg/apis/core/v1"
	registryv1 "github.com/smartcat999/game-panel-cloud/pkg/apis/registry/v1"
)

func TestInjectNormalizesModsPrefixAndSkipsCore(t *testing.T) {
	wsDir := t.TempDir()
	extDir := t.TempDir()
	root, err := os.OpenRoot(wsDir)
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = root.Close() }()

	hex := strings.Repeat("c", 64)
	src := filepath.Join(extDir, hex)
	for _, rel := range []string{"Mods/UserCode/AutoGen/Extra.cs", "Mods/__core__/Forbidden.cs"} {
		full := filepath.Join(src, filepath.FromSlash(rel))
		if err := os.MkdirAll(filepath.Dir(full), 0o755); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(full, []byte("// code"), 0o644); err != nil {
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
	err = inj.Inject(ws, corev1.InstanceAddon{Package: "big-shovel"}, &driver.CachedArtifactMeta{
		Coordinate: "eco-modio.big-shovel.1.0", HexDigest: hex, Digest: "sha256:" + hex, ArchiveFormat: registryv1.ArchiveFormatZip,
	})
	if err != nil {
		t.Fatalf("Inject eco_mod failed: %v", err)
	}
	if _, err := os.Stat(filepath.Join(wsDir, "Mods", "UserCode", "big-shovel", "AutoGen", "Extra.cs")); err != nil {
		t.Fatalf("expected normalized Eco mod file: %v", err)
	}
	if _, err := os.Stat(filepath.Join(wsDir, "Mods", "UserCode", "big-shovel", "__core__", "Forbidden.cs")); !os.IsNotExist(err) {
		t.Fatalf("expected __core__ entry to be skipped")
	}
}
