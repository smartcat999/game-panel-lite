package cs16plugin

import (
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/smartcat999/game-panel-cloud/pkg/agent/driver"
	corev1 "github.com/smartcat999/game-panel-cloud/pkg/apis/core/v1"
	registryv1 "github.com/smartcat999/game-panel-cloud/pkg/apis/registry/v1"
)

func TestCS16PluginInjectorLifecycle(t *testing.T) {
	workDir, blobDir := t.TempDir(), t.TempDir()
	stageCS16Fixtures(t, workDir, blobDir)

	root, err := os.OpenRoot(workDir)
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = root.Close() }()

	ws := &driver.WorkspaceContext{
		Root:             root,
		Next:             &driver.AddonsManifest{},
		BlobExtractedDir: func(hex string) string { return filepath.Join(blobDir, hex) },
		ServerReplaced:   true,
		State:            map[string]any{},
	}
	inj := &Injector{}
	for _, tc := range []struct{ pkg, hex string }{
		{"metamod-r", "aaaa"}, {"amxmodx-base", "bbbb"}, {"yapb", "cccc"},
	} {
		addon := corev1.InstanceAddon{Repository: "cs16-plugins", Package: tc.pkg, Version: "1.0.0", InstallMode: corev1.AddonInstallModeCS16Plugin, TargetDir: "cstrike/addons"}
		meta := &driver.CachedArtifactMeta{Coordinate: "cs16-plugins." + tc.pkg + ".1.0.0", Digest: "sha256:" + tc.hex, HexDigest: tc.hex, ArchiveFormat: registryv1.ArchiveFormatZip}
		if err := inj.Inject(ws, addon, meta); err != nil {
			t.Fatalf("inject %s failed: %v", tc.pkg, err)
		}
	}
	if err := inj.Finalize(ws); err != nil {
		t.Fatalf("finalize failed: %v", err)
	}

	gotLib, _ := os.ReadFile(filepath.Join(workDir, "cstrike", "liblist.gam"))
	if !strings.Contains(string(gotLib), metamodGamLine) {
		t.Fatalf("expected liblist.gam patched with metamod, got %q", string(gotLib))
	}
	gotINI, _ := os.ReadFile(filepath.Join(workDir, "cstrike", "addons", "metamod", "plugins.ini"))
	if !strings.Contains(string(gotINI), "amxmodx_mm_i386.so") || !strings.Contains(string(gotINI), "yapb.so") {
		t.Fatalf("expected plugins.ini to enable amxmodx and yapb, got %q", string(gotINI))
	}
	if _, err := os.Stat(filepath.Join(workDir, "cstrike", "maps", "fy_iceworld.bsp")); err != nil {
		t.Fatalf("expected custom bsp map materialized: %v", err)
	}
	for _, dir := range []string{"train", "logs", "pwf"} {
		info, statErr := os.Stat(filepath.Join(workDir, "cstrike", "addons", "yapb", "data", dir))
		if statErr != nil || !info.IsDir() {
			t.Fatalf("expected yapb/data/%s to be a directory, got err=%v", dir, statErr)
		}
	}

	inj.Cleanup(root, driver.AddonsManifest{})
	restoredLib, _ := os.ReadFile(filepath.Join(workDir, "cstrike", "liblist.gam"))
	if !strings.Contains(string(restoredLib), vanillaGamLine) {
		t.Fatalf("expected liblist.gam restored on cleanup, got %q", string(restoredLib))
	}
}

func TestCS16PluginReinjectPreservesYaPBDirs(t *testing.T) {
	workDir, blobDir := t.TempDir(), t.TempDir()
	stageCS16Fixtures(t, workDir, blobDir)
	mustWriteFile(t, filepath.Join(workDir, "cstrike", "addons", "yapb", "data", "logs", "yapb.log"), "bot log")

	root, err := os.OpenRoot(workDir)
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = root.Close() }()

	ws := &driver.WorkspaceContext{
		Root:             root,
		Next:             &driver.AddonsManifest{},
		BlobExtractedDir: func(hex string) string { return filepath.Join(blobDir, hex) },
		ServerReplaced:   true,
		State:            map[string]any{},
	}
	inj := &Injector{}
	yapbAddon := corev1.InstanceAddon{Repository: "cs16-plugins", Package: "yapb", Version: "1.0.0", InstallMode: corev1.AddonInstallModeCS16Plugin, TargetDir: "cstrike/addons"}
	yapbMeta := &driver.CachedArtifactMeta{Coordinate: "cs16-plugins.yapb.1.0.0", Digest: "sha256:cccc", HexDigest: "cccc", ArchiveFormat: registryv1.ArchiveFormatZip}
	if err := inj.Inject(ws, yapbAddon, yapbMeta); err != nil {
		t.Fatalf("re-inject yapb failed: %v", err)
	}
	if err := inj.Finalize(ws); err != nil {
		t.Fatalf("re-finalize failed: %v", err)
	}
	if _, err := os.Stat(filepath.Join(workDir, "cstrike", "addons", "yapb", "data", "logs", "yapb.log")); err != nil {
		t.Fatalf("expected existing yapb log preserved across re-inject: %v", err)
	}
}

func stageCS16Fixtures(t *testing.T, workDir, blobDir string) {
	t.Helper()
	mustWriteFile(t, filepath.Join(workDir, "cstrike", "liblist.gam"),
		"game \"Counter-Strike\"\ngamedll \"dlls\\mp.dll\"\ngamedll_linux \"dlls/cs.so\"\n")
	mustWriteFile(t, filepath.Join(blobDir, "aaaa", "addons", "metamod", "metamod_i386.so"), "mm-so")
	mustWriteFile(t, filepath.Join(blobDir, "bbbb", "addons", "amxmodx", "dlls", "amxmodx_mm_i386.so"), "amxx-so")
	mustWriteFile(t, filepath.Join(blobDir, "bbbb", "addons", "amxmodx", "configs", "users.ini"), "; default users")
	mustWriteFile(t, filepath.Join(blobDir, "cccc", "addons", "yapb", "bin", "yapb.so"), "yapb-so")
	mustWriteFile(t, filepath.Join(blobDir, "cccc", "addons", "yapb", "data", "logs"), "")
	mustWriteFile(t, filepath.Join(blobDir, "cccc", "addons", "yapb", "data", "pwf"), "")
	mustWriteFile(t, filepath.Join(blobDir, "cccc", "addons", "yapb", "data", "train"), "")
	mustWriteFile(t, filepath.Join(blobDir, "cccc", "maps", "fy_iceworld.bsp"), "bsp-data")
}

func mustWriteFile(t *testing.T, path, content string) {
	t.Helper()
	if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(path, []byte(content), 0o644); err != nil {
		t.Fatal(err)
	}
}
