package app

import (
	"encoding/json"
	"strings"
	"testing"

	corev1 "github.com/smartcat999/game-panel-cloud/pkg/apis/core/v1"
)

func TestBuiltInAppJSONTemplatesEscapeSpecialCharacters(t *testing.T) {
	adversarial := `My "Quoted" \ Server` + "\n" + `Line2`
	for _, a := range BuiltInApps() {
		values := make(map[string]string, len(a.ConfigSchema))
		for _, f := range a.ConfigSchema {
			switch f.Type {
			case "number", "boolean", "select":
				values[f.Name] = f.Default
			default:
				values[f.Name] = adversarial
			}
		}
		for _, ft := range a.FileTemplates {
			trimmed := strings.TrimSpace(ft.Content)
			if !strings.HasPrefix(trimmed, "{") || strings.HasPrefix(trimmed, "{{") {
				continue
			}
			rendered, err := RenderTemplate(ft.Content, values, a.RecommendedVersion)
			if err != nil {
				t.Fatalf("app %s template %s render failed: %v", a.Metadata.Name, ft.Path, err)
			}
			if !json.Valid([]byte(rendered)) {
				t.Fatalf("app %s template %s rendered invalid JSON:\n%s", a.Metadata.Name, ft.Path, rendered)
			}
		}
	}
}

func TestBuiltInAppAnchorFilesRelativeToSingleSubtree(t *testing.T) {
	for _, a := range BuiltInApps() {
		sp := a.StoragePolicy
		if sp == nil {
			continue
		}
		sub := strings.Trim(strings.TrimSpace(sp.BackupSubtree), "/")
		if sub == "" || sub == "." || strings.Contains(sub, ",") {
			continue
		}
		prefix := sub + "/"
		for _, anchor := range sp.AnchorFiles {
			clean := strings.Trim(strings.TrimSpace(anchor), "/")
			if clean == sub || strings.HasPrefix(clean, prefix) {
				t.Fatalf("app %s anchorFile %q must be relative to single backupSubtree %q", a.Metadata.Name, anchor, sub)
			}
		}
	}
}

func TestExtractArchiveAddonsIncludesAdditionalBindingsAndCS2Workshop(t *testing.T) {
	var cs2 *corev1.App
	for _, a := range BuiltInApps() {
		if a.Metadata.Name == "counter-strike-2" {
			cs2 = a
			break
		}
	}
	if cs2 == nil {
		t.Fatal("counter-strike-2 built-in app not found")
	}
	files := []string{
		"game/csgo/addons/metamod/metamod.vdf",
		"game/csgo/addons/counterstrikesharp/plugins/RetakesPlugin/RetakesPlugin.dll",
	}
	textFiles := map[string]string{
		"game/csgo/cfg/gp_workshop_maps.cfg": "// Managed\n// host_workshop_map 3070244462 (Aim Botz)\n",
	}
	got := ExtractArchiveAddons(cs2, files, textFiles)
	foundPlugin, foundWorkshop := false, false
	for _, item := range got {
		if item.InstallMode == corev1.AddonInstallModeCS2Plugin && item.Package == "RetakesPlugin" {
			foundPlugin = true
		}
		if item.InstallMode == corev1.AddonInstallModeCS2Workshop && item.Package == "3070244462" && item.Title == "Aim Botz" {
			foundWorkshop = true
		}
	}
	if !foundPlugin || !foundWorkshop {
		t.Fatalf("expected both cs2_plugin and cs2_workshop addons extracted, got %+v", got)
	}
}
