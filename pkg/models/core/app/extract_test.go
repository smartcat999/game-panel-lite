package app

import (
	"reflect"
	"testing"

	corev1 "github.com/smartcat999/game-panel-cloud/pkg/apis/core/v1"
	metav1 "github.com/smartcat999/game-panel-cloud/pkg/apis/meta/v1"
)

func findBuiltInApp(t *testing.T, name string) *corev1.App {
	t.Helper()
	for _, a := range BuiltInApps() {
		if a.Metadata.Name == name {
			return a
		}
	}
	t.Fatalf("built-in app %q not found", name)
	return nil
}

func TestBuiltInAppsRoundTripNoFalseDiffs(t *testing.T) {
	for _, a := range BuiltInApps() {
		if len(a.ConfigSchema) == 0 || len(a.FileTemplates) == 0 {
			continue
		}
		inst := &corev1.Instance{
			Metadata: metav1.ObjectMeta{UID: "uid-" + a.Metadata.Name, Name: "inst-" + a.Metadata.Name, Annotations: map[string]string{AnnotationAppConfig: `{}`}},
			Spec:     corev1.InstanceSpec{Resources: corev1.ResourceRequirements{Requests: a.Resources, Limits: a.Resources}},
		}
		if err := RenderInstanceSpec(a, inst); err != nil {
			t.Fatalf("RenderInstanceSpec(%s): %v", a.Metadata.Name, err)
		}
		archFiles := make(map[string]string, len(inst.Spec.Files))
		for _, f := range inst.Spec.Files {
			archFiles[f.Path] = f.Content
		}
		extracted := ExtractArchiveConfigFields(a, inst.Metadata.UID, archFiles, ".")
		if len(extracted) == 0 {
			t.Fatalf("%s extracted 0 fields from rendered files", a.Metadata.Name)
		}
		items := BuildBackupConfigPreview(a, inst, extracted, ".", ".")
		if len(items) == 0 {
			t.Fatalf("%s built 0 preview items", a.Metadata.Name)
		}
		seenNames := make(map[string]bool, len(extracted))
		for _, ex := range extracted {
			seenNames[ex.Name] = true
		}
		switch a.Metadata.Name {
		case "valheim-dedicated", "core-keeper", "satisfactory-dedicated", "left-4-dead-2", "counter-strike-2", "rust-dedicated",
			"factorio-dedicated", "ark-survival-evolved", "garrys-mod", "ets2-dedicated", "soulmask-dedicated",
			"enshrouded-dedicated", "vrising-dedicated",
			"minecraft-bedrock", "minecraft-forge", "necesse-dedicated", "sons-of-the-forest", "abiotic-factor", "conan-exiles",
			"vintage-story", "eco-server", "barotrauma", "icarus-dedicated", "scum-dedicated",
			"mindustry", "openttd", "ats-dedicated", "arma-reforger", "starbound", "dayz", "arma3":
			if len(seenNames) != len(a.ConfigSchema) {
				t.Errorf("%s extracted %d/%d ConfigSchema fields on round-trip", a.Metadata.Name, len(seenNames), len(a.ConfigSchema))
			}
		}
		for _, it := range items {
			if it.Different {
				t.Errorf("%s round-trip false diff on %s: arch=%q cur=%q (archSet=%v curSet=%v)", a.Metadata.Name, it.Name, it.ArchiveValue, it.CurrentValue, it.ArchiveSet, it.CurrentSet)
			}
		}
	}
}

func TestExtractDSTArchiveForeignRootAndSecrets(t *testing.T) {
	dstApp := findBuiltInApp(t, "dont-starve-together")
	inst := newDSTTestInstance(t, dstApp)
	archFiles := map[string]string{
		"饥荒联机版 集群 0909-2008/cluster.ini": "[GAMEPLAY]\ngame_mode = survival\nmax_players = 8\npvp = true\npause_when_empty = true\n" +
			"[NETWORK]\ncluster_name = Lite 房间\ncluster_description = 由 Lite 导出\ncluster_password = secret-pass\nlan_only_cluster = false\noffline_cluster = false\n" +
			"[MISC]\nconsole_enabled = true\n",
		"饥荒联机版 集群 0909-2008/cluster_token.txt":           "pds-g^secret-token-archive\n",
		"饥荒联机版 集群 0909-2008/Master/worldgenoverride.lua": "KLEI 1\nreturn {\n  override_enabled = true,\n  overrides = {\n    spiders = \"often\",\n  },\n}\n",
	}
	extracted := ExtractArchiveConfigFields(dstApp, inst.Metadata.UID, archFiles, "DoNotStarveTogether/Cluster_1")
	assertNoPlaintextSecrets(t, extracted, "secret-pass", "pds-g^secret-token-archive")
	items := BuildBackupConfigPreview(dstApp, inst, extracted, "饥荒联机版 集群 0909-2008", "DoNotStarveTogether/Cluster_1")
	byName := indexPreviewItems(items)
	if got := byName["identity.serverName"]; got.ArchiveValue != "Lite 房间" || !got.Different || !got.OverriddenByPanel {
		t.Fatalf("unexpected serverName item: %+v", got)
	}
	if got := byName["identity.visibility"]; got.ArchiveValue != "公开" || got.Different {
		t.Fatalf("unexpected visibility item: %+v", got)
	}
	if got := byName["gameplay.pvp"]; got.ArchiveValue != "true" || got.CurrentValue != "false" || !got.Different {
		t.Fatalf("unexpected boolean pvp item: %+v", got)
	}
	if got := byName["identity.password"]; !got.Secret || !got.ArchiveSet || got.CurrentSet || got.ArchiveValue != "" || got.CurrentValue != "" || !got.Different {
		t.Fatalf("unexpected password secret item: %+v", got)
	}
	if got := byName["identity.clusterToken"]; !got.Secret || !got.ArchiveSet || !got.CurrentSet || got.ArchiveValue != "" || got.CurrentValue != "" || !got.Different {
		t.Fatalf("unexpected token secret item (different token values should differ): %+v", got)
	}
	if got := byName["world.overrides.spiders"]; got.ArchiveValue != "较多" || got.Group == "" || !got.Different {
		t.Fatalf("expected Master worldgenoverride spiders across non-primary group, got %+v", got)
	}
}

