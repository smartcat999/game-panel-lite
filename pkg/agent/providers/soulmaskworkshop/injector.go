package soulmaskworkshop

import (
	"fmt"
	"os"
	"path/filepath"
	"strings"

	"github.com/smartcat999/game-panel-cloud/pkg/agent/driver"
	corev1 "github.com/smartcat999/game-panel-cloud/pkg/apis/core/v1"
	"github.com/smartcat999/game-panel-cloud/pkg/infra/volume"
)

const (
	stateKey        = corev1.AddonInstallModeSoulmaskWorkshop + ":state"
	modsFileRelPath = "saves/gp_workshop_mods.txt"
)

type soulmaskWorkshopState struct {
	ids []string
}

func init() {
	driver.RegisterAddonInjector(&Injector{})
}

// Injector records ordered Soulmask Steam Workshop IDs in saves/gp_workshop_mods.txt for -mod= launch flags.
type Injector struct{}

// Mode returns the canonical soulmask_workshop addon installMode identifier.
func (*Injector) Mode() string {
	return corev1.AddonInstallModeSoulmaskWorkshop
}

// Inject validates and records a numeric Soulmask Steam Workshop mod ID.
func (*Injector) Inject(ws *driver.WorkspaceContext, addon corev1.InstanceAddon, _ *driver.CachedArtifactMeta) error {
	wid := strings.TrimSpace(addon.Package)
	if !isDigitsOnly(wid) {
		return fmt.Errorf("soulmask_workshop addon %q requires a numeric Steam Workshop ID", addon.Package)
	}
	st := driver.GetOrInitState(ws, stateKey, func() *soulmaskWorkshopState { return &soulmaskWorkshopState{} })
	st.ids = driver.AppendUniqueStr(st.ids, wid)
	ws.Next.Files = driver.AppendUniqueStr(ws.Next.Files, modsFileRelPath)
	return nil
}

// Finalize writes saves/gp_workshop_mods.txt atomically with comma-separated Workshop IDs.
func (*Injector) Finalize(ws *driver.WorkspaceContext) error {
	st := driver.GetOrInitState(ws, stateKey, func() *soulmaskWorkshopState { return &soulmaskWorkshopState{} })
	return volume.WriteFileAtomicInRoot(ws.Root, modsFileRelPath, []byte(strings.Join(st.ids, ",")+"\n"), 0o644)
}

// Cleanup removes saves/gp_workshop_mods.txt when all Soulmask addons are removed.
func (*Injector) Cleanup(root *os.Root, _ driver.AddonsManifest) {
	if root != nil {
		_ = root.Remove(filepath.FromSlash(modsFileRelPath))
	}
}

func isDigitsOnly(s string) bool {
	if s == "" {
		return false
	}
	for i := range len(s) {
		if s[i] < '0' || s[i] > '9' {
			return false
		}
	}
	return true
}
