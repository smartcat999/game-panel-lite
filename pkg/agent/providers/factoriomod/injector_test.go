package factoriomod

import (
	"encoding/json"
	"os"
	"path/filepath"
	"slices"
	"testing"

	"github.com/smartcat999/game-panel-cloud/pkg/agent/driver"
	corev1 "github.com/smartcat999/game-panel-cloud/pkg/apis/core/v1"
)

func TestFactorioModInjectorAndModListJSON(t *testing.T) {
	tmp := t.TempDir()
	wsDir := filepath.Join(tmp, "ws")
	if err := os.MkdirAll(wsDir, 0o755); err != nil {
		t.Fatalf("mkdir ws: %v", err)
	}
	for _, hex := range []string{"hex1", "hex2"} {
		if err := os.WriteFile(filepath.Join(tmp, hex), []byte("PK\x03\x04dummy"), 0o644); err != nil {
			t.Fatalf("write blob %s: %v", hex, err)
		}
	}
	root, err := os.OpenRoot(wsDir)
	if err != nil {
		t.Fatalf("open root: %v", err)
	}
	defer func() { _ = root.Close() }()

	ws := &driver.WorkspaceContext{
		Root: root, DisableReflink: true, Next: &driver.AddonsManifest{Digests: make(map[string]string)},
		BlobFilePath: func(hex string) string { return filepath.Join(tmp, hex) },
	}
	inj := &Injector{}
	injectTestMods(t, inj, ws)
	if err := inj.Finalize(ws); err != nil {
		t.Fatalf("Finalize: %v", err)
	}
	if !slices.Contains(ws.Next.Files, "mods/bobinserters_3.0.0.zip") || !slices.Contains(ws.Next.Files, "mods/mod-list.json") {
		t.Fatalf("unexpected tracked files: %v", ws.Next.Files)
	}
	assertModListJSON(t, wsDir, "base", "bobinserters", "flib")
	inj.Cleanup(root, driver.AddonsManifest{})
	if _, err := root.Lstat(filepath.FromSlash("mods/mod-list.json")); !os.IsNotExist(err) {
		t.Fatalf("expected mod-list.json removed on Cleanup, err=%v", err)
	}
}

func injectTestMods(t *testing.T, inj *Injector, ws *driver.WorkspaceContext) {
	t.Helper()
	inputs := []struct{ pkg, ver, fname, hex string }{
		{"bobinserters", "3.0.0", "bobinserters_3.0.0.zip", "hex1"},
		{"flib", "0.15.0", "flib_0.15.0.zip", "hex2"},
	}
	for _, in := range inputs {
		err := inj.Inject(ws, corev1.InstanceAddon{
			Repository: "factorio-mods", Package: in.pkg, Version: in.ver,
			InstallMode: corev1.AddonInstallModeFactorioMod, TargetDir: defaultTargetDir,
		}, &driver.CachedArtifactMeta{
			Coordinate: "fm." + in.pkg, Digest: "sha256:" + in.hex, HexDigest: in.hex, FileName: in.fname,
		})
		if err != nil {
			t.Fatalf("Inject %s: %v", in.pkg, err)
		}
	}
}

func assertModListJSON(t *testing.T, wsDir string, want ...string) {
	t.Helper()
	raw, err := os.ReadFile(filepath.Join(wsDir, "mods", "mod-list.json"))
	if err != nil {
		t.Fatalf("read mod-list.json: %v", err)
	}
	var doc modListDoc
	if err := json.Unmarshal(raw, &doc); err != nil {
		t.Fatalf("decode mod-list.json: %v", err)
	}
	if len(doc.Mods) != len(want) {
		t.Fatalf("unexpected mod-list.json entries: %+v", doc.Mods)
	}
	for i, name := range want {
		if doc.Mods[i].Name != name || !doc.Mods[i].Enabled {
			t.Fatalf("mod-list[%d] = %+v, want %q enabled", i, doc.Mods[i], name)
		}
	}
}