func TestExtractDSTVisibilityVariantsAndPalworldTuple(t *testing.T) {
	dstApp := findBuiltInApp(t, "dont-starve-together")
	inst := newDSTTestInstance(t, dstApp)
	archFiles := map[string]string{
		"AltCluster/cluster.ini": "[NETWORK]\nlan_only_cluster = true\n",
	}
	extracted := ExtractArchiveConfigFields(dstApp, inst.Metadata.UID, archFiles, "DoNotStarveTogether/Cluster_1")
	items := BuildBackupConfigPreview(dstApp, inst, extracted, "AltCluster", "DoNotStarveTogether/Cluster_1")
	if got := indexPreviewItems(items)["identity.visibility"]; got.ArchiveValue != "局域网" || !got.Different {
		t.Fatalf("expected LAN visibility, got %+v", got)
	}

	palApp := findBuiltInApp(t, "palworld-dedicated")
	palFiles := map[string]string{
		"Pal/Saved/Config/LinuxServer/PalWorldSettings.ini": `[/Script/Pal.PalGameWorldSettings]` + "\n" +
			"OptionSettings=(\n" +
			`  Difficulty=Hard,` + "\n" +
			`  ServerPlayerMaxNum=16,` + "\n" +
			`  ServerName="Pal,With,Comma",` + "\n" +
			`  ServerDescription="Fun",` + "\n" +
			`  AdminPassword="adm",` + "\n" +
			`  ServerPassword="pw",` + "\n" +
			`  DedicatedServerName="MyPal"` + "\n" +
			")\n",
	}
	palEx := ExtractArchiveConfigFields(palApp, "pal-uid", palFiles, ".")
	assertNoPlaintextSecrets(t, palEx, "adm", "pw")
	palItems := BuildBackupConfigPreview(palApp, nil, palEx, ".", ".")
	palByName := indexPreviewItems(palItems)
	if got := palByName["serverName"]; got.ArchiveValue != "Pal,With,Comma" {
		t.Fatalf("expected comma-preserving Palworld ServerName, got %+v", got)
	}
	if got := palByName["adminPassword"]; !got.Secret || !got.ArchiveSet || got.ArchiveValue != "" {
		t.Fatalf("expected redacted Palworld adminPassword secret, got %+v", got)
	}
}

func TestExtractGenericXMLAndScopedLuaDisambiguation(t *testing.T) {
	sevenApp := findBuiltInApp(t, "seven-days-to-die")
	xmlFiles := map[string]string{
		"My7DTD/serverconfig.xml": `<ServerSettings>
  <property name="ServerName" value="My 7DTD Server" />
  <property name="ServerPassword" value="topsecret" />
  <property name="ServerVisibility" value="1" />
  <property name="EACEnabled" value="false" />
  <property name="SandboxCode" value="AAAKABKARDBNB"/>
</ServerSettings>`,
	}
	xmlEx := ExtractArchiveConfigFields(sevenApp, "uid-7d", xmlFiles, ".")
	assertNoPlaintextSecrets(t, xmlEx, "topsecret")
	xmlItems := indexPreviewItems(BuildBackupConfigPreview(sevenApp, nil, xmlEx, "My7DTD", "."))
	if got := xmlItems["serverName"]; got.ArchiveValue != "My 7DTD Server" {
		t.Fatalf("expected XML ServerName via generic template clause, got %+v", got)
	}
	if got := xmlItems["serverPassword"]; !got.Secret || !got.ArchiveSet || got.ArchiveValue != "" {
		t.Fatalf("expected redacted XML ServerPassword, got %+v", got)
	}
	if got := xmlItems["serverVisibility"]; got.ArchiveValue != "仅好友可见" {
		t.Fatalf("expected XML ServerVisibility select label, got %+v", got)
	}
	if got := xmlItems["eacEnabled"]; got.ArchiveValue != "false" {
		t.Fatalf("expected XML boolean false, got %+v", got)
	}
	if got := xmlItems["sandboxPreset"]; got.ArchiveValue != "拾荒者（轻松休闲）" {
		t.Fatalf("expected conditional SandboxCode preset match, got %+v", got)
	}

	pzApp := findBuiltInApp(t, "project-zomboid")
	pzFiles := map[string]string{
		"Zomboid/Server/servertest_SandboxVars.lua": `SandboxVars = {
  ZombieLore = {
    Strength = 3,
  },
  MultiplierConfig = {
    Strength = 2.5,
  },
}`,
	}
	pzEx := ExtractArchiveConfigFields(pzApp, "uid-pz", pzFiles, ".")
	pzItems := indexPreviewItems(BuildBackupConfigPreview(pzApp, nil, pzEx, ".", "."))
	if got := pzItems["sandbox.ZombieLore.Strength"]; got.ArchiveValue != "弱鸡" || got.CurrentValue != "普通" || !got.Different {
		t.Fatalf("expected scoped ZombieLore.Strength=3 (弱鸡), got %+v", got)
	}
	if got := pzItems["sandbox.MultiplierConfig.Strength"]; got.ArchiveValue != "2.5" {
		t.Fatalf("expected scoped MultiplierConfig.Strength=2.5, got %+v", got)
	}
}

func newDSTTestInstance(t *testing.T, dstApp *corev1.App) *corev1.Instance {
	t.Helper()
	inst := &corev1.Instance{
		Metadata: metav1.ObjectMeta{
			UID:  "uid-dst-test",
			Name: "dst-test",
			Annotations: map[string]string{
				AnnotationAppConfig: `{"identity.serverName":"Cloud 房间","identity.visibility":"public","identity.clusterToken":"pds-g^cloud-token","gameplay.gameMode":"endless","gameplay.maxPlayers":"6"}`,
			},
		},
		Spec: corev1.InstanceSpec{Resources: corev1.ResourceRequirements{Requests: dstApp.Resources, Limits: dstApp.Resources}},
	}
	if err := RenderInstanceSpec(dstApp, inst); err != nil {
		t.Fatalf("RenderInstanceSpec DST: %v", err)
	}
	return inst
}

func assertNoPlaintextSecrets(t *testing.T, fields []corev1.InstanceBackupExtractedField, secrets ...string) {
	t.Helper()
	for _, ex := range fields {
		for _, s := range secrets {
			if ex.Value == s {
				t.Fatalf("plaintext secret %q leaked into ExtractedFields[%s].Value", s, ex.Name)
			}
		}
	}
}

func indexPreviewItems(items []corev1.InstanceBackupConfigItem) map[string]corev1.InstanceBackupConfigItem {
	m := make(map[string]corev1.InstanceBackupConfigItem, len(items))
	for _, it := range items {
		m[it.Name] = it
	}
	return m
}

