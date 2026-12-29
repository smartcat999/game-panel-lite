package steam

import (
	"os"
	"slices"
	"strings"
	"testing"

	metav1 "github.com/smartcat999/game-panel-cloud/pkg/apis/meta/v1"
	registryv1 "github.com/smartcat999/game-panel-cloud/pkg/apis/registry/v1"
	"github.com/smartcat999/game-panel-cloud/pkg/infra/addonmirror"
)

func TestBuildServerUpdateArgs(t *testing.T) {
	tests := []struct {
		name      string
		appID     string
		branch    string
		platforms string
		appMod    string
		want      []string
	}{
		{
			name:      "default single linux branch",
			appID:     "2394010",
			branch:    "latest",
			platforms: "",
			want:      []string{"+app_info_update", "1", "+app_update", "2394010", "validate"},
		},
		{
			name:      "multi platform annotation windows then linux",
			appID:     "222860",
			branch:    "latest",
			platforms: "windows,linux",
			want: []string{
				"+app_info_update", "1",
				"+@sSteamCmdForcePlatformType", "windows", "+app_update", "222860",
				"+@sSteamCmdForcePlatformType", "linux", "+app_update", "222860",
				"validate",
			},
		},
		{
			name:      "single platform with explicit beta branch",
			appID:     "294420",
			branch:    "alpha21",
			platforms: "linux",
			want: []string{
				"+app_info_update", "1",
				"+@sSteamCmdForcePlatformType", "linux", "+app_update", "294420",
				"-beta", "alpha21",
				"validate",
			},
		},
	}
	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			got := buildServerUpdateArgs(tc.appID, tc.branch, tc.platforms, tc.appMod)
			if !slices.Equal(got, tc.want) {
				t.Fatalf("buildServerUpdateArgs(%q, %q, %q, %q) = %v, want %v", tc.appID, tc.branch, tc.platforms, tc.appMod, got, tc.want)
			}
		})
	}
}

func TestBuildServerUpdateArgsWithAppMod(t *testing.T) {
	got := buildServerUpdateArgs("90", "steam_legacy", "linux", "cstrike")
	want := []string{
		"+app_info_update", "1",
		"+@sSteamCmdForcePlatformType", "linux",
		"+app_set_config", "90", "mod", "cstrike",
		"+app_update", "90", "-beta", "steam_legacy",
		"+app_update", "90", "-beta", "steam_legacy",
		"validate",
	}
	if !slices.Equal(got, want) {
		t.Fatalf("buildServerUpdateArgs(90, steam_legacy, linux, cstrike) = %v, want %v", got, want)
	}
}

func TestResolveSteamPlatformsPrecedence(t *testing.T) {
	up := &registryv1.Upstream{
		Metadata: metav1.ObjectMeta{
			Annotations: map[string]string{registryv1.AnnotationSteamPlatforms: "windows,linux"},
		},
	}
	if got := resolveSteamPlatforms(nil, up); got != "windows,linux" {
		t.Fatalf("expected upstream annotation fallback, got %q", got)
	}
	art := &registryv1.Artifact{
		Metadata: metav1.ObjectMeta{
			Annotations: map[string]string{registryv1.AnnotationSteamPlatforms: "linux"},
		},
	}
	if got := resolveSteamPlatforms(art, up); got != "linux" {
		t.Fatalf("expected artifact annotation override, got %q", got)
	}
}

func TestResolveSteamLoginRequired(t *testing.T) {
	up := &registryv1.Upstream{
		Metadata: metav1.ObjectMeta{
			Annotations: map[string]string{registryv1.AnnotationSteamLoginRequired: "true"},
		},
	}
	if !resolveSteamLoginRequired(nil, up) {
		t.Fatalf("expected upstream steam-login-required=true")
	}
	artFalse := &registryv1.Artifact{
		Metadata: metav1.ObjectMeta{
			Annotations: map[string]string{registryv1.AnnotationSteamLoginRequired: "false"},
		},
	}
	if resolveSteamLoginRequired(artFalse, up) {
		t.Fatalf("expected artifact override to disable login requirement")
	}
	if resolveSteamLoginRequired(nil, &registryv1.Upstream{}) {
		t.Fatalf("expected default anonymous login when annotation is absent")
	}
}

func TestIsManifestOnlyWorkshopApp(t *testing.T) {
	for _, appID := range []int{addonmirror.SteamAppCS2, addonmirror.SteamAppARK, addonmirror.SteamAppSoulmask} {
		if !isManifestOnlyWorkshopApp(appID) {
			t.Fatalf("expected appID %d to be manifest-only workshop app", appID)
		}
	}
	for _, appID := range []int{addonmirror.SteamAppGMod, addonmirror.SteamAppUnturned, addonmirror.SteamAppDontStarveTogether} {
		if isManifestOnlyWorkshopApp(appID) {
			t.Fatalf("expected appID %d to download full workshop payload", appID)
		}
	}
}

func TestBuildManifestOnlyWorkshopPayload(t *testing.T) {
	cases := []struct {
		name     string
		repo     string
		pkg      string
		appID    int
		wantMaps []string
		wantJSON string
	}{
		{
			name: "cs2", repo: "cs2-workshop", pkg: "3070244462", appID: addonmirror.SteamAppCS2,
			wantMaps: []string{"3070244462"}, wantJSON: `"appId":730`,
		},
		{
			name: "ark", repo: "ark-workshop", pkg: "731604991", appID: addonmirror.SteamAppARK,
			wantMaps: nil, wantJSON: `"appId":346110`,
		},
		{
			name: "soulmask", repo: "soulmask-workshop", pkg: "3331511657", appID: addonmirror.SteamAppSoulmask,
			wantMaps: nil, wantJSON: `"appId":2646460`,
		},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			tmp := t.TempDir()
			art := &registryv1.Artifact{
				Metadata: metav1.ObjectMeta{Name: tc.repo + "." + tc.pkg + ".1700"},
				Spec:     registryv1.ArtifactSpec{Repository: tc.repo, Package: tc.pkg, Version: "1700"},
			}
			item := &addonmirror.Item{ID: tc.pkg, Title: "Test Mod", UpdatedAt: "2026-11-20T00:00:00Z"}
			rel := &addonmirror.ResolvedRelease{Build: "rev-3", UpstreamURL: "https://steamcommunity.com/sharedfiles/filedetails/?id=" + tc.pkg}
			got, err := buildManifestOnlyWorkshopPayload(nil, art, tc.appID, tc.pkg, item, rel, tmp)
			if err != nil {
				t.Fatalf("buildManifestOnlyWorkshopPayload: %v", err)
			}
			if got.ArchiveFormat != registryv1.ArchiveFormatRaw || got.FileName != "workshop-"+tc.pkg+".json" ||
				!slices.Equal(got.MapFolders, tc.wantMaps) || got.SHA256Hex == "" || got.SizeBytes == 0 {
				t.Fatalf("unexpected payload: %+v", got)
			}
			raw, err := os.ReadFile(got.LocalPath)
			if err != nil || !strings.Contains(string(raw), `"workshopId":"`+tc.pkg+`"`) || !strings.Contains(string(raw), tc.wantJSON) {
				t.Fatalf("unexpected manifest file content: err=%v raw=%q", err, string(raw))
			}
		})
	}
}
