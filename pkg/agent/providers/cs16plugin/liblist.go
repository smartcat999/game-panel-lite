package cs16plugin

import (
	"fmt"
	"os"
	"path"
	"strings"
)

const (
	liblistRelPath   = "cstrike/liblist.gam"
	pluginsINIRel    = "cstrike/addons/metamod/plugins.ini"
	metamodSoRelPath = "cstrike/addons/metamod/metamod_i386.so"
	amxxSoRelPath    = "cstrike/addons/amxmodx/dlls/amxmodx_mm_i386.so"
	yapbSoRelPath    = "cstrike/addons/yapb/bin/yapb.so"
	metamodGamLine   = `gamedll_linux "addons/metamod/metamod_i386.so"`
	vanillaGamLine   = `gamedll_linux "dlls/cs.so"`
	amxxPluginLine   = "linux addons/amxmodx/dlls/amxmodx_mm_i386.so"
	yapbPluginLine   = "linux addons/yapb/bin/yapb.so"
	managedMarker    = "; managed-by-gamepanel"
)

func hasFileInRoot(root *os.Root, rel string) bool {
	if root == nil {
		return false
	}
	info, err := root.Stat(rel)
	return err == nil && !info.IsDir()
}

func patchLiblistMetamod(root *os.Root) error {
	raw, err := root.ReadFile(liblistRelPath)
	if err != nil {
		if os.IsNotExist(err) {
			return nil
		}
		return fmt.Errorf("read %s: %w", liblistRelPath, err)
	}
	updated, changed := rewriteLiblistLinuxDLL(string(raw), metamodGamLine)
	if !changed {
		return nil
	}
	return root.WriteFile(liblistRelPath, []byte(updated), 0o644)
}

func unpatchLiblistMetamod(root *os.Root) error {
	raw, err := root.ReadFile(liblistRelPath)
	if err != nil {
		if os.IsNotExist(err) {
			return nil
		}
		return fmt.Errorf("read %s: %w", liblistRelPath, err)
	}
	updated, changed := rewriteLiblistLinuxDLL(string(raw), vanillaGamLine)
	if !changed {
		return nil
	}
	return root.WriteFile(liblistRelPath, []byte(updated), 0o644)
}

func rewriteLiblistLinuxDLL(content, desiredLine string) (string, bool) {
	lines := strings.Split(strings.ReplaceAll(content, "\r\n", "\n"), "\n")
	found := false
	changed := false
	for i, ln := range lines {
		trimmed := strings.TrimSpace(ln)
		if strings.HasPrefix(strings.ToLower(trimmed), "gamedll_linux") {
			found = true
			if trimmed != desiredLine {
				lines[i] = desiredLine
				changed = true
			}
		}
	}
	if !found && desiredLine == metamodGamLine {
		lines = append(lines, desiredLine)
		changed = true
	}
	return strings.Join(lines, "\n"), changed
}

func isManagedMetamodPluginLine(ln string) bool {
	low := strings.ToLower(strings.TrimSpace(ln))
	return strings.Contains(low, managedMarker) ||
		strings.Contains(low, "addons/amxmodx/dlls/amxmodx_mm_i386.so") ||
		strings.Contains(low, "addons/yapb/bin/yapb.so")
}

func syncMetamodPluginsINI(root *os.Root, enableAMXX, enableYaPB bool) error {
	existing, err := root.ReadFile(pluginsINIRel)
	if err != nil && !os.IsNotExist(err) {
		return fmt.Errorf("read %s: %w", pluginsINIRel, err)
	}
	var kept []string
	for _, ln := range strings.Split(strings.ReplaceAll(string(existing), "\r\n", "\n"), "\n") {
		if isManagedMetamodPluginLine(ln) {
			continue
		}
		if strings.TrimSpace(ln) != "" {
			kept = append(kept, ln)
		}
	}
	if enableAMXX {
		kept = append(kept, amxxPluginLine)
	}
	if enableYaPB {
		kept = append(kept, yapbPluginLine)
	}
	if len(kept) == 0 && os.IsNotExist(err) {
		return nil
	}
	if mkErr := root.MkdirAll(path.Dir(pluginsINIRel), 0o755); mkErr != nil {
		return mkErr
	}
	body := strings.Join(kept, "\n") + "\n"
	return root.WriteFile(pluginsINIRel, []byte(body), 0o644)
}

var yapbRuntimeDirSuffixes = []string{
	"/yapb/data/train",
	"/yapb/data/logs",
	"/yapb/data/pwf",
}

func isYaPBRuntimeDir(dstRel string) bool {
	low := strings.ToLower(strings.Trim(strings.ReplaceAll(dstRel, "\\", "/"), "/"))
	for _, suffix := range yapbRuntimeDirSuffixes {
		if strings.HasSuffix("/"+low, suffix) {
			return true
		}
	}
	return false
}

func ensureYaPBRuntimeDirs(root *os.Root) {
	if root == nil {
		return
	}
	for _, suffix := range yapbRuntimeDirSuffixes {
		dir := "cstrike/addons" + suffix
		if info, err := root.Stat(dir); err == nil && !info.IsDir() {
			_ = root.Remove(dir)
		}
		_ = root.MkdirAll(dir, 0o755)
	}
}
