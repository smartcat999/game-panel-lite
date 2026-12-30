package app

import (
	"context"
	"testing"
	"unicode"

	"github.com/smartcat999/game-panel-cloud/pkg/infra/mail"
)

func TestAllBuiltInAppsHaveCompleteEnglishLocaleOverlay(t *testing.T) {
	apps := BuiltInApps()
	overlays := loadEnglishOverlays()
	for _, a := range apps {
		name := a.Metadata.Name
		if overlays[name] == nil {
			t.Errorf("built-in app %q is missing pkg/models/core/app/locales/en/%s.yaml", name, name)
			continue
		}
		localized := LocalizeAppForLocale(a, mail.LocaleEN)
		assertNoCJK(t, name, "displayName", localized.DisplayName)
		assertNoCJK(t, name, "tagline", localized.Tagline)
		assertNoCJK(t, name, "summary", localized.Summary)
		if localized.AddonBinding != nil {
			assertNoCJK(t, name, "addonBinding.label", localized.AddonBinding.Label)
			for _, sub := range localized.AddonBinding.Additional {
				assertNoCJK(t, name, "addonBinding.additional."+sub.Repository+".label", sub.Label)
			}
		}
		for _, f := range localized.ConfigSchema {
			assertNoCJK(t, name, "field."+f.Name+".label", f.Label)
			assertNoCJK(t, name, "field."+f.Name+".group", f.Group)
			assertNoCJK(t, name, "field."+f.Name+".help", f.Help)
		}
		for _, p := range localized.ConfigPresets {
			assertNoCJK(t, name, "preset."+p.ID+".name", p.Name)
			assertNoCJK(t, name, "preset."+p.ID+".description", p.Description)
		}
	}
}

func TestLocalizeAppDoesNotMutateSource(t *testing.T) {
	var cs16 *AppLocaleOverlay
	_ = cs16
	apps := BuiltInApps()
	var orig = apps[0]
	origDisplay := orig.DisplayName
	origFieldLabel := orig.ConfigSchema[0].Label

	enCtx := mail.WithLocale(context.Background(), mail.LocaleEN)
	localized := LocalizeApp(enCtx, orig)
	if localized == orig {
		t.Fatalf("expected localized copy, got identical pointer")
	}
	if orig.DisplayName != origDisplay || orig.ConfigSchema[0].Label != origFieldLabel {
		t.Fatalf("LocalizeApp mutated original app struct")
	}
	if localized.DisplayName == origDisplay && containsHan(origDisplay) {
		t.Fatalf("expected English displayName for %q, got %q", orig.Metadata.Name, localized.DisplayName)
	}
}

func assertNoCJK(t *testing.T, appName, field, val string) {
	t.Helper()
	if containsHan(val) {
		t.Errorf("app %q %s still contains CJK after EN localization: %q", appName, field, val)
	}
}

func containsHan(s string) bool {
	for _, r := range s {
		if unicode.Is(unicode.Han, r) {
			return true
		}
	}
	return false
}
