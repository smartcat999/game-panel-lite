package soulmaskworkshop

import (
	"os"
	"path/filepath"
	"slices"
	"testing"

	"github.com/smartcat999/game-panel-cloud/pkg/agent/driver"
	corev1 "github.com/smartcat999/game-panel-cloud/pkg/apis/core/v1"
)

func TestSoulmaskWorkshopInjectorFinalizeAndCleanup(t *testing.T) {
	wsDir := filepath.Join(t.TempDir(), "ws")
	if err := os.MkdirAll(wsDir, 0o755); err != nil {
		t.Fatalf("mkdir: %v", err)
	}
	root, err := os.OpenRoot(wsDir)
	if err != nil {
		t.Fatalf("open root: %v", err)
	}
	defer func() { _ = root.Close() }()

	ws := &driver.WorkspaceContext{Root: root, Next: &driver.AddonsManifest{Digests: make(map[string]string)}}
	inj := &Injector{}
	for _, wid := range []string{"3331511657", "3325592770", "3331511657"} {
		if err := inj.Inject(ws, corev1.InstanceAddon{Package: wid, InstallMode: corev1.AddonInstallModeSoulmaskWorkshop}, nil); err != nil {
			t.Fatalf("Inject %s: %v", wid, err)
		}
	}
	if !slices.Contains(ws.Next.Files, modsFileRelPath) {
		t.Fatalf("expected tracked %s in Next.Files, got %v", modsFileRelPath, ws.Next.Files)
	}
	if err := inj.Finalize(ws); err != nil {
		t.Fatalf("Finalize: %v", err)
	}
	raw, err := os.ReadFile(filepath.Join(wsDir, filepath.FromSlash(modsFileRelPath)))
	if err != nil || string(raw) != "3331511657,3325592770\n" {
		t.Fatalf("unexpected %s: err=%v raw=%q", modsFileRelPath, err, string(raw))
	}
	inj.Cleanup(root, driver.AddonsManifest{})
	if _, err := root.Lstat(filepath.FromSlash(modsFileRelPath)); !os.IsNotExist(err) {
		t.Fatalf("expected %s removed on Cleanup, err=%v", modsFileRelPath, err)
	}
}
