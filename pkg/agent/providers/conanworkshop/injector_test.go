package conanworkshop

import (
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"

	"github.com/smartcat999/game-panel-cloud/pkg/agent/driver"
	corev1 "github.com/smartcat999/game-panel-cloud/pkg/apis/core/v1"
)

func TestConanWorkshopInjectorOrderAndCleanup(t *testing.T) {
	tmp := t.TempDir()
	wsDir := filepath.Join(tmp, "ws")
	if err := os.MkdirAll(wsDir, 0o755); err != nil {
		t.Fatalf("mkdir ws: %v", err)
	}
	writeSrcMod(t, tmp, "hex1", "ModAlpha.pak")
	writeSrcMod(t, tmp, "hex2", "sub/ModBeta.pak")

	root, err := os.OpenRoot(wsDir)
	if err != nil {
		t.Fatalf("open root: %v", err)
	}
	defer func() { _ = root.Close() }()

	ws := &driver.WorkspaceContext{
		Root: root, DisableReflink: true, Next: &driver.AddonsManifest{Digests: make(map[string]string)},
		BlobExtractedDir: func(hex string) string { return filepath.Join(tmp, hex) },
	}
	inj := &Injector{}
	mods := []struct{ id, hex string }{{"880454836", "hex1"}, {"1369743238", "hex2"}}
	for _, m := range mods {
		err = inj.Inject(ws, corev1.InstanceAddon{
			Repository: "conan-exiles-workshop", Package: m.id, Version: "1",
			InstallMode: corev1.AddonInstallModeConanWorkshop, TargetDir: defaultTargetDir,
		}, &driver.CachedArtifactMeta{Coordinate: "ce." + m.id, Digest: "sha256:" + m.hex, HexDigest: m.hex})
		if err != nil {
			t.Fatalf("Inject %s: %v", m.id, err)
		}
	}
	if err := inj.Finalize(ws); err != nil {
		t.Fatalf("Finalize: %v", err)
	}
	if !slices.Contains(ws.Next.Dirs, defaultTargetDir+"/880454836") {
		t.Fatalf("expected tracked mod dir, got %v", ws.Next.Dirs)
	}
	modlistPath := filepath.Join(wsDir, filepath.FromSlash(defaultTargetDir+"/"+modlistFileName))
	raw, err := os.ReadFile(modlistPath)
	if err != nil {
		t.Fatalf("read modlist.txt: %v", err)
	}
	want := "880454836/ModAlpha.pak\n1369743238/sub/ModBeta.pak\n"
	if string(raw) != want {
		t.Fatalf("modlist.txt = %q, want %q", string(raw), want)
	}
	inj.Cleanup(root, driver.AddonsManifest{})
	if _, err := root.Lstat(filepath.FromSlash(defaultTargetDir + "/" + modlistFileName)); !os.IsNotExist(err) {
		t.Fatalf("expected modlist.txt removed on Cleanup, err=%v", err)
	}
}

func TestConanWorkshopInjectorRejectsInvalidAndMissingPak(t *testing.T) {
	tmp := t.TempDir()
	wsDir := filepath.Join(tmp, "ws")
	if err := os.MkdirAll(wsDir, 0o755); err != nil {
		t.Fatalf("mkdir ws: %v", err)
	}
	writeSrcMod(t, tmp, "nopak", "readme.txt")
	root, err := os.OpenRoot(wsDir)
	if err != nil {
		t.Fatalf("open root: %v", err)
	}
	defer func() { _ = root.Close() }()

	ws := &driver.WorkspaceContext{
		Root: root, DisableReflink: true, Next: &driver.AddonsManifest{Digests: make(map[string]string)},
		BlobExtractedDir: func(hex string) string { return filepath.Join(tmp, hex) },
	}
	inj := &Injector{}
	if err := inj.Inject(ws, corev1.InstanceAddon{Package: "bad-id"}, &driver.CachedArtifactMeta{HexDigest: "nopak"}); err == nil {
		t.Fatal("expected error for non-numeric workshop ID")
	}
	err = inj.Inject(ws, corev1.InstanceAddon{Package: "880454836"}, &driver.CachedArtifactMeta{Coordinate: "ce.880454836", Digest: "sha256:nopak", HexDigest: "nopak"})
	if err == nil || !strings.Contains(err.Error(), ".pak") {
		t.Fatalf("expected missing .pak error, got %v", err)
	}
}

func writeSrcMod(t *testing.T, base, hex, rel string) {
	t.Helper()
	p := filepath.Join(base, hex, filepath.FromSlash(rel))
	if err := os.MkdirAll(filepath.Dir(p), 0o755); err != nil {
		t.Fatalf("mkdir src: %v", err)
	}
	if err := os.WriteFile(p, []byte("data"), 0o644); err != nil {
		t.Fatalf("write src: %v", err)
	}
}
