package necesseworkshop

import (
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"

	"github.com/smartcat999/game-panel-cloud/pkg/agent/driver"
	corev1 "github.com/smartcat999/game-panel-cloud/pkg/apis/core/v1"
)

func TestNecesseWorkshopInjectorMaterializesJars(t *testing.T) {
	tmp := t.TempDir()
	wsDir := filepath.Join(tmp, "ws")
	if err := os.MkdirAll(wsDir, 0o755); err != nil {
		t.Fatalf("mkdir ws: %v", err)
	}
	writeModFile(t, filepath.Join(tmp, "nc1", "ExampleMod.jar"))
	writeModFile(t, filepath.Join(tmp, "nc1", "preview.png"))
	writeModFile(t, filepath.Join(tmp, "nc1", "extra", "LibHelper.jar"))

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
	err = inj.Inject(ws, corev1.InstanceAddon{
		Repository: "necesse-workshop", Package: "2893104512", Version: "1",
		InstallMode: corev1.AddonInstallModeNecesseWorkshop, TargetDir: defaultTargetDir,
	}, &driver.CachedArtifactMeta{Coordinate: "nc.2893104512", Digest: "sha256:nc1", HexDigest: "nc1"})
	if err != nil {
		t.Fatalf("Inject: %v", err)
	}
	want1 := defaultTargetDir + "/2893104512-ExampleMod.jar"
	want2 := defaultTargetDir + "/2893104512-LibHelper.jar"
	if !slices.Contains(ws.Next.Files, want1) || !slices.Contains(ws.Next.Files, want2) || len(ws.Next.Files) != 2 {
		t.Fatalf("unexpected tracked Next.Files: %v", ws.Next.Files)
	}
	for _, rel := range []string{want1, want2} {
		if _, err := root.Lstat(filepath.FromSlash(rel)); err != nil {
			t.Fatalf("expected %s to exist: %v", rel, err)
		}
	}
}

func TestNecesseWorkshopInjectorRejectsInvalidAndMissingJar(t *testing.T) {
	tmp := t.TempDir()
	wsDir := filepath.Join(tmp, "ws")
	if err := os.MkdirAll(wsDir, 0o755); err != nil {
		t.Fatalf("mkdir ws: %v", err)
	}
	writeModFile(t, filepath.Join(tmp, "nojar", "modinfo.txt"))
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
	if err := inj.Inject(ws, corev1.InstanceAddon{Package: "abc"}, &driver.CachedArtifactMeta{HexDigest: "nojar"}); err == nil {
		t.Fatal("expected non-numeric workshop ID error")
	}
	err = inj.Inject(ws, corev1.InstanceAddon{Package: "2893104512"}, &driver.CachedArtifactMeta{Coordinate: "nc.2893104512", Digest: "sha256:nojar", HexDigest: "nojar"})
	if err == nil || !strings.Contains(err.Error(), ".jar") {
		t.Fatalf("expected missing .jar error, got %v", err)
	}
}

func writeModFile(t *testing.T, path string) {
	t.Helper()
	if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
		t.Fatalf("mkdir: %v", err)
	}
	if err := os.WriteFile(path, []byte("jar-bytes"), 0o644); err != nil {
		t.Fatalf("write: %v", err)
	}
}