func TestSnapshotConfigAndAddonsPreview(t *testing.T) {
	dstApp := findBuiltInApp(t, "dont-starve-together")
	inst := newDSTTestInstance(t, dstApp)
	inst.Spec.Addons = []corev1.InstanceAddon{
		{Repository: "dst-workshop", Package: "378160973", Version: "1700000001", Title: "Global Positions", Config: map[string]string{"ENABLEPINGS": "true"}},
		{Repository: "dst-workshop", Package: "362175979", Version: "1700000002", Title: "Wormhole Marks", Disabled: true},
	}
	snapFields := SnapshotInstanceConfigFields(dstApp, inst)
	assertNoPlaintextSecrets(t, snapFields, "pds-g^cloud-token")
	snapAddons := SnapshotInstanceAddons(inst.Spec.Addons)
	if len(snapAddons) != 2 || snapAddons[0].ConfigCount != 1 || !snapAddons[1].Disabled {
		t.Fatalf("unexpected snapshot addons: %+v", snapAddons)
	}

	// Mutate live instance after snapshot: change serverName, enable password, remove/toggle mods.
	inst.Metadata.Annotations[AnnotationAppConfig] = `{"identity.serverName":"新房间","identity.visibility":"public","identity.password":"new-pass","identity.clusterToken":"pds-g^cloud-token","gameplay.gameMode":"endless","gameplay.maxPlayers":"6"}`
	inst.Spec.Addons = []corev1.InstanceAddon{
		{Repository: "dst-workshop", Package: "378160973", Version: "1700000999", Title: "Global Positions"},
	}
	cfgPreview := indexPreviewItems(BuildSnapshotConfigPreview(dstApp, inst, snapFields))
	if got := cfgPreview["identity.serverName"]; got.ArchiveValue != "Cloud 房间" || got.CurrentValue != "新房间" || !got.Different {
		t.Fatalf("unexpected snapshot serverName preview: %+v", got)
	}
	if got := cfgPreview["identity.password"]; !got.Secret || got.ArchiveSet || !got.CurrentSet || !got.Different {
		t.Fatalf("expected password unset at backup vs set now: %+v", got)
	}
	if got := cfgPreview["identity.clusterToken"]; !got.Secret || !got.ArchiveSet || !got.CurrentSet || got.Different {
		t.Fatalf("expected matching clusterToken digest without diff: %+v", got)
	}
	addonPreview := BuildBackupAddonPreview(dstApp, inst, snapAddons, nil, ".")
	if len(addonPreview) != 2 || !addonPreview[0].InstalledNow || !addonPreview[0].Different || addonPreview[1].InstalledNow || !addonPreview[1].Different {
		t.Fatalf("unexpected snapshot addon preview: %+v", addonPreview)
	}
}

func TestExtractArchiveAddonsDST(t *testing.T) {
	dstApp := findBuiltInApp(t, "dont-starve-together")
	dstText := map[string]string{
		"LiteCluster/Master/modoverrides.lua": `return {
  ["workshop-378160973"] = {
    configuration_options = { SHOWME = true, LANG = "zh" },
    enabled = true,
  },
  ["workshop-362175979"] = {
    configuration_options = {},
    enabled = false,
  },
}`,
		"LiteCluster/Caves/modoverrides.lua": `return {
  ["workshop-378160973"] = {
    configuration_options = { SHOWME = true },
    enabled = true,
  },
}`,
		"LiteCluster/dedicated_server_mods_setup.lua": "ServerModSetup(\"378160973\")\nServerModSetup(\"1207269058\")\n",
		"mods/workshop-362175979/modinfo.lua":         "name = \"Wormhole Marks\"\nversion = \"2.1\"\n",
	}
	dstAddons := ExtractArchiveAddons(dstApp, []string{"mods/workshop-362175979/modmain.lua"}, dstText)
	dstPreview := BuildBackupAddonPreview(dstApp, nil, nil, dstAddons, "LiteCluster")
	if len(dstPreview) != 3 || dstPreview[1].Title != "Wormhole Marks" || !dstPreview[1].BackupDisabled {
		t.Fatalf("expected 3 deduplicated DST mods with preserved disabled state & title, got %+v", dstPreview)
	}
	if len(dstAddons) != 3 {
		t.Fatalf("expected 3 deduplicated DST records, got %d: %+v", len(dstAddons), dstAddons)
	}
	if !reflect.DeepEqual(dstAddons[0].Scopes, []string{"Master", "Caves"}) || dstAddons[0].ConfigCount != 2 || dstAddons[0].Disabled {
		t.Fatalf("unexpected merged first DST mod: %+v", dstAddons[0])
	}
	if !dstAddons[1].Disabled || dstAddons[2].Package != "1207269058" {
		t.Fatalf("unexpected DST mod states: %+v", dstAddons)
	}
}

func TestExtractArchiveAddonsGenericModes(t *testing.T) {
	tmodApp := findBuiltInApp(t, "terraria-tmodloader")
	tmodAddons := ExtractArchiveAddons(tmodApp, []string{"Mods/CalamityMod.tmod", "Mods/MagicStorage.tmod"}, map[string]string{
		"Mods/enabled.json": `["CalamityMod"]`,
	})
	if len(tmodAddons) != 2 || tmodAddons[0].Disabled || !tmodAddons[1].Disabled {
		t.Fatalf("unexpected tModLoader extracted addons: %+v", tmodAddons)
	}

	mcApp := findBuiltInApp(t, "minecraft-paper")
	mcAddons := ExtractArchiveAddons(mcApp, []string{"MyMC/plugins/EssentialsX-2.20.1.jar", "MyMC/plugins/LuckPerms.jar"}, nil)
	if len(mcAddons) != 2 || mcAddons[0].Package != "EssentialsX" || mcAddons[0].Version != "2.20.1" || mcAddons[1].Package != "LuckPerms" {
		t.Fatalf("unexpected Paper extracted plugins: %+v", mcAddons)
	}

	fabApp := findBuiltInApp(t, "minecraft-fabric")
	fabAddons := ExtractArchiveAddons(fabApp, []string{"mods/fabric-api-0.119.0.jar"}, nil)
	if len(fabAddons) != 1 || fabAddons[0].Package != "fabric-api" || fabAddons[0].Version != "0.119.0" ||
		fabAddons[0].Repository != "mc-fabric-mods" || fabAddons[0].InstallMode != corev1.AddonInstallModeFlatDir ||
		fabAddons[0].TargetDir != "mods" {
		t.Fatalf("unexpected Fabric extracted mods: %+v", fabAddons)
	}

	neoApp := findBuiltInApp(t, "minecraft-neoforge")
	neoAddons := ExtractArchiveAddons(neoApp, []string{"mods/ferritecore-7.1.3.jar"}, nil)
	if len(neoAddons) != 1 || neoAddons[0].Package != "ferritecore" || neoAddons[0].Version != "7.1.3" ||
		neoAddons[0].Repository != "mc-neoforge-mods" || neoAddons[0].InstallMode != corev1.AddonInstallModeFlatDir ||
		neoAddons[0].TargetDir != "mods" {
		t.Fatalf("unexpected NeoForge extracted mods: %+v", neoAddons)
	}

	vhApp := findBuiltInApp(t, "valheim-dedicated")
	vhAddons := ExtractArchiveAddons(vhApp, []string{"BepInEx/plugins/ValheimModding-Jotunn/Jotunn.dll"}, nil)
	if len(vhAddons) != 1 || vhAddons[0].Package != "ValheimModding-Jotunn" ||
		vhAddons[0].Repository != "valheim-thunderstore" || vhAddons[0].InstallMode != corev1.AddonInstallModeBepInEx ||
		vhAddons[0].TargetDir != "BepInEx" {
		t.Fatalf("unexpected Valheim BepInEx extracted mods: %+v", vhAddons)
	}

	l4d2App := findBuiltInApp(t, "left-4-dead-2")
	l4d2Addons := ExtractArchiveAddons(l4d2App, []string{"left4dead2/addons/121339498-1358581160.vpk"}, nil)
	if len(l4d2Addons) != 1 || l4d2Addons[0].Package != "121339498" || l4d2Addons[0].Version != "1358581160" ||
		l4d2Addons[0].Repository != "l4d2-workshop" || l4d2Addons[0].InstallMode != corev1.AddonInstallModeFlatDir ||
		l4d2Addons[0].TargetDir != "left4dead2/addons" {
		t.Fatalf("unexpected L4D2 extracted workshop addons: %+v", l4d2Addons)
	}

	pzApp := findBuiltInApp(t, "project-zomboid")
	pzAddons := ExtractArchiveAddons(pzApp, []string{"steamapps/workshop/content/108600/2169435993/mods/ModOptions/mod.info"}, map[string]string{
		"Zomboid/Server/servertest.ini": "WorkshopItems=2169435993;2392709985\n",
	})
	if len(pzAddons) != 2 || pzAddons[0].Package != "2169435993" || pzAddons[1].Package != "2392709985" {
		t.Fatalf("unexpected PZ extracted workshop addons: %+v", pzAddons)
	}
}

