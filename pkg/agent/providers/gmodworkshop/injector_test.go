package gmodworkshop

import (
	"bytes"
	"encoding/binary"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"

	"github.com/smartcat999/game-panel-cloud/pkg/agent/driver"
	corev1 "github.com/smartcat999/game-panel-cloud/pkg/apis/core/v1"
	registryv1 "github.com/smartcat999/game-panel-cloud/pkg/apis/registry/v1"
)

func buildTestGMA(files map[string]string) []byte {
	var buf bytes.Buffer
	buf.WriteString(gmaMagic)
	buf.WriteByte(3)
	_ = binary.Write(&buf, binary.LittleEndian, uint64(76561198000000000))
	_ = binary.Write(&buf, binary.LittleEndian, uint64(1700000000))
	buf.WriteByte(0) // empty required-content terminator
	buf.WriteString("TestAddon\x00Desc\x00Author\x00")
	_ = binary.Write(&buf, binary.LittleEndian, uint32(1))

	type item struct {
		path string
		body string
	}
	var ordered []item
	for p, b := range files {
		ordered = append(ordered, item{path: p, body: b})
	}
	for i, it := range ordered {
		_ = binary.Write(&buf, binary.LittleEndian, uint32(i+1))
		buf.WriteString(it.path)
		buf.WriteByte(0)
		_ = binary.Write(&buf, binary.LittleEndian, int64(len(it.body)))
		_ = binary.Write(&buf, binary.LittleEndian, uint32(0))
	}
	_ = binary.Write(&buf, binary.LittleEndian, uint32(0))
	for _, it := range ordered {
		buf.WriteString(it.body)
	}
	return buf.Bytes()
}

func setupGModTestWorkspace(t *testing.T, tmp, gmaHex, treeHex string) (*os.Root, string) {
	t.Helper()
	wsDir := filepath.Join(tmp, "ws")
	for _, p := range []string{wsDir, filepath.Join(tmp, gmaHex), filepath.Join(tmp, treeHex, "materials")} {
		if err := os.MkdirAll(p, 0o755); err != nil {
			t.Fatalf("mkdir %s: %v", p, err)
		}
	}
	if err := os.WriteFile(filepath.Join(tmp, gmaHex, "addon.gma"), buildTestGMA(map[string]string{"lua/autorun/hello.lua": "print('hi')\n"}), 0o644); err != nil {
		t.Fatalf("write gma: %v", err)
	}
	if err := os.WriteFile(filepath.Join(tmp, treeHex, "materials", "test.vmt"), []byte("LightmappedGeneric {}"), 0o644); err != nil {
		t.Fatalf("write tree: %v", err)
	}
	root, err := os.OpenRoot(wsDir)
	if err != nil {
		t.Fatalf("open root: %v", err)
	}
	t.Cleanup(func() { _ = root.Close() })
	return root, wsDir
}

func TestGModWorkshopInjectorGMATreeAndLua(t *testing.T) {
	tmp := t.TempDir()
	gmaHex, treeHex := "gma1", "tree2"
	root, wsDir := setupGModTestWorkspace(t, tmp, gmaHex, treeHex)

	ws := &driver.WorkspaceContext{
		Root: root, DisableReflink: true, Next: &driver.AddonsManifest{Digests: make(map[string]string)},
		BlobExtractedDir: func(hex string) string { return filepath.Join(tmp, hex) },
	}
	inj := &Injector{}
	for _, tc := range []struct{ pkg, hex string }{{"104606562", gmaHex}, {"111412589", treeHex}} {
		if err := inj.Inject(ws, corev1.InstanceAddon{
			Repository: "gmod-workshop", Package: tc.pkg, Version: "1",
			InstallMode: corev1.AddonInstallModeGModWorkshop, TargetDir: defaultAddonsDir,
		}, &driver.CachedArtifactMeta{
			Coordinate: "gmod-workshop." + tc.pkg + ".1", Digest: "sha256:" + tc.hex, HexDigest: tc.hex, ArchiveFormat: registryv1.ArchiveFormatTarGz,
		}); err != nil {
			t.Fatalf("Inject %s: %v", tc.pkg, err)
		}
	}
	if err := inj.Finalize(ws); err != nil {
		t.Fatalf("Finalize: %v", err)
	}
	for _, p := range []string{"garrysmod/addons/gp_ws_104606562/lua/autorun/hello.lua", "garrysmod/addons/gp_ws_111412589/materials/test.vmt"} {
		if _, err := root.Lstat(p); err != nil {
			t.Fatalf("expected materialized %s: %v", p, err)
		}
	}
	luaRaw, err := os.ReadFile(filepath.Join(wsDir, filepath.FromSlash(workshopLuaRelPath)))
	if err != nil || !strings.Contains(string(luaRaw), `resource.AddWorkshop("104606562")`) || !strings.Contains(string(luaRaw), `resource.AddWorkshop("111412589")`) {
		t.Fatalf("unexpected workshop lua: err=%v raw=%q", err, string(luaRaw))
	}
	if !slices.Contains(ws.Next.Files, workshopLuaRelPath) || !slices.Contains(ws.Next.Dirs, "garrysmod/addons/gp_ws_104606562") {
		t.Fatalf("unexpected Next manifest: %+v", ws.Next)
	}
	inj.Cleanup(root, driver.AddonsManifest{})
	if _, err := root.Lstat(filepath.FromSlash(workshopLuaRelPath)); !os.IsNotExist(err) {
		t.Fatalf("expected %s removed on Cleanup, err=%v", workshopLuaRelPath, err)
	}
}

func TestGModWorkshopInjectorRejectsTraversal(t *testing.T) {
	tmp := t.TempDir()
	badHex := "bad3"
	if err := os.WriteFile(filepath.Join(tmp, badHex+".gma"), buildTestGMA(map[string]string{"../../escape.txt": "bad"}), 0o644); err != nil {
		t.Fatalf("write bad gma: %v", err)
	}
	wsDir := filepath.Join(tmp, "ws")
	if err := os.MkdirAll(wsDir, 0o755); err != nil {
		t.Fatalf("mkdir ws: %v", err)
	}
	root, err := os.OpenRoot(wsDir)
	if err != nil {
		t.Fatalf("open root: %v", err)
	}
	defer func() { _ = root.Close() }()

	ws := &driver.WorkspaceContext{
		Root: root, DisableReflink: true, Next: &driver.AddonsManifest{Digests: make(map[string]string)},
		BlobFilePath: func(hex string) string { return filepath.Join(tmp, hex+".gma") },
	}
	err = (&Injector{}).Inject(ws, corev1.InstanceAddon{
		Package: "99999", InstallMode: corev1.AddonInstallModeGModWorkshop,
	}, &driver.CachedArtifactMeta{
		Coordinate: "gmod-workshop.99999.1", HexDigest: badHex, ArchiveFormat: registryv1.ArchiveFormatRaw, FileName: "bad.gma",
	})
	if err == nil || !strings.Contains(err.Error(), "unsafe gmad entry path") {
		t.Fatalf("expected traversal rejection error, got %v", err)
	}
}
