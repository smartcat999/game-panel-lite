package unturnedworkshop

import (
	"encoding/json"
	"os"
	"path/filepath"
	"slices"
	"testing"

	"github.com/smartcat999/game-panel-cloud/pkg/agent/driver"
	corev1 "github.com/smartcat999/game-panel-cloud/pkg/apis/core/v1"
)

func TestUnturnedWorkshopInjectorMergeAndCleanup(t *testing.T) {
	tmp := t.TempDir()
	wsDir := filepath.Join(tmp, "ws")
	srcHex := "ut123"
	srcFile := filepath.Join(tmp, srcHex, "Vehicles", "Car.dat")
	if err := os.MkdirAll(filepath.Dir(srcFile), 0o755); err != nil {
		t.Fatalf("mkdir src: %v", err)
	}
	if err := os.WriteFile(srcFile, []byte("car-data"), 0o644); err != nil {
		t.Fatalf("write src: %v", err)
	}
	cfgPath := filepath.Join(wsDir, filepath.FromSlash(workshopDownloadCfgPath))
	if err := os.MkdirAll(filepath.Dir(cfgPath), 0o755); err != nil {
		t.Fatalf("mkdir cfg: %v", err)
	}
	if err := os.WriteFile(cfgPath, []byte(`{"Should_Monitor_Updates":true,"Query_Cache_Max_Age_Seconds":300,"File_IDs":[999]}`), 0o644); err != nil {
		t.Fatalf("write existing cfg: %v", err)
	}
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
		Repository: "unturned-workshop", Package: "1753134636", Version: "1",
		InstallMode: corev1.AddonInstallModeUnturnedWorkshop, TargetDir: defaultWorkshopDir,
	}, &driver.CachedArtifactMeta{Coordinate: "unturned-workshop.1753134636.1", Digest: "sha256:" + srcHex, HexDigest: srcHex})
	if err != nil {
		t.Fatalf("Inject: %v", err)
	}
	if err := inj.Finalize(ws); err != nil {
		t.Fatalf("Finalize: %v", err)
	}
	if !slices.Contains(ws.Next.Dirs, defaultWorkshopDir+"/1753134636") {
		t.Fatalf("expected tracked item dir, got %v", ws.Next.Dirs)
	}
	if _, err := root.Lstat(filepath.FromSlash(defaultWorkshopDir + "/1753134636/Vehicles/Car.dat")); err != nil {
		t.Fatalf("expected materialized mod file: %v", err)
	}
	checkUnturnedConfig(t, cfgPath, []uint64{1753134636})

	inj.Cleanup(root, driver.AddonsManifest{})
	checkUnturnedConfig(t, cfgPath, []uint64{})
}

func checkUnturnedConfig(t *testing.T, cfgPath string, wantIDs []uint64) {
	t.Helper()
	raw, err := os.ReadFile(cfgPath)
	if err != nil {
		t.Fatalf("read %s: %v", cfgPath, err)
	}
	var got struct {
		FileIDs            []uint64 `json:"File_IDs"`
		UseCachedDownloads bool     `json:"Use_Cached_Downloads"`
		ShouldMonitor      bool     `json:"Should_Monitor_Updates"`
		CacheMaxAge        int      `json:"Query_Cache_Max_Age_Seconds"`
	}
	if err := json.Unmarshal(raw, &got); err != nil {
		t.Fatalf("unmarshal %s: %v", cfgPath, err)
	}
	if !slices.Equal(got.FileIDs, wantIDs) || !got.UseCachedDownloads || !got.ShouldMonitor || got.CacheMaxAge != 300 {
		t.Fatalf("unexpected WorkshopDownloadConfig.json: %+v (want File_IDs=%v)", got, wantIDs)
	}
}