func TestExtractArchiveAddonsOxideSMLAndCS2Modes(t *testing.T) {
	rustApp := findBuiltInApp(t, "rust-dedicated")
	rustAddons := ExtractArchiveAddons(rustApp, []string{"RustDedicated_Data/Managed/Oxide.Core.dll", "oxide/plugins/GatherManager.cs"}, nil)
	if len(rustAddons) != 1 || rustAddons[0].Package != "GatherManager" ||
		rustAddons[0].Repository != "rust-umod" || rustAddons[0].InstallMode != corev1.AddonInstallModeOxide ||
		rustAddons[0].TargetDir != "oxide" {
		t.Fatalf("unexpected Rust Oxide extracted plugins: %+v", rustAddons)
	}
	sfApp := findBuiltInApp(t, "satisfactory-dedicated")
	sfAddons := ExtractArchiveAddons(sfApp, []string{"FactoryGame/Mods/SML/SML.uplugin", "FactoryGame/Mods/RefinedPower/RefinedPower.uplugin"}, nil)
	if len(sfAddons) != 2 || sfAddons[0].Repository != "satisfactory-ficsit" || sfAddons[0].InstallMode != corev1.AddonInstallModeSML || sfAddons[1].Package != "RefinedPower" {
		t.Fatalf("unexpected Satisfactory SML extracted mods: %+v", sfAddons)
	}
	cs2App := findBuiltInApp(t, "counter-strike-2")
	cs2Addons := ExtractArchiveAddons(cs2App, []string{"game/csgo/addons/metamod/bin/metamod.2.csgo.so", "game/csgo/addons/counterstrikesharp/plugins/MatchZy/MatchZy.dll"}, nil)
	if len(cs2Addons) != 2 || cs2Addons[0].Package != "metamod" || cs2Addons[1].Package != "MatchZy" || cs2Addons[1].InstallMode != corev1.AddonInstallModeCS2Plugin {
		t.Fatalf("unexpected CS2 extracted plugins: %+v", cs2Addons)
	}
	sdApp := findBuiltInApp(t, "seven-days-to-die")
	sdAddons := ExtractArchiveAddons(sdApp, []string{"Mods/0_TFP_Harmony/harmony.dll", "Mods/OcbStopFuelWaste/ModInfo.xml"}, nil)
	if len(sdAddons) != 1 || sdAddons[0].Package != "OcbStopFuelWaste" || sdAddons[0].InstallMode != corev1.AddonInstallModeSevenDaysMod {
		t.Fatalf("unexpected 7DTD extracted mods: %+v", sdAddons)
	}
	pwApp := findBuiltInApp(t, "palworld-dedicated")
	pwAddons := ExtractArchiveAddons(pwApp, []string{"Pal/Content/Paks/~mods/ElementalRebalance_P.pak", "Pal/Binaries/Linux/Mods/BasesPlus/scripts/main.lua"}, nil)
	if len(pwAddons) != 2 || pwAddons[0].InstallMode != corev1.AddonInstallModePalworldMod {
		t.Fatalf("unexpected Palworld extracted mods: %+v", pwAddons)
	}
	ckApp := findBuiltInApp(t, "core-keeper")
	ckAddons := ExtractArchiveAddons(ckApp, []string{"CoreKeeperServer_Data/StreamingAssets/Mods/CoolMod/ModManifest.json", "BepInEx/plugins/PlacementPlus/PlacementPlus.dll"}, nil)
	if len(ckAddons) != 2 || ckAddons[0].Repository != "core-keeper-modio" || ckAddons[1].Repository != "core-keeper-thunderstore" {
		t.Fatalf("unexpected Core Keeper extracted mods: %+v", ckAddons)
	}
}

func TestExtractArchiveAddonsFallbackAndNonDSTMerge(t *testing.T) {
	nilApp := &corev1.App{}
	tmod := ExtractArchiveAddons(nilApp, []string{"Mods/CalamityMod.tmod"}, nil)
	if len(tmod) != 1 || tmod[0].InstallMode != corev1.AddonInstallModeTModLatest || tmod[0].Package != "CalamityMod" {
		t.Fatalf("unexpected fallback tmod extraction: %+v", tmod)
	}
	flat := ExtractArchiveAddons(nilApp, []string{"plugins/EssentialsX-2.20.1.jar"}, nil)
	if len(flat) != 1 || flat[0].InstallMode != corev1.AddonInstallModeFlatDir || flat[0].Package != "EssentialsX" {
		t.Fatalf("unexpected fallback flatdir extraction: %+v", flat)
	}
	dst := ExtractArchiveAddons(nilApp, nil, map[string]string{
		"Cluster_1/Master/modoverrides.lua": `return { ["workshop-378160973"] = { enabled = true } }`,
	})
	if len(dst) != 1 || dst[0].InstallMode != corev1.AddonInstallModeDSTLocalMods || dst[0].Package != "378160973" {
		t.Fatalf("unexpected fallback dst extraction: %+v", dst)
	}
	pz := ExtractArchiveAddons(nilApp, nil, map[string]string{
		"Zomboid/Server/servertest.ini": "WorkshopItems=2169435993\n",
	})
	if len(pz) != 1 || pz[0].InstallMode != corev1.AddonInstallModeWorkshopTree || pz[0].Package != "2169435993" {
		t.Fatalf("unexpected fallback workshop extraction: %+v", pz)
	}
	bep := ExtractArchiveAddons(nilApp, []string{"BepInEx/core/BepInEx.Preloader.dll", "BepInEx/plugins/Advize-PlantEverything/Advize_PlantEverything.dll"}, nil)
	if len(bep) != 1 || bep[0].InstallMode != corev1.AddonInstallModeBepInEx || bep[0].Package != "Advize-PlantEverything" {
		t.Fatalf("unexpected fallback bepinex extraction: %+v", bep)
	}

	mcApp := findBuiltInApp(t, "minecraft-paper")
	merged := ExtractArchiveAddons(mcApp, []string{"plugins/EssentialsX-2.20.0.jar", "plugins/EssentialsX-2.20.1.jar"}, nil)
	if len(merged) != 1 || merged[0].Package != "EssentialsX" || len(merged[0].Scopes) != 0 {
		t.Fatalf("expected non-DST merge without Master/Caves scopes, got %+v", merged)
	}
}

