package arkworkshop

import (
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/smartcat999/game-panel-cloud/pkg/agent/driver"
	corev1 "github.com/smartcat999/game-panel-cloud/pkg/apis/core/v1"
)

func TestARKWorkshopInjectorPatchAndCleanup(t *testing.T) {
	wsDir := filepath.Join(t.TempDir(), "ws")
	gusFull := filepath.Join(wsDir, filepath.FromSlash(gusINIPath))
	if err := os.MkdirAll(filepath.Dir(gusFull), 0o755); err != nil {
		t.Fatalf("mkdir: %v", err)
	}
	initialINI := "[ServerSettings]\nServerPassword=secret\nXPMultiplier=2.0\n\n[SessionSettings]\nSessionName=MyARK\n"
	if err := os.WriteFile(gusFull, []byte(initialINI), 0o644); err != nil {
		t.Fatalf("write ini: %v", err)
	}
	root, err := os.OpenRoot(wsDir)
	if err != nil {
		t.Fatalf("open root: %v", err)
	}
	defer func() { _ = root.Close() }()

	ws := &driver.WorkspaceContext{Root: root, Next: &driver.AddonsManifest{Digests: make(map[string]string)}}
	inj := &Injector{}
	for _, wid := range []string{"731604991", "1609138312", "731604991"} {
		if err := inj.Inject(ws, corev1.InstanceAddon{Package: wid, InstallMode: corev1.AddonInstallModeARKWorkshop}, nil); err != nil {
			t.Fatalf("Inject %s: %v", wid, err)
		}
	}
	if err := inj.Finalize(ws); err != nil {
		t.Fatalf("Finalize: %v", err)
	}
	activeBytes, err := os.ReadFile(filepath.Join(wsDir, filepath.FromSlash(activeModsFileRelPath)))
	if err != nil || string(activeBytes) != "731604991,1609138312\n" {
		t.Fatalf("unexpected gp_active_mods.txt: err=%v raw=%q", err, string(activeBytes))
	}
	iniBytes, err := os.ReadFile(gusFull)
	if err != nil || !strings.Contains(string(iniBytes), "ActiveMods=731604991,1609138312") || !strings.Contains(string(iniBytes), "SessionName=MyARK") {
		t.Fatalf("unexpected GameUserSettings.ini: err=%v raw=%q", err, string(iniBytes))
	}
	inj.Cleanup(root, driver.AddonsManifest{})
	if _, err := root.Lstat(filepath.FromSlash(activeModsFileRelPath)); !os.IsNotExist(err) {
		t.Fatalf("expected gp_active_mods.txt removed, err=%v", err)
	}
	cleanedINI, _ := os.ReadFile(gusFull)
	if strings.Contains(string(cleanedINI), "731604991") || !strings.Contains(string(cleanedINI), "ActiveMods=\n") {
		t.Fatalf("expected ActiveMods cleared cleanly, got:\n%s", string(cleanedINI))
	}
}
