package starboundworkshop

import (
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/smartcat999/game-panel-cloud/pkg/agent/driver"
	corev1 "github.com/smartcat999/game-panel-cloud/pkg/apis/core/v1"
)

func TestInjectRenamesContentsPakByWorkshopID(t *testing.T) {
	wsDir := t.TempDir()
	extDir := t.TempDir()
	root, err := os.OpenRoot(wsDir)
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = root.Close() }()

	hex := strings.Repeat("d", 64)
	src := filepath.Join(extDir, hex)
	if err := os.MkdirAll(src, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(src, "contents.pak"), []byte("SBASSET6"), 0o644); err != nil {
		t.Fatal(err)
	}

	ws := &driver.WorkspaceContext{
		Root:             root,
		DisableReflink:   true,
		Next:             &driver.AddonsManifest{Digests: make(map[string]string)},
		BlobExtractedDir: func(h string) string { return filepath.Join(extDir, h) },
	}
	inj := &Injector{}
	err = inj.Inject(ws, corev1.InstanceAddon{Package: "729480149"}, &driver.CachedArtifactMeta{
		Coordinate: "starbound-workshop.729480149.1", HexDigest: hex, Digest: "sha256:" + hex,
	})
	if err != nil {
		t.Fatalf("Inject failed: %v", err)
	}
	if _, err := os.Stat(filepath.Join(wsDir, "mods", "729480149.pak")); err != nil {
		t.Fatalf("expected renamed mods/729480149.pak: %v", err)
	}
}