func TestExtractNewBuiltInGamesConfigAndSecrets(t *testing.T) {
	check := func(appName, uid string, files map[string]string, secrets []string, want map[string]string) {
		t.Helper()
		appObj := findBuiltInApp(t, appName)
		ex := ExtractArchiveConfigFields(appObj, uid, files, ".")
		assertNoPlaintextSecrets(t, ex, secrets...)
		items := indexPreviewItems(BuildBackupConfigPreview(appObj, nil, ex, ".", "."))
		for k, wv := range want {
			if items[k].ArchiveValue != wv {
				t.Fatalf("%s[%s] got %q, want %q (item=%+v)", appName, k, items[k].ArchiveValue, wv, items[k])
			}
		}
	}
	check("valheim-dedicated", "u-vh", map[string]string{"saves/valheim-server.conf": "serverName=V\nserverPassword=secret-vh\npreset=casual\nresources=more\ncrossplay=true\n"},
		[]string{"secret-vh"}, map[string]string{"preset": "休闲探索（柔和战斗·低惩罚）", "resources": "丰饶（1.5倍）", "crossplay": "true"})
	check("core-keeper", "u-ck", map[string]string{"saves/ServerConfig.json": "{\n  \"worldMode\": 3,\n  \"seasonOverride\": 6\n}\n"},
		nil, map[string]string{"worldMode": "休闲模式", "seasonOverride": "樱花祭"})
	check("satisfactory-dedicated", "u-sf", map[string]string{
		"FactoryGame/Saved/Config/LinuxServer/GameUserSettings.ini": "[/Script/FactoryGame.FGGameUserSettings]\nmNetworkQuality=2\n[ServerSettings]\nAutoPause=false\n",
		"FactoryGame/Saved/Config/LinuxServer/Engine.ini":           "[/Script/OnlineSubsystemUtils.IpNetDriver]\nNetServerMaxTickRate=60\n",
	}, nil, map[string]string{"networkQuality": "高带宽", "autoPause": "false", "tickRate": "60"})
	check("left-4-dead-2", "u-l4d2", map[string]string{
		"left4dead2/cfg/server.cfg": "// Managed by GamePanel Cloud (startMap=c8m1_apartment | gamemode=versus)\nrcon_password \"secret-rcon\"\nsv_gametypes \"versus\"\nz_difficulty \"Impossible\"\n",
	}, []string{"secret-rcon"}, map[string]string{"startMap": "毫不留情", "gamemode": "感染对抗", "difficulty": "专家"})
	check("counter-strike-2", "u-cs2", map[string]string{
		"game/csgo/cfg/server.cfg": "// Managed by GamePanel Cloud (preset=wingman | startMap=de_dust2 | maxPlayers=4 | gslt=secret-gslt)\nrcon_password \"secret-cs2\"\nmp_maxrounds 16\n",
	}, []string{"secret-gslt", "secret-cs2"}, map[string]string{"gameModePreset": "搭档模式（二对二）", "startMap": "炙热沙城", "maxPlayers": "4", "mpMaxrounds": "16"})
	check("rust-dedicated", "u-rust", map[string]string{
		"server/rust/cfg/server.cfg": "server.pve true\nserver.worldsize 2000\nrcon.password \"secret-rust\"\n",
	}, []string{"secret-rust"}, map[string]string{"pve": "合作生存模式（关闭玩家伤害）", "worldSize": "2000"})
	check("factorio-dedicated", "u-fac", map[string]string{
		"server-settings.json": "{\n  \"name\": \"F1\",\n  \"allow_commands\": \"true\",\n  \"auto_pause\": false\n}\n",
		"rcon.yaml":            "default:\n  address: \"127.0.0.1:27015\"\n  password: \"secret-fac\"\n  type: \"rcon\"\n",
	}, []string{"secret-fac"}, map[string]string{"allowCommands": "所有玩家可用", "autoPause": "false"})
	check("ark-survival-evolved", "u-ark", map[string]string{
		"ShooterGame/Saved/Config/LinuxServer/GameUserSettings.ini": "[ServerSettings]\nServerAdminPassword=secret-ark\nTamingSpeedMultiplier=5.0\n[GamePanel]\nMapName=Ragnarok\n",
	}, []string{"secret-ark"}, map[string]string{"mapName": "仙境", "tamingSpeed": "5.0"})
	check("garrys-mod", "u-gmod", map[string]string{
		"garrysmod/cfg/server.cfg": "// Managed by GamePanel Cloud (gamemode=terrortown | startMap=gm_construct | maxPlayers=24)\nrcon_password \"secret-gm\"\n",
	}, []string{"secret-gm"}, map[string]string{"gamemode": "叛徒小镇", "startMap": "gm_construct"})
	check("unturned-dedicated", "u-ut", map[string]string{
		"Servers/Default/Server/Commands.dat": "Name UT1\nPassword secret-ut\nMap Russia\nMode Hard\n",
	}, []string{"secret-ut"}, map[string]string{"mapName": "俄罗斯", "gameMode": "困难拟真"})
	check("ets2-dedicated", "u-ets2", map[string]string{
		"ets2_data/server_config.sii": "SiiNunit\n{\nserver_config : _nameless.1 {\n lobby_name: \"E1\"\n password: \"secret-ets2\"\n player_collisions: false\n}\n}\n",
	}, []string{"secret-ets2"}, map[string]string{"playerCollisions": "false"})
	check("soulmask-dedicated", "u-sm", map[string]string{
		"saves/soulmask-server.conf": "serverName=S1\nadminPassword=secret-sm\ngameMode=pvp\n",
	}, []string{"secret-sm"}, map[string]string{"gameMode": "部落对抗模式"})

	csItems := indexPreviewItems(BuildBackupConfigPreview(findBuiltInApp(t, "counter-strike-2"), nil,
		ExtractArchiveConfigFields(findBuiltInApp(t, "counter-strike-2"), "u-cs2", map[string]string{
			"game/csgo/cfg/server.cfg": "// Managed by GamePanel Cloud (gslt=secret-gslt)\nrcon_password \"secret-cs2\"\n",
		}, "."), ".", "."))
	if !csItems["gsltToken"].Secret || !csItems["gsltToken"].ArchiveSet || !csItems["rconPassword"].Secret || !csItems["rconPassword"].ArchiveSet {
		t.Fatalf("expected redacted gsltToken & rconPassword in CS2 preview, got gslt=%+v rcon=%+v", csItems["gsltToken"], csItems["rconPassword"])
	}
}

