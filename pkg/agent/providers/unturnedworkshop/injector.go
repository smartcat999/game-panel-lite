package unturnedworkshop

import (
	"bytes"
	"encoding/json"
	"fmt"
	"os"
	"slices"
	"strconv"
	"strings"

	"github.com/smartcat999/game-panel-cloud/pkg/agent/driver"
	corev1 "github.com/smartcat999/game-panel-cloud/pkg/apis/core/v1"
	"github.com/smartcat999/game-panel-cloud/pkg/infra/volume"
)

const (
	stateKey                = corev1.AddonInstallModeUnturnedWorkshop + ":state"
	defaultWorkshopDir      = "Servers/Default/Workshop/Steam/content/304930"
	workshopDownloadCfgPath = "Servers/Default/WorkshopDownloadConfig.json"
)

type utWorkshopState struct {
	ids []uint64
}

func init() {
	driver.RegisterAddonInjector(&Injector{})
}

// Injector installs Unturned Steam Workshop items and updates WorkshopDownloadConfig.json.
type Injector struct{}

// Mode returns the canonical unturned_workshop addon installMode identifier.
func (*Injector) Mode() string {
	return corev1.AddonInstallModeUnturnedWorkshop
}

// Inject materializes an extracted Unturned Workshop item directory and records its numeric File_ID.
func (*Injector) Inject(ws *driver.WorkspaceContext, addon corev1.InstanceAddon, meta *driver.CachedArtifactMeta) error {
	wid := strings.TrimSpace(addon.Package)
	parsedID, err := strconv.ParseUint(wid, 10, 64)
	if err != nil || parsedID == 0 {
		return fmt.Errorf("unturned_workshop addon %q requires a numeric Steam Workshop ID", addon.Package)
	}
	targetDir := driver.ResolveTargetDir(addon.TargetDir, defaultWorkshopDir)
	itemSubDir := targetDir + "/" + wid
	srcDir := ws.BlobExtractedDir(meta.HexDigest)
	materialized, err := volume.MaterializeTreeInRoot(srcDir, ws.Root, itemSubDir, volume.MaterializeOptions{
		ForceReplace:   ws.ForceReplaceAddon(meta.Coordinate, meta.Digest),
		RequireReflink: ws.RequireReflink,
		DisableReflink: ws.DisableReflink,
	})
	if err != nil {
		return fmt.Errorf("materialize unturned_workshop mod %s: %w", meta.Coordinate, err)
	}
	if len(materialized) == 0 {
		return fmt.Errorf("unturned_workshop mod %s extracted zero files", meta.Coordinate)
	}
	ws.Next.Dirs = driver.AppendUniqueStr(ws.Next.Dirs, itemSubDir)
	st := driver.GetOrInitState(ws, stateKey, func() *utWorkshopState { return &utWorkshopState{} })
	st.add(parsedID)
	return nil
}

// Finalize writes Servers/Default/WorkshopDownloadConfig.json while preserving unrelated user fields.
func (*Injector) Finalize(ws *driver.WorkspaceContext) error {
	st := driver.GetOrInitState(ws, stateKey, func() *utWorkshopState { return &utWorkshopState{} })
	return writeUnturnedWorkshopConfig(ws.Root, st.sortedIDs())
}

// Cleanup clears File_IDs in Servers/Default/WorkshopDownloadConfig.json when all Unturned addons are removed.
func (*Injector) Cleanup(root *os.Root, _ driver.AddonsManifest) {
	if root == nil {
		return
	}
	raw, err := volume.ReadOptionalFileInRoot(root, workshopDownloadCfgPath)
	if err != nil || len(bytes.TrimSpace(raw)) == 0 {
		return
	}
	_ = writeUnturnedWorkshopConfig(root, []uint64{})
}

func (s *utWorkshopState) add(id uint64) {
	if !slices.Contains(s.ids, id) {
		s.ids = append(s.ids, id)
	}
}

func (s *utWorkshopState) sortedIDs() []uint64 {
	if len(s.ids) == 0 {
		return []uint64{}
	}
	out := slices.Clone(s.ids)
	slices.Sort(out)
	return out
}

func writeUnturnedWorkshopConfig(root *os.Root, ids []uint64) error {
	raw, err := volume.ReadOptionalFileInRoot(root, workshopDownloadCfgPath)
	if err != nil {
		return err
	}
	cfg := make(map[string]any)
	if trimmed := bytes.TrimSpace(raw); len(trimmed) > 0 {
		if err := json.Unmarshal(trimmed, &cfg); err != nil {
			return fmt.Errorf("parse %s: %w", workshopDownloadCfgPath, err)
		}
	}
	if ids == nil {
		ids = []uint64{}
	}
	cfg["File_IDs"] = ids
	cfg["Use_Cached_Downloads"] = true
	data, err := json.MarshalIndent(cfg, "", "  ")
	if err != nil {
		return err
	}
	return volume.WriteFileAtomicInRoot(root, workshopDownloadCfgPath, append(data, '\n'), 0o644)
}
