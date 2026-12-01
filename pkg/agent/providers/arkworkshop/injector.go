package arkworkshop

import (
	"os"
	"path/filepath"
	"slices"
	"strings"

	"github.com/smartcat999/game-panel-cloud/pkg/agent/driver"
	corev1 "github.com/smartcat999/game-panel-cloud/pkg/apis/core/v1"
	"github.com/smartcat999/game-panel-cloud/pkg/infra/volume"
)

const (
	stateKey              = corev1.AddonInstallModeARKWorkshop + ":state"
	activeModsFileRelPath = "ShooterGame/Saved/Config/LinuxServer/gp_active_mods.txt"
	gusINIPath            = "ShooterGame/Saved/Config/LinuxServer/GameUserSettings.ini"
)

type arkWorkshopState struct {
	ids []string
}

func init() {
	driver.RegisterAddonInjector(&Injector{})
}

// Injector writes ARK ActiveMods configuration in GameUserSettings.ini and gp_active_mods.txt.
type Injector struct{}

// Mode returns the canonical ark_workshop addon installMode identifier.
func (*Injector) Mode() string {
	return corev1.AddonInstallModeARKWorkshop
}

// Inject records a numeric ARK Steam Workshop mod ID for ordered ActiveMods generation.
func (*Injector) Inject(ws *driver.WorkspaceContext, addon corev1.InstanceAddon, _ *driver.CachedArtifactMeta) error {
	wid := strings.TrimSpace(addon.Package)
	if !isDigitsOnly(wid) {
		return &invalidWorkshopIDError{pkg: addon.Package}
	}
	st := driver.GetOrInitState(ws, stateKey, func() *arkWorkshopState { return &arkWorkshopState{} })
	st.ids = driver.AppendUniqueStr(st.ids, wid)
	ws.Next.Files = driver.AppendUniqueStr(ws.Next.Files, activeModsFileRelPath)
	return nil
}

// Finalize writes gp_active_mods.txt and synchronizes ActiveMods= under [ServerSettings] in GameUserSettings.ini.
func (*Injector) Finalize(ws *driver.WorkspaceContext) error {
	st := driver.GetOrInitState(ws, stateKey, func() *arkWorkshopState { return &arkWorkshopState{} })
	csv := strings.Join(st.ids, ",")
	if err := volume.WriteFileAtomicInRoot(ws.Root, activeModsFileRelPath, []byte(csv+"\n"), 0o644); err != nil {
		return err
	}
	return patchGameUserSettings(ws.Root, csv)
}

// Cleanup removes gp_active_mods.txt and clears ActiveMods= in GameUserSettings.ini if present.
func (*Injector) Cleanup(root *os.Root, _ driver.AddonsManifest) {
	if root == nil {
		return
	}
	_ = root.Remove(filepath.FromSlash(activeModsFileRelPath))
	raw, err := volume.ReadOptionalFileInRoot(root, gusINIPath)
	if err != nil || len(raw) == 0 {
		return
	}
	_ = patchGameUserSettings(root, "")
}

type invalidWorkshopIDError struct{ pkg string }

func (e *invalidWorkshopIDError) Error() string {
	return "ark_workshop addon " + e.pkg + " requires a numeric Steam Workshop ID"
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

func patchGameUserSettings(root *os.Root, activeModsCSV string) error {
	raw, err := volume.ReadOptionalFileInRoot(root, gusINIPath)
	if err != nil {
		return err
	}
	patched := upsertActiveModsINI(string(raw), activeModsCSV)
	return volume.WriteFileAtomicInRoot(root, gusINIPath, []byte(patched), 0o644)
}

func upsertActiveModsINI(raw, activeModsCSV string) string {
	normalized := strings.ReplaceAll(strings.TrimRight(strings.ReplaceAll(raw, "\r\n", "\n"), "\n"), "\r", "\n")
	var lines []string
	if normalized != "" {
		lines = strings.Split(normalized, "\n")
	}
	serverSecIdx := slices.IndexFunc(lines, func(l string) bool {
		return strings.EqualFold(strings.TrimSpace(l), "[ServerSettings]")
	})
	if serverSecIdx < 0 {
		if activeModsCSV == "" && len(lines) == 0 {
			return ""
		}
		out := append(lines, "[ServerSettings]", "ActiveMods="+activeModsCSV)
		return strings.Join(out, "\n") + "\n"
	}
	endSecIdx := len(lines)
	for i := serverSecIdx + 1; i < len(lines); i++ {
		if strings.HasPrefix(strings.TrimSpace(lines[i]), "[") {
			endSecIdx = i
			break
		}
		if k, _, ok := strings.Cut(lines[i], "="); ok && strings.EqualFold(strings.TrimSpace(k), "ActiveMods") {
			lines[i] = "ActiveMods=" + activeModsCSV
			return strings.Join(lines, "\n") + "\n"
		}
	}
	lines = slices.Insert(lines, endSecIdx, "ActiveMods="+activeModsCSV)
	return strings.Join(lines, "\n") + "\n"
}