func TestExtractWave2BuiltInGamesConfigAndSecrets(t *testing.T) {
	check := func(appName, uid string, files map[string]string, secrets []string, want map[string]string) {
		t.Helper()
		appObj := findBuiltInApp(t, appName)
		ex := ExtractArchiveConfigFields(appObj, uid, files, ".")
		assertNoPlaintextSecrets(t, ex, secrets...)
		items := indexPreviewItems(BuildBackupConfigPreview(appObj, nil, ex, ".", "."))
		for k, wv := range want {
			if items[k].ArchiveValue != wv {
				t.Fatalf("%s[%s] got %q, want %q (item=%+v)", appName, k, items[k].ArchiveValue, wv, items[k])
			}
		}
	}
	check("enshrouded-dedicated", "u-ens", map[string]string{
		"enshrouded_server.json": "{\n  \"name\": \"E1\",\n  \"slotCount\": 8,\n  \"voiceChatMode\": \"Global\",\n  \"enableVoiceChat\": true,\n  \"gameSettingsPreset\": \"Hard\",\n  \"userGroups\": [\n    {\n      \"name\": \"Default\",\n      \"password\": \"secret-ens\"\n    }\n  ]\n}\n",
	}, []string{"secret-ens"}, map[string]string{"maxPlayers": "8", "voiceChatMode": "全服全局语音", "enableVoiceChat": "true", "gameSettingsPreset": "硬核战斗挑战"})
	check("vrising-dedicated", "u-vr", map[string]string{
		"save-data/Settings/ServerHostSettings.json": "{\n  \"Name\": \"V1\",\n  \"MaxConnectedUsers\": 30,\n  \"Password\": \"secret-vr\",\n  \"ListOnSteam\": false,\n  \"GameSettingsPreset\": \"HardPvP\"\n}\n",
	}, []string{"secret-vr"}, map[string]string{"maxPlayers": "30", "listOnSteam": "false", "gameSettingsPreset": "残酷对抗挑战"})
}

func TestExtractNewGamesBackupAddons(t *testing.T) {
	ut := ExtractArchiveAddons(findBuiltInApp(t, "unturned-dedicated"),
		[]string{"Servers/Default/Workshop/Steam/content/304930/1753134636/Vehicles/Car.dat"},
		map[string]string{"Servers/Default/WorkshopDownloadConfig.json": `{"File_IDs":[1753134636,2000000001]}`})
	if len(ut) != 2 || ut[0].InstallMode != corev1.AddonInstallModeUnturnedWorkshop || ut[0].Package != "1753134636" {
		t.Fatalf("unexpected unturned backup addons: %+v", ut)
	}
	gm := ExtractArchiveAddons(findBuiltInApp(t, "garrys-mod"),
		[]string{"garrysmod/addons/gp_ws_104606562/lua/init.lua"},
		map[string]string{"garrysmod/lua/autorun/server/gp_workshop_resources.lua": "resource.AddWorkshop(\"104606562\")\nresource.AddWorkshop(\"111412589\")\n"})
	if len(gm) != 2 || gm[0].InstallMode != corev1.AddonInstallModeGModWorkshop || gm[0].Package != "104606562" {
		t.Fatalf("unexpected gmod backup addons: %+v", gm)
	}
	ark := ExtractArchiveAddons(findBuiltInApp(t, "ark-survival-evolved"), nil, map[string]string{
		"ShooterGame/Saved/Config/LinuxServer/GameUserSettings.ini": "[ServerSettings]\nActiveMods=731604991,1609138312\n",
	})
	if len(ark) != 2 || ark[0].InstallMode != corev1.AddonInstallModeARKWorkshop || ark[1].Package != "1609138312" {
		t.Fatalf("unexpected ark backup addons: %+v", ark)
	}
	sm := ExtractArchiveAddons(findBuiltInApp(t, "soulmask-dedicated"), nil, map[string]string{
		"saves/gp_workshop_mods.txt": "3331511657,3325592770\n",
	})
	if len(sm) != 2 || sm[0].InstallMode != corev1.AddonInstallModeSoulmaskWorkshop || sm[1].Package != "3325592770" {
		t.Fatalf("unexpected soulmask backup addons: %+v", sm)
	}
	vr := ExtractArchiveAddons(findBuiltInApp(t, "vrising-dedicated"), []string{
		"BepInEx/core/BepInEx.Preloader.Core.dll",
		"BepInEx/plugins/Bloodcraft/Bloodcraft.dll",
	}, nil)
	if len(vr) != 1 || vr[0].InstallMode != corev1.AddonInstallModeBepInEx || vr[0].Package != "Bloodcraft" {
		t.Fatalf("unexpected vrising backup addons: %+v", vr)
	}
	ce := ExtractArchiveAddons(findBuiltInApp(t, "conan-exiles"),
		[]string{"ConanSandbox/Mods/1369743238/ModBeta.pak"},
		map[string]string{"ConanSandbox/Mods/modlist.txt": "880454836/ModAlpha.pak\n1369743238/ModBeta.pak\n"})
	if len(ce) != 2 || ce[0].InstallMode != corev1.AddonInstallModeConanWorkshop || ce[0].Package != "880454836" || ce[1].Package != "1369743238" {
		t.Fatalf("unexpected conan-exiles backup addons: %+v", ce)
	}
	nc := ExtractArchiveAddons(findBuiltInApp(t, "necesse-dedicated"), []string{
		"mods/2893104512-ExampleMod.jar",
		"mods/2900001234-LibHelper.jar",
	}, nil)
	if len(nc) != 2 || nc[0].InstallMode != corev1.AddonInstallModeNecesseWorkshop || nc[0].Package != "2893104512" || nc[1].Package != "2900001234" {
		t.Fatalf("unexpected necesse backup addons: %+v", nc)
	}
	sotf := ExtractArchiveAddons(findBuiltInApp(t, "sons-of-the-forest"), []string{
		"BepInEx/core/BepInEx.Unity.IL2CPP.dll",
		"BepInEx/plugins/CallMeSlinky-DebugConsole/DebugConsole.dll",
	}, nil)
	if len(sotf) != 1 || sotf[0].InstallMode != corev1.AddonInstallModeBepInEx || sotf[0].Package != "CallMeSlinky-DebugConsole" {
		t.Fatalf("unexpected sons-of-the-forest backup addons: %+v", sotf)
	}
	fm := ExtractArchiveAddons(findBuiltInApp(t, "factorio-dedicated"),
		[]string{"mods/bobinserters_3.0.0.zip", "mods/flib_0.15.0.zip"},
		map[string]string{"mods/mod-list.json": `{"mods":[{"name":"base","enabled":true},{"name":"bobinserters","enabled":true}]}`})
	if len(fm) != 2 || fm[0].InstallMode != corev1.AddonInstallModeFactorioMod || fm[0].Package != "bobinserters" || fm[1].Package != "flib" {
		t.Fatalf("unexpected factorio-dedicated backup addons: %+v", fm)
	}
}

func TestExtractWave3BuiltInGamesConfigAndSecrets(t *testing.T) {
	check := func(appName, uid string, files map[string]string, secrets []string, want map[string]string) {
		t.Helper()
		appObj := findBuiltInApp(t, appName)
		ex := ExtractArchiveConfigFields(appObj, uid, files, ".")
		assertNoPlaintextSecrets(t, ex, secrets...)
		items := indexPreviewItems(BuildBackupConfigPreview(appObj, nil, ex, ".", "."))
		for k, wv := range want {
			if items[k].ArchiveValue != wv {
				t.Fatalf("%s[%s] got %q, want %q (item=%+v)", appName, k, items[k].ArchiveValue, wv, items[k])
			}
		}
	}
	check("minecraft-bedrock", "u-bds", map[string]string{
		"server.properties": "server-name=BDS1\ngamemode=creative\ndifficulty=hard\nonline-mode=true\nmax-players=12\n",
	}, nil, map[string]string{"gamemode": "创造模式", "difficulty": "困难", "onlineMode": "true", "maxPlayers": "12"})
	check("necesse-dedicated", "u-nc", map[string]string{
		"saves/necesse-server.conf": "worldName=Isle1\nmaxPlayers=16\npassword=secret-nc\npauseWhenEmpty=false\n",
	}, []string{"secret-nc"}, map[string]string{"worldName": "Isle1", "maxPlayers": "16", "pauseWhenEmpty": "false"})
	check("sons-of-the-forest", "u-sotf", map[string]string{
		"userdata/dedicatedserver.cfg": "{\n  \"ServerName\": \"S1\",\n  \"MaxPlayers\": 6,\n  \"Password\": \"secret-sotf\",\n  \"GameMode\": \"HardSurvival\"\n}\n",
	}, []string{"secret-sotf"}, map[string]string{"maxPlayers": "6", "gameMode": "硬核生存"})
	check("abiotic-factor", "u-af", map[string]string{
		"saves/abiotic-server.conf": "serverName=Lab1\nworldSaveName=Cascade2\nmaxPlayers=8\npassword=secret-af\n",
		"saves/SandboxSettings.ini": "[SandboxSettings]\nGameDifficulty=2\nLootRespawnEnabled=True\n",
	}, []string{"secret-af"}, map[string]string{"worldSaveName": "Cascade2", "gameDifficulty": "残酷末日", "lootRespawnEnabled": "开启（定期补给刷新）"})
	check("conan-exiles", "u-ce", map[string]string{
		"ConanSandbox/Saved/Config/WindowsServer/Engine.ini":         "[OnlineSubsystem]\nServerName=C1\nServerPassword=secret-ce\n",
		"ConanSandbox/Saved/Config/WindowsServer/ServerSettings.ini": "[ServerSettings]\nAdminPassword=secret-adm\nPVPEnabled=True\nPlayerXPRateMultiplier=3.0\n",
		"ConanSandbox/Saved/Config/WindowsServer/Game.ini":           "[/Script/Engine.GameSession]\nMaxPlayers=30\n",
	}, []string{"secret-ce", "secret-adm"}, map[string]string{"pvpEnabled": "自由对抗模式（开启城邦掠夺）", "xpMultiplier": "3.0", "maxPlayers": "30"})
}

func TestExtractWave4BuiltInGamesConfigAndSecrets(t *testing.T) {
	check := func(appName, uid string, files map[string]string, secrets []string, want map[string]string) {
		t.Helper()
		appObj := findBuiltInApp(t, appName)
		ex := ExtractArchiveConfigFields(appObj, uid, files, ".")
		assertNoPlaintextSecrets(t, ex, secrets...)
		items := indexPreviewItems(BuildBackupConfigPreview(appObj, nil, ex, ".", "."))
		for k, wv := range want {
			if items[k].ArchiveValue != wv {
				t.Fatalf("%s[%s] got %q, want %q (item=%+v)", appName, k, items[k].ArchiveValue, wv, items[k])
			}
		}
	}
	check("vintage-story", "u-vs", map[string]string{
		"data/serverconfig.json": "{\n  \"ServerName\": \"VS1\",\n  \"Password\": \"secret-vs\",\n  \"MaxClients\": 24,\n  \"AllowPvP\": false,\n  \"WhitelistMode\": 1\n}\n",
	}, []string{"secret-vs"}, map[string]string{"maxClients": "24", "allowPvP": "false", "whitelistMode": "仅白名单玩家可加入"})
	check("eco-server", "u-eco", map[string]string{
		"Configs/Network.eco": "{\n  \"PublicServer\": true,\n  \"Password\": \"secret-eco\",\n  \"Description\": \"Eco1\",\n  \"MaxConnections\": 30\n}\n",
	}, []string{"secret-eco"}, map[string]string{"publicServer": "true", "maxConnections": "30"})
	check("barotrauma", "u-baro", map[string]string{
		"serversettings.xml": "<serversettings\n  name=\"Sub1\"\n  password=\"secret-baro\"\n  public=\"true\"\n  maxplayers=\"12\"\n  gamemode=\"Sandbox\"\n  playstyle=\"Casual\" />\n",
	}, []string{"secret-baro"}, map[string]string{"publicServer": "true", "maxPlayers": "12", "gameMode": "自由沙盒探索"})
	check("icarus-dedicated", "u-ic", map[string]string{
		"Icarus/Saved/Config/WindowsServer/ServerSettings.ini": "[/Script/Icarus.DedicatedServerSettings]\nSessionName=Ic1\nJoinPassword=secret-ic\nAdminPassword=secret-ica\nMaxPlayers=12\nResumeProspect=False\n",
	}, []string{"secret-ic", "secret-ica"}, map[string]string{"maxPlayers": "12", "resumeProspect": "停留在选择大厅"})
	check("scum-dedicated", "u-scum", map[string]string{
		"SCUM/Saved/Config/WindowsServer/ServerSettings.ini": "[General]\nscum.ServerName=Scum1\nscum.ServerPassword=secret-scum\nscum.MaxPlayers=64\nscum.AllowThirdPerson=0\n",
	}, []string{"secret-scum"}, map[string]string{"maxPlayers": "64", "allowThirdPerson": "仅限第一人称"})
}

func TestExtractWave4BackupAddons(t *testing.T) {
	vsApp := findBuiltInApp(t, "vintage-story")
	vsAddons := ExtractArchiveAddons(vsApp, []string{"data/Mods/CarryOn-1.22.0_v2.0.0.zip"}, nil)
	if len(vsAddons) != 1 || vsAddons[0].Package != "carryon" || vsAddons[0].InstallMode != corev1.AddonInstallModeVintageStoryMod {
		t.Fatalf("unexpected vintage-story extracted addons: %+v", vsAddons)
	}

	baroApp := findBuiltInApp(t, "barotrauma")
	baroAddons := ExtractArchiveAddons(baroApp, nil, map[string]string{
		"config_player.xml": `<config><contentpackages><regularpackages><package path="LocalMods/2852315967/filelist.xml" /></regularpackages></contentpackages></config>`,
	})
	if len(baroAddons) != 1 || baroAddons[0].Package != "2852315967" || baroAddons[0].InstallMode != corev1.AddonInstallModeBarotraumaWorkshop {
		t.Fatalf("unexpected barotrauma extracted addons: %+v", baroAddons)
	}

	ecoApp := findBuiltInApp(t, "eco-server")
	ecoAddons := ExtractArchiveAddons(ecoApp, []string{"Mods/UserCode/big-shovel/Extra.cs", "Mods/__core__/Core.cs"}, nil)
	if len(ecoAddons) != 1 || ecoAddons[0].Package != "big-shovel" || ecoAddons[0].InstallMode != corev1.AddonInstallModeEcoMod {
		t.Fatalf("unexpected eco extracted addons: %+v", ecoAddons)
	}
}

func TestExtractWave5BuiltInGamesConfigAndSecrets(t *testing.T) {
	check := func(appName, uid string, files map[string]string, secrets []string, want map[string]string) {
		t.Helper()
		appObj := findBuiltInApp(t, appName)
		ex := ExtractArchiveConfigFields(appObj, uid, files, ".")
		assertNoPlaintextSecrets(t, ex, secrets...)
		items := indexPreviewItems(BuildBackupConfigPreview(appObj, nil, ex, ".", "."))
		for k, wv := range want {
			if items[k].ArchiveValue != wv {
				t.Fatalf("%s[%s] got %q, want %q (item=%+v)", appName, k, items[k].ArchiveValue, wv, items[k])
			}
		}
	}
	check("minecraft-forge", "u-fg", map[string]string{
		"server.properties": "motd=ForgeWorld\nmax-players=32\ndifficulty=hard\nonline-mode=true\n",
	}, nil, map[string]string{"maxPlayers": "32", "difficulty": "困难", "onlineMode": "true"})
	check("mindustry", "u-md", map[string]string{
		"config/mindustry-server.conf": "serverName=MD1\ngameMode=sandbox\nstrictMode=false\npauseEmpty=false\n",
	}, nil, map[string]string{"gameMode": "无限资源沙盒", "strictMode": "false", "pauseEmpty": "false"})
	check("openttd", "u-ottd", map[string]string{
		"config/openttd.cfg": "[network]\nserver_name = TTD1\nserver_password = secret-ttd\nmax_clients = 24\nmax_companies = 10\nmin_active_clients = 0\n[game_creation]\nlandscape = arctic\nmap_x = 10\n",
	}, []string{"secret-ttd"}, map[string]string{"maxClients": "24", "maxCompanies": "10", "minActiveClients": "无人在线也持续运转", "landscape": "寒带雪原", "mapSize": "大型地图 · 1024×1024"})
	check("ats-dedicated", "u-ats", map[string]string{
		"ats_data/server_config.sii": "SiiNunit\n{\nserver_config : _nameless.1 {\n lobby_name: \"ATS1\"\n password: \"secret-ats\"\n max_players: 6\n player_collisions: false\n force_speed_limiter: true\n}\n}\n",
	}, []string{"secret-ats"}, map[string]string{"maxPlayers": "6", "playerCollisions": "false", "forceSpeedLimiter": "true"})
	check("arma-reforger", "u-ar", map[string]string{
		"config.json": "{\n  \"game\": {\n    \"name\": \"AR1\",\n    \"password\": \"secret-ar\",\n    \"passwordAdmin\": \"secret-ara\",\n    \"maxPlayers\": 64,\n    \"gameProperties\": {\n      \"disableThirdPerson\": true,\n      \"battlEye\": false\n    }\n  }\n}\n",
	}, []string{"secret-ar", "secret-ara"}, map[string]string{"maxPlayers": "64", "disableThirdPerson": "true", "battlEye": "false"})
}

func TestExtractWave5BBuiltInGamesConfigAndSecrets(t *testing.T) {
	check := func(appName, uid string, files map[string]string, secrets []string, want map[string]string) {
		t.Helper()
		appObj := findBuiltInApp(t, appName)
		ex := ExtractArchiveConfigFields(appObj, uid, files, ".")
		assertNoPlaintextSecrets(t, ex, secrets...)
		items := indexPreviewItems(BuildBackupConfigPreview(appObj, nil, ex, ".", "."))
		for k, wv := range want {
			if items[k].ArchiveValue != wv {
				t.Fatalf("%s[%s] got %q, want %q (item=%+v)", appName, k, items[k].ArchiveValue, wv, items[k])
			}
		}
	}
	check("starbound", "u-sb", map[string]string{
		"storage/starbound_server.config": "{\n  \"serverName\": \"SB1\",\n  \"maxPlayers\": 16,\n  \"allowAnonymousConnections\": false,\n  \"allowAssetsMismatch\": true,\n  \"rconServerPassword\": \"secret-sb\"\n}\n",
	}, []string{"secret-sb"}, map[string]string{"maxPlayers": "16", "allowAnonymousConnections": "false", "allowAssetsMismatch": "true"})
	check("dayz", "u-dz", map[string]string{
		"serverDZ.cfg": "hostname = \"DZ1\";\npassword = \"secret-dz\";\npasswordAdmin = \"secret-dza\";\nmaxPlayers = 60;\nverifySignatures = 0;\ndisable3rdPerson = 1;\nenableWhitelist = 1;\nclass Missions\n{\n    class DayZ\n    {\n        template = \"dayzOffline.enoch\";\n    };\n};\n",
	}, []string{"secret-dz", "secret-dza"}, map[string]string{"maxPlayers": "60", "verifySignatures": "关闭签名校验", "disableThirdPerson": "true", "enableWhitelist": "true", "missionTemplate": "利沃尼亚 · 林海扩展图"})
	check("arma3", "u-a3", map[string]string{
		"server.cfg": "hostname = \"A3\";\npassword = \"secret-a3\";\npasswordAdmin = \"secret-a3a\";\nmaxPlayers = 48;\nmotd[] = { \"Hello Arma\" };\nverifySignatures = 2;\nBattlEye = 0;\ndisableVoN = 1;\npersistent = 0;\n",
	}, []string{"secret-a3", "secret-a3a"}, map[string]string{"maxPlayers": "48", "motd": "Hello Arma", "verifySignatures": "严格校验模组签名", "battlEye": "false", "disableVoN": "true", "persistent": "false"})
}

func TestExtractWave5BBackupAddons(t *testing.T) {
	sb := ExtractArchiveAddons(findBuiltInApp(t, "starbound"), []string{"mods/729480149.pak", "mods/998877665/contents.pak"}, nil)
	if len(sb) != 2 || sb[0].InstallMode != corev1.AddonInstallModeStarboundWorkshop || sb[0].Package != "729480149" || sb[1].Package != "998877665" {
		t.Fatalf("unexpected starbound backup addons: %+v", sb)
	}
	dz := ExtractArchiveAddons(findBuiltInApp(t, "dayz"),
		[]string{"mods/@1559212036/addons/cf.pbo"},
		map[string]string{"saves/gp_bohemia_mods.txt": "mods/@1559212036;mods/@2116151222\n"})
	if len(dz) != 2 || dz[0].InstallMode != corev1.AddonInstallModeBohemiaWorkshop || dz[0].Package != "1559212036" || dz[1].Package != "2116151222" {
		t.Fatalf("unexpected dayz backup addons: %+v", dz)
	}
	a3 := ExtractArchiveAddons(findBuiltInApp(t, "arma3"),
		[]string{"mods/@450814997/addons/cba_main.pbo"},
		map[string]string{"saves/gp_bohemia_mods.txt": "mods/@450814997;mods/@463939057\n"})
	if len(a3) != 2 || a3[0].InstallMode != corev1.AddonInstallModeBohemiaWorkshop || a3[0].Package != "450814997" || a3[1].Package != "463939057" {
		t.Fatalf("unexpected arma3 backup addons: %+v", a3)
	}
}
