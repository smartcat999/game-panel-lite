package app

import (
	"encoding/json"
	"encoding/xml"
	"regexp"
	"strings"
	"testing"

	corev1 "github.com/smartcat999/game-panel-cloud/pkg/apis/core/v1"
	metav1 "github.com/smartcat999/game-panel-cloud/pkg/apis/meta/v1"
)

func expectedBuiltInAppOrder() []string {
	return []string{
		"minecraft-paper",
		"minecraft-fabric",
		"minecraft-neoforge",
		"minecraft-bedrock",
		"minecraft-forge",
		"palworld-dedicated",
		"terraria-vanilla",
		"terraria-tmodloader",
		"project-zomboid",
		"dont-starve-together",
		"seven-days-to-die",
		"valheim-dedicated",
		"core-keeper",
		"satisfactory-dedicated",
		"left-4-dead-2",
		"counter-strike-2",
		"rust-dedicated",
		"factorio-dedicated",
		"ark-survival-evolved",
		"garrys-mod",
		"unturned-dedicated",
		"ets2-dedicated",
		"soulmask-dedicated",
		"enshrouded-dedicated",
		"vrising-dedicated",
		"necesse-dedicated",
		"sons-of-the-forest",
		"abiotic-factor",
		"conan-exiles",
		"vintage-story",
		"eco-server",
		"barotrauma",
		"icarus-dedicated",
		"scum-dedicated",
		"mindustry",
		"openttd",
		"ats-dedicated",
		"arma-reforger",
		"starbound",
		"dayz",
		"arma3",
		"counter-strike-16",
		"custom-container",
	}
}

func TestBuiltInAppsRenderAllTemplatesCleanly(t *testing.T) {
	apps := BuiltInApps()
	wantOrder := expectedBuiltInAppOrder()
	if len(apps) != len(wantOrder) {
		t.Fatalf("expected %d built-in apps, got %d", len(wantOrder), len(apps))
	}
	for i, want := range wantOrder {
		if apps[i].Metadata.Name != want {
			t.Fatalf("built-in app[%d] = %q, want %q", i, apps[i].Metadata.Name, want)
		}
		if !apps[i].Published {
			t.Fatalf("built-in app %s should be published by default", want)
		}
		if want == "counter-strike-2" && apps[i].Resources[corev1.ResourceStorage] != "80Gi" {
			t.Fatalf("counter-strike-2 storage = %q, want 80Gi", apps[i].Resources[corev1.ResourceStorage])
		}
		verifySingleBuiltInAppRender(t, apps[i])
		verifyAppPresetsTargetsAndMetrics(t, apps[i])
		verifyAppNamingConventions(t, apps[i])
	}
}

var reParenthesizedEnglish = regexp.MustCompile(`[(（][^）)]*[A-Za-z][^）)]*[)）]`)

func verifyAppNamingConventions(t *testing.T, a *corev1.App) {
	t.Helper()
	name := a.Metadata.Name
	for _, f := range a.ConfigSchema {
		if strings.Contains(f.Group, "与") {
			t.Fatalf("%s field %s has group %q containing '与'", name, f.Name, f.Group)
		}
		if reParenthesizedEnglish.MatchString(f.Label) {
			t.Fatalf("%s field %s label %q contains parenthesized English", name, f.Name, f.Label)
		}
		for _, opt := range f.Options {
			if reParenthesizedEnglish.MatchString(opt.Label) {
				t.Fatalf("%s field %s option %q label %q contains parenthesized English", name, f.Name, opt.Value, opt.Label)
			}
		}
	}
	for _, p := range a.ConfigPresets {
		if reParenthesizedEnglish.MatchString(p.Name) {
			t.Fatalf("%s preset %s name %q contains parenthesized English", name, p.ID, p.Name)
		}
	}
	for _, act := range a.ConsoleActions {
		if strings.Contains(act.Group, "与") {
			t.Fatalf("%s consoleAction %s has group %q containing '与'", name, act.ID, act.Group)
		}
		if reParenthesizedEnglish.MatchString(act.Title) {
			t.Fatalf("%s consoleAction %s title %q contains parenthesized English", name, act.ID, act.Title)
		}
	}
}

func verifySingleBuiltInAppRender(t *testing.T, a *corev1.App) {
	t.Helper()
	inst := &corev1.Instance{
		Metadata: metav1.ObjectMeta{
			Name:        "test-" + a.Metadata.Name,
			Annotations: map[string]string{AnnotationAppConfig: `{}`},
		},
		Spec: corev1.InstanceSpec{
			Resources: corev1.ResourceRequirements{Requests: a.Resources, Limits: a.Resources},
		},
	}
	if err := RenderInstanceSpec(a, inst); err != nil {
		t.Fatalf("RenderInstanceSpec(%s) failed: %v", a.Metadata.Name, err)
	}
	if len(inst.Spec.Files) != len(a.FileTemplates) {
		t.Fatalf("%s rendered %d files, want %d", a.Metadata.Name, len(inst.Spec.Files), len(a.FileTemplates))
	}
	if inst.Metadata.Labels[corev1.LabelInstanceApp] != a.Metadata.Name {
		t.Fatalf("%s did not populate %s label", a.Metadata.Name, corev1.LabelInstanceApp)
	}
	if (a.RecommendedVersion != "" || len(a.Versions) > 0) && inst.Metadata.Annotations[AnnotationAppVersion] == "" {
		t.Fatalf("%s did not populate default %s annotation", a.Metadata.Name, AnnotationAppVersion)
	}
	if a.StoragePolicy != nil && strings.TrimSpace(a.ConsoleDelivery) != "" {
		if inst.Spec.BackupPolicy == nil || inst.Spec.BackupPolicy.ConsoleDelivery != strings.TrimSpace(a.ConsoleDelivery) {
			t.Fatalf("%s did not propagate consoleDelivery %q to BackupPolicy", a.Metadata.Name, a.ConsoleDelivery)
		}
	}
	if a.Metadata.Name != "custom-container" && strings.TrimSpace(a.PreStopCommand) == "" {
		t.Fatalf("%s missing PreStopCommand", a.Metadata.Name)
	}
	if strings.TrimSpace(a.PreStopCommand) != "" && strings.TrimSpace(inst.Spec.Env[corev1.EnvPreStopHook]) == "" {
		t.Fatalf("%s did not propagate %s to Env", a.Metadata.Name, corev1.EnvPreStopHook)
	}
	assertRenderedFilesValid(t, a.Metadata.Name, inst.Spec.Files)
}

func assertRenderedFilesValid(t *testing.T, appName string, files []corev1.InstanceFile) {
	t.Helper()
	byPath := make(map[string]string, len(files))
	for _, f := range files {
		if strings.Contains(f.Content, "{{") || strings.Contains(f.Content, "<no value>") {
			t.Fatalf("%s file %s contains unrendered template token:\n%s", appName, f.Path, f.Content)
		}
		byPath[f.Path] = f.Content
	}
	switch appName {
	case "minecraft-paper":
		if !strings.Contains(byPath["server.properties"], "allow-nether=true") {
			t.Fatalf("minecraft server.properties missing allow-nether")
		}
	case "minecraft-fabric":
		if !strings.Contains(byPath["server.properties"], "allow-nether=true") ||
			!strings.Contains(byPath["server.properties"], "server-name=Minecraft Fabric Server") {
			t.Fatalf("minecraft-fabric server.properties incomplete:\n%s", byPath["server.properties"])
		}
	case "minecraft-neoforge":
		if !strings.Contains(byPath["server.properties"], "allow-nether=true") ||
			!strings.Contains(byPath["server.properties"], "server-name=Minecraft NeoForge Server") {
			t.Fatalf("minecraft-neoforge server.properties incomplete:\n%s", byPath["server.properties"])
		}
	case "palworld-dedicated":
		ini := byPath["Pal/Saved/Config/LinuxServer/PalWorldSettings.ini"]
		if !strings.Contains(ini, "RCONEnabled=True,RCONPort=25575") || !strings.Contains(ini, "ItemCorruptionMultiplier=") || byPath["rcon.yaml"] == "" {
			t.Fatalf("palworld settings incomplete")
		}
	case "project-zomboid":
		if !strings.Contains(byPath["Zomboid/Server/servertest.ini"], "WorkshopItems=") ||
			!strings.Contains(byPath["Zomboid/Server/servertest_SandboxVars.lua"], "ZombieLore = {") {
			t.Fatalf("project-zomboid templates incomplete")
		}
	case "dont-starve-together":
		assertDSTFilesValid(t, byPath)
	case "seven-days-to-die":
		assert7DTDFilesValid(t, byPath)
	case "valheim-dedicated":
		conf := byPath["saves/valheim-server.conf"]
		if !strings.Contains(conf, "serverName=") || !strings.Contains(conf, "saveInterval=") {
			t.Fatalf("valheim-dedicated saves/valheim-server.conf incomplete:\n%s", conf)
		}
	default:
		assertExtraBuiltInFilesValid(t, appName, byPath)
	}
}

func assertExtraBuiltInFilesValid(t *testing.T, appName string, byPath map[string]string) {
	t.Helper()
	switch appName {
	case "core-keeper":
		raw := byPath["saves/ServerConfig.json"]
		if !json.Valid([]byte(raw)) || !strings.Contains(raw, `"worldName"`) {
			t.Fatalf("core-keeper saves/ServerConfig.json invalid:\n%s", raw)
		}
	case "satisfactory-dedicated":
		gus := byPath["FactoryGame/Saved/Config/LinuxServer/GameUserSettings.ini"]
		eng := byPath["FactoryGame/Saved/Config/LinuxServer/Engine.ini"]
		if !strings.Contains(gus, "MaxPlayers=") || !strings.Contains(eng, "NetServerMaxTickRate=") {
			t.Fatalf("satisfactory-dedicated templates incomplete")
		}
	case "left-4-dead-2":
		if !strings.Contains(byPath["left4dead2/cfg/server.cfg"], "sv_gametypes") || byPath["rcon.yaml"] == "" {
			t.Fatalf("left-4-dead-2 templates incomplete")
		}
	case "counter-strike-2":
		if !strings.Contains(byPath["game/csgo/cfg/server.cfg"], "mp_maxrounds") || byPath["rcon.yaml"] == "" {
			t.Fatalf("counter-strike-2 templates incomplete")
		}
	case "rust-dedicated":
		cfg := byPath["server/rust/cfg/server.cfg"]
		if !strings.Contains(cfg, "server.worldsize") || !strings.Contains(cfg, "server.hostname") {
			t.Fatalf("rust-dedicated server.cfg incomplete:\n%s", cfg)
		}
	default:
		assertWave1BuiltInFilesValid(t, appName, byPath)
	}
}

func assertWave1BuiltInFilesValid(t *testing.T, appName string, byPath map[string]string) {
	t.Helper()
	switch appName {
	case "factorio-dedicated":
		raw := byPath["server-settings.json"]
		if !json.Valid([]byte(raw)) || !strings.Contains(raw, `"autosave_interval"`) || byPath["rcon.yaml"] == "" {
			t.Fatalf("factorio-dedicated templates invalid:\n%s", raw)
		}
	case "ark-survival-evolved":
		gus := byPath["ShooterGame/Saved/Config/LinuxServer/GameUserSettings.ini"]
		if !strings.Contains(gus, "TamingSpeedMultiplier=") || byPath["rcon.yaml"] == "" {
			t.Fatalf("ark-survival-evolved templates incomplete:\n%s", gus)
		}
	case "garrys-mod":
		cfg := byPath["garrysmod/cfg/server.cfg"]
		if !strings.Contains(cfg, "sbox_godmode") || byPath["rcon.yaml"] == "" {
			t.Fatalf("garrys-mod templates incomplete:\n%s", cfg)
		}
	case "unturned-dedicated":
		cmd := byPath["Servers/Default/Server/Commands.dat"]
		if !strings.Contains(cmd, "MaxPlayers ") || !strings.Contains(cmd, "Perspective ") {
			t.Fatalf("unturned-dedicated Commands.dat incomplete:\n%s", cmd)
		}
	case "ets2-dedicated":
		sii := byPath["ets2_data/server_config.sii"]
		if !strings.Contains(sii, "SiiNunit") || !strings.Contains(sii, "lobby_name:") {
			t.Fatalf("ets2-dedicated server_config.sii incomplete:\n%s", sii)
		}
	case "soulmask-dedicated":
		conf := byPath["saves/soulmask-server.conf"]
		if !strings.Contains(conf, "gameMode=") || !strings.Contains(conf, "autosaveMinutes=") {
			t.Fatalf("soulmask-dedicated saves/soulmask-server.conf incomplete:\n%s", conf)
		}
	case "enshrouded-dedicated":
		raw := byPath["enshrouded_server.json"]
		if !json.Valid([]byte(raw)) || !strings.Contains(raw, `"slotCount"`) || !strings.Contains(raw, `"gameSettingsPreset"`) {
			t.Fatalf("enshrouded-dedicated enshrouded_server.json invalid:\n%s", raw)
		}
	case "vrising-dedicated":
		raw := byPath["save-data/Settings/ServerHostSettings.json"]
		if !json.Valid([]byte(raw)) || !strings.Contains(raw, `"MaxConnectedUsers"`) || !strings.Contains(raw, `"GameSettingsPreset"`) {
			t.Fatalf("vrising-dedicated ServerHostSettings.json invalid:\n%s", raw)
		}
	default:
		assertWave3BuiltInFilesValid(t, appName, byPath)
	}
}

func assertWave3BuiltInFilesValid(t *testing.T, appName string, byPath map[string]string) {
	t.Helper()
	switch appName {
	case "minecraft-bedrock":
		props := byPath["server.properties"]
		if !strings.Contains(props, "transport=nethernet") || !strings.Contains(props, "server-port=19132") {
			t.Fatalf("minecraft-bedrock server.properties invalid:\n%s", props)
		}
	case "necesse-dedicated":
		conf := byPath["saves/necesse-server.conf"]
		if !strings.Contains(conf, "worldName=") || !strings.Contains(conf, "pauseWhenEmpty=") {
			t.Fatalf("necesse-dedicated saves/necesse-server.conf incomplete:\n%s", conf)
		}
	case "sons-of-the-forest":
		raw := byPath["userdata/dedicatedserver.cfg"]
		if !json.Valid([]byte(raw)) || !strings.Contains(raw, `"BlobSyncPort": 9700`) || !strings.Contains(raw, `"SkipNetworkAccessibilityTest": true`) {
			t.Fatalf("sons-of-the-forest userdata/dedicatedserver.cfg invalid:\n%s", raw)
		}
	case "abiotic-factor":
		conf := byPath["saves/abiotic-server.conf"]
		ini := byPath["saves/SandboxSettings.ini"]
		if !strings.Contains(conf, "worldSaveName=") || !strings.Contains(ini, "[SandboxSettings]") || !strings.Contains(ini, "GameDifficulty=") {
			t.Fatalf("abiotic-factor templates incomplete:\nconf:\n%s\nini:\n%s", conf, ini)
		}
	case "conan-exiles":
		eng := byPath["ConanSandbox/Saved/Config/WindowsServer/Engine.ini"]
		srv := byPath["ConanSandbox/Saved/Config/WindowsServer/ServerSettings.ini"]
		game := byPath["ConanSandbox/Saved/Config/WindowsServer/Game.ini"]
		if !strings.Contains(eng, "ServerQueryPort=27015") || !strings.Contains(srv, "PVPEnabled=") || !strings.Contains(game, "MaxPlayers=") {
			t.Fatalf("conan-exiles INI templates incomplete")
		}
	default:
		assertWave4BuiltInFilesValid(t, appName, byPath)
	}
}

func assertWave4BuiltInFilesValid(t *testing.T, appName string, byPath map[string]string) {
	t.Helper()
	switch appName {
	case "vintage-story":
		assertVintageStoryConfigValid(t, byPath["data/serverconfig.json"])
	case "eco-server":
		raw := byPath["Configs/Network.eco"]
		if !json.Valid([]byte(raw)) || !strings.Contains(raw, `"GameServerPort": 3000`) || !strings.Contains(raw, `"WebServerPort": 3001`) {
			t.Fatalf("eco-server Configs/Network.eco invalid:\n%s", raw)
		}
	case "barotrauma":
		raw := byPath["serversettings.xml"]
		var doc any
		if err := xml.Unmarshal([]byte(raw), &doc); err != nil || !strings.Contains(raw, `port="27015"`) {
			t.Fatalf("barotrauma serversettings.xml invalid: %v\n%s", err, raw)
		}
	case "icarus-dedicated":
		ini := byPath["Icarus/Saved/Config/WindowsServer/ServerSettings.ini"]
		if !strings.Contains(ini, "[/Script/Icarus.DedicatedServerSettings]") || !strings.Contains(ini, "ShutdownIfEmptyFor=") {
			t.Fatalf("icarus-dedicated ServerSettings.ini incomplete:\n%s", ini)
		}
	case "scum-dedicated":
		ini := byPath["SCUM/Saved/Config/WindowsServer/ServerSettings.ini"]
		if !strings.Contains(ini, "[General]") || !strings.Contains(ini, "scum.MaxPlayers=") {
			t.Fatalf("scum-dedicated ServerSettings.ini incomplete:\n%s", ini)
		}
	default:
		assertWave5BuiltInFilesValid(t, appName, byPath)
	}
}

func assertWave5BuiltInFilesValid(t *testing.T, appName string, byPath map[string]string) {
	t.Helper()
	switch appName {
	case "minecraft-forge":
		if !strings.Contains(byPath["eula.txt"], "eula=true") || !strings.Contains(byPath["server.properties"], "max-players=") {
			t.Fatalf("minecraft-forge templates incomplete")
		}
	case "mindustry":
		if !strings.Contains(byPath["config/mindustry-server.conf"], "gameMode=") {
			t.Fatalf("mindustry config incomplete")
		}
	case "openttd":
		if !strings.Contains(byPath["config/openttd.cfg"], "server_port = 3979") || !strings.Contains(byPath["config/openttd.cfg"], `graphicsset = "OpenGFX"`) {
			t.Fatalf("openttd config incomplete:\n%s", byPath["config/openttd.cfg"])
		}
	case "ats-dedicated":
		if !strings.Contains(byPath["ats_data/server_config.sii"], "SiiNunit") || !strings.Contains(byPath["ats_data/server_config.sii"], "connection_dedicated_port: 27015") {
			t.Fatalf("ats-dedicated server_config.sii incomplete")
		}
	case "arma-reforger":
		raw := byPath["config.json"]
		if !json.Valid([]byte(raw)) || !strings.Contains(raw, `"bindPort": 2001`) || !strings.Contains(raw, `"port": 17777`) {
			t.Fatalf("arma-reforger config.json invalid:\n%s", raw)
		}
	case "starbound":
		raw := byPath["storage/starbound_server.config"]
		if !json.Valid([]byte(raw)) || !strings.Contains(raw, `"gameServerPort": 21025`) || !strings.Contains(raw, `"maxPlayers":`) {
			t.Fatalf("starbound storage/starbound_server.config invalid:\n%s", raw)
		}
	case "dayz":
		cfg := byPath["serverDZ.cfg"]
		if !strings.Contains(cfg, "steamQueryPort = 27016;") || !strings.Contains(cfg, "dayzOffline.chernarusplus") {
			t.Fatalf("dayz serverDZ.cfg incomplete:\n%s", cfg)
		}
	case "arma3":
		cfg := byPath["server.cfg"]
		if !strings.Contains(cfg, "verifySignatures = 2;") || !strings.Contains(cfg, "BattlEye = 1;") {
			t.Fatalf("arma3 server.cfg incomplete:\n%s", cfg)
		}
	}
}

func assertVintageStoryConfigValid(t *testing.T, raw string) {
	t.Helper()
	var parsed struct {
		Port            int    `json:"Port"`
		DefaultRoleCode string `json:"DefaultRoleCode"`
		WorldConfig     struct {
			SaveFileLocation string `json:"SaveFileLocation"`
		} `json:"WorldConfig"`
		Roles []struct {
			Code string `json:"Code"`
		} `json:"Roles"`
	}
	if err := json.Unmarshal([]byte(raw), &parsed); err != nil {
		t.Fatalf("vintage-story data/serverconfig.json invalid JSON: %v\n%s", err, raw)
	}
	if parsed.Port != 42420 || parsed.DefaultRoleCode != "suplayer" || parsed.WorldConfig.SaveFileLocation != "/data/data/Saves/default.vcdbs" {
		t.Fatalf("vintage-story serverconfig defaults incomplete: %+v", parsed)
	}
	codes := make(map[string]bool, len(parsed.Roles))
	for _, r := range parsed.Roles {
		codes[r.Code] = true
	}
	if !codes["suplayer"] || !codes["admin"] {
		t.Fatalf("vintage-story Roles missing suplayer/admin: %+v", parsed.Roles)
	}
}

func assertDSTFilesValid(t *testing.T, byPath map[string]string) {
	t.Helper()
	master := byPath["DoNotStarveTogether/Cluster_1/Master/worldgenoverride.lua"]
	caves := byPath["DoNotStarveTogether/Cluster_1/Caves/worldgenoverride.lua"]
	masterINI := byPath["DoNotStarveTogether/Cluster_1/Master/server.ini"]
	cavesINI := byPath["DoNotStarveTogether/Cluster_1/Caves/server.ini"]
	if !strings.HasPrefix(master, "KLEI     1\n") || !strings.Contains(master, `preset = "SURVIVAL_TOGETHER"`) {
		t.Fatalf("dont-starve-together Master worldgenoverride.lua invalid:\n%s", master)
	}
	if !strings.HasPrefix(caves, "KLEI     1\n") || !strings.Contains(caves, `preset = "DST_CAVE"`) {
		t.Fatalf("dont-starve-together Caves worldgenoverride.lua invalid:\n%s", caves)
	}
	if !strings.Contains(masterINI, "encode_user_path = true") || !strings.Contains(cavesINI, "encode_user_path = true") {
		t.Fatalf("dont-starve-together server.ini missing encode_user_path = true")
	}
}

func assert7DTDFilesValid(t *testing.T, byPath map[string]string) {
	t.Helper()
	raw := byPath["serverconfig.xml"]
	var doc any
	if err := xml.Unmarshal([]byte(raw), &doc); err != nil {
		t.Fatalf("seven-days-to-die serverconfig.xml invalid XML: %v", err)
	}
	if strings.Contains(raw, "SaveGameFolder") || !strings.Contains(raw, `name="SandboxCode"`) || !strings.Contains(raw, `name="TelnetEnabled" value="true"`) {
		t.Fatalf("seven-days-to-die serverconfig.xml missing V 3.4 SandboxCode/Telnet or contains legacy SaveGameFolder")
	}
}

func verifyAppPresetsTargetsAndMetrics(t *testing.T, a *corev1.App) {
	t.Helper()
	schemaKeys := make(map[string]bool, len(a.ConfigSchema))
	for _, f := range a.ConfigSchema {
		schemaKeys[f.Name] = true
	}
	for _, ct := range a.ConsoleTargets {
		if ct.EnabledField != "" && !schemaKeys[ct.EnabledField] {
			t.Fatalf("%s consoleTarget %s references unknown enabledField %q", a.Metadata.Name, ct.ID, ct.EnabledField)
		}
	}
	for _, m := range a.Metrics {
		verifyAppMetricSpec(t, a.Metadata.Name, m, schemaKeys)
	}
	for _, p := range a.ConfigPresets {
		verifySingleAppPreset(t, a, p, schemaKeys)
	}
}

func verifyAppMetricSpec(t *testing.T, appName string, m corev1.AppMetricSpec, schemaKeys map[string]bool) {
	t.Helper()
	if m.MaxConfigKey != "" && !schemaKeys[m.MaxConfigKey] {
		t.Fatalf("%s metric %s references unknown maxConfigKey %q", appName, m.ID, m.MaxConfigKey)
	}
	for _, pat := range []string{m.Pattern, m.ItemPattern, m.IncPattern, m.DecPattern, m.ResetPattern} {
		if pat != "" {
			if _, err := regexp.Compile(pat); err != nil {
				t.Fatalf("%s metric %s has invalid regex %q: %v", appName, m.ID, pat, err)
			}
		}
	}
}

func verifySingleAppPreset(t *testing.T, a *corev1.App, p corev1.AppConfigPreset, schemaKeys map[string]bool) {
	t.Helper()
	if strings.TrimSpace(p.Name) == "" {
		t.Fatalf("%s preset %s has empty name", a.Metadata.Name, p.ID)
	}
	for k := range p.Values {
		if !schemaKeys[k] {
			t.Fatalf("%s preset %s references unknown schema key %q", a.Metadata.Name, p.ID, k)
		}
	}
	rawJSON, err := json.Marshal(p.Values)
	if err != nil {
		t.Fatalf("marshal preset %s/%s: %v", a.Metadata.Name, p.ID, err)
	}
	inst := &corev1.Instance{
		Metadata: metav1.ObjectMeta{
			Name:        "preset-" + a.Metadata.Name + "-" + p.ID,
			Annotations: map[string]string{AnnotationAppConfig: string(rawJSON)},
		},
	}
	if err := RenderInstanceSpec(a, inst); err != nil {
		t.Fatalf("%s preset %s failed RenderInstanceSpec: %v", a.Metadata.Name, p.ID, err)
	}
}

func TestBuiltInAppsServerAndAddonBindingsRender(t *testing.T) {
	byName := make(map[string]*corev1.App)
	for _, a := range BuiltInApps() {
		byName[a.Metadata.Name] = a
	}

	mc := byName["minecraft-paper"]
	if mc == nil || mc.ServerBinding == nil || mc.AddonBinding == nil {
		t.Fatalf("expected minecraft-paper to declare ServerBinding and AddonBinding, got %+v", mc)
	}
	inst := &corev1.Instance{
		Metadata: metav1.ObjectMeta{
			Name:        "mc-binding-test",
			Annotations: map[string]string{AnnotationAppConfig: `{}`},
		},
		Spec: corev1.InstanceSpec{
			Addons: []corev1.InstanceAddon{{Package: "essentialsx", Version: "2.21.0"}},
		},
	}
	if err := RenderInstanceSpec(mc, inst); err != nil {
		t.Fatalf("RenderInstanceSpec(minecraft-paper): %v", err)
	}
	if inst.Spec.ServerArtifact == nil || inst.Spec.ServerArtifact.Coordinate() != "mc-paper.paper.26.3" || inst.Spec.ServerArtifact.TargetPath != "paper-26.3.jar" {
		t.Fatalf("unexpected ServerArtifact: %+v", inst.Spec.ServerArtifact)
	}
	if len(inst.Spec.Addons) != 1 || inst.Spec.Addons[0].Coordinate() != "mc-paper-plugins.essentialsx.2.21.0" || inst.Spec.Addons[0].InstallMode != corev1.AddonInstallModeFlatDir || inst.Spec.Addons[0].TargetDir != "plugins" {
		t.Fatalf("unexpected normalized Addons: %+v", inst.Spec.Addons)
	}
	assertL4D2WorkshopMapRender(t, byName["left-4-dead-2"])
}

func TestBuiltInMinecraftFabricBindingRender(t *testing.T) {
	byName := make(map[string]*corev1.App)
	for _, a := range BuiltInApps() {
		byName[a.Metadata.Name] = a
	}
	fabric := byName["minecraft-fabric"]
	if fabric == nil || fabric.ServerBinding == nil || fabric.AddonBinding == nil {
		t.Fatalf("expected minecraft-fabric to declare ServerBinding and AddonBinding, got %+v", fabric)
	}
	fabInst := &corev1.Instance{
		Metadata: metav1.ObjectMeta{
			Name:        "fabric-binding-test",
			Annotations: map[string]string{AnnotationAppConfig: `{}`},
		},
		Spec: corev1.InstanceSpec{
			Addons: []corev1.InstanceAddon{{Package: "fabric-api", Version: "0.119.0"}},
		},
	}
	if err := RenderInstanceSpec(fabric, fabInst); err != nil {
		t.Fatalf("RenderInstanceSpec(minecraft-fabric): %v", err)
	}
	if fabInst.Spec.ServerArtifact == nil || fabInst.Spec.ServerArtifact.Coordinate() != "mc-fabric.fabric.26.3" || fabInst.Spec.ServerArtifact.TargetPath != "." {
		t.Fatalf("unexpected Fabric ServerArtifact: %+v", fabInst.Spec.ServerArtifact)
	}
	if len(fabInst.Spec.Addons) != 1 || fabInst.Spec.Addons[0].Coordinate() != "mc-fabric-mods.fabric-api.0.119.0" || fabInst.Spec.Addons[0].InstallMode != corev1.AddonInstallModeFlatDir || fabInst.Spec.Addons[0].TargetDir != "mods" {
		t.Fatalf("unexpected Fabric normalized Addons: %+v", fabInst.Spec.Addons)
	}
	assertBuiltInMinecraftNeoForgeBindingRender(t, byName["minecraft-neoforge"])
	assertBuiltInValheimBepInExBindingRender(t, byName["valheim-dedicated"])
	assertBuiltInRustOxideBindingRender(t, byName["rust-dedicated"])
	assertBuiltInSatisfactoryAndCS2Bindings(t, byName["satisfactory-dedicated"], byName["counter-strike-2"])
	assertBuiltInSevenDaysPalworldAndCoreKeeperBindings(t, byName["seven-days-to-die"], byName["palworld-dedicated"], byName["core-keeper"])
	assertBuiltInWave1And2AddonBindings(t, byName)
}

func assertBuiltInSatisfactoryAndCS2Bindings(t *testing.T, sf, cs2 *corev1.App) {
	t.Helper()
	if sf == nil || sf.AddonBinding == nil || sf.AddonBinding.Repository != "satisfactory-ficsit" ||
		sf.AddonBinding.InstallMode != corev1.AddonInstallModeSML || sf.AddonBinding.TargetDir != "FactoryGame/Mods" {
		t.Fatalf("unexpected satisfactory-dedicated AddonBinding: %+v", sf)
	}
	if cs2 == nil || cs2.AddonBinding == nil || cs2.AddonBinding.Repository != "cs2-plugins" ||
		cs2.AddonBinding.InstallMode != corev1.AddonInstallModeCS2Plugin || len(cs2.AddonBinding.Additional) != 1 ||
		cs2.AddonBinding.Additional[0].Repository != "cs2-workshop" || cs2.AddonBinding.Additional[0].InstallMode != corev1.AddonInstallModeCS2Workshop {
		t.Fatalf("unexpected counter-strike-2 dual AddonBinding: %+v", cs2)
	}
	cs2Inst := &corev1.Instance{
		Metadata: metav1.ObjectMeta{Name: "cs2-multi-binding", Annotations: map[string]string{AnnotationAppConfig: `{"startMap":"3070244462"}`}},
		Spec: corev1.InstanceSpec{
			Addons: []corev1.InstanceAddon{
				{Repository: "cs2-plugins", Package: "metamod", Version: "2.0.0-git1491"},
				{Repository: "cs2-workshop", Package: "3070244462", Version: "1"},
			},
		},
	}
	if err := RenderInstanceSpec(cs2, cs2Inst); err != nil {
		t.Fatalf("RenderInstanceSpec(cs2 multi-binding): %v", err)
	}
	if cs2Inst.Spec.Addons[0].InstallMode != corev1.AddonInstallModeCS2Plugin || cs2Inst.Spec.Addons[0].TargetDir != "game/csgo/addons" ||
		cs2Inst.Spec.Addons[1].InstallMode != corev1.AddonInstallModeCS2Workshop || cs2Inst.Spec.Addons[1].TargetDir != "game/csgo/addons/workshop" {
		t.Fatalf("unexpected normalized multi-binding CS2 addons: %+v", cs2Inst.Spec.Addons)
	}
}

func assertBuiltInRustOxideBindingRender(t *testing.T, rust *corev1.App) {
	t.Helper()
	if rust == nil || rust.AddonBinding == nil || rust.AddonBinding.Repository != "rust-umod" ||
		rust.AddonBinding.InstallMode != corev1.AddonInstallModeOxide || rust.AddonBinding.TargetDir != "oxide" {
		t.Fatalf("unexpected rust-dedicated AddonBinding: %+v", rust)
	}
	inst := &corev1.Instance{
		Metadata: metav1.ObjectMeta{Name: "rust-binding-test", Annotations: map[string]string{AnnotationAppConfig: `{}`}},
		Spec: corev1.InstanceSpec{
			Addons: []corev1.InstanceAddon{{Package: "gather-manager", Version: "2.2.78"}},
		},
	}
	if err := RenderInstanceSpec(rust, inst); err != nil {
		t.Fatalf("RenderInstanceSpec(rust-dedicated): %v", err)
	}
	if len(inst.Spec.Addons) != 1 || inst.Spec.Addons[0].Coordinate() != "rust-umod.gather-manager.2.2.78" ||
		inst.Spec.Addons[0].InstallMode != corev1.AddonInstallModeOxide || inst.Spec.Addons[0].TargetDir != "oxide" {
		t.Fatalf("unexpected Rust normalized Addons: %+v", inst.Spec.Addons)
	}
}

func assertBuiltInValheimBepInExBindingRender(t *testing.T, valheim *corev1.App) {
	t.Helper()
	if valheim == nil || valheim.AddonBinding == nil || valheim.AddonBinding.Repository != "valheim-thunderstore" ||
		valheim.AddonBinding.InstallMode != corev1.AddonInstallModeBepInEx || valheim.AddonBinding.TargetDir != "BepInEx" {
		t.Fatalf("unexpected valheim-dedicated AddonBinding: %+v", valheim)
	}
	if !strings.Contains(valheim.StartupCommand, "DOORSTOP_ENABLED=1") || !strings.Contains(valheim.StartupCommand, "BepInEx.Preloader.dll") {
		t.Fatalf("expected valheim-dedicated StartupCommand to enable Doorstop when BepInEx is installed")
	}
	inst := &corev1.Instance{
		Metadata: metav1.ObjectMeta{Name: "valheim-binding-test", Annotations: map[string]string{AnnotationAppConfig: `{}`}},
		Spec: corev1.InstanceSpec{
			Addons: []corev1.InstanceAddon{{Package: "ValheimModding-Jotunn", Version: "2.30.2"}},
		},
	}
	if err := RenderInstanceSpec(valheim, inst); err != nil {
		t.Fatalf("RenderInstanceSpec(valheim-dedicated): %v", err)
	}
	if len(inst.Spec.Addons) != 1 || inst.Spec.Addons[0].Coordinate() != "valheim-thunderstore.ValheimModding-Jotunn.2.30.2" ||
		inst.Spec.Addons[0].InstallMode != corev1.AddonInstallModeBepInEx || inst.Spec.Addons[0].TargetDir != "BepInEx" {
		t.Fatalf("unexpected Valheim normalized Addons: %+v", inst.Spec.Addons)
	}
}

func assertBuiltInMinecraftNeoForgeBindingRender(t *testing.T, neo *corev1.App) {
	t.Helper()
	if neo == nil || neo.ServerBinding == nil || neo.AddonBinding == nil {
		t.Fatalf("expected minecraft-neoforge to declare ServerBinding and AddonBinding, got %+v", neo)
	}
	inst := &corev1.Instance{
		Metadata: metav1.ObjectMeta{
			Name:        "neoforge-binding-test",
			Annotations: map[string]string{AnnotationAppConfig: `{}`},
		},
		Spec: corev1.InstanceSpec{
			Addons: []corev1.InstanceAddon{{Package: "ferrite-core", Version: "7.1.3-neoforge"}},
		},
	}
	if err := RenderInstanceSpec(neo, inst); err != nil {
		t.Fatalf("RenderInstanceSpec(minecraft-neoforge): %v", err)
	}
	if inst.Spec.ServerArtifact == nil || inst.Spec.ServerArtifact.Coordinate() != "mc-neoforge.neoforge.26.3" || inst.Spec.ServerArtifact.TargetPath != "." {
		t.Fatalf("unexpected NeoForge ServerArtifact: %+v", inst.Spec.ServerArtifact)
	}
	if len(inst.Spec.Addons) != 1 || inst.Spec.Addons[0].Coordinate() != "mc-neoforge-mods.ferrite-core.7.1.3-neoforge" || inst.Spec.Addons[0].InstallMode != corev1.AddonInstallModeFlatDir || inst.Spec.Addons[0].TargetDir != "mods" {
		t.Fatalf("unexpected NeoForge normalized Addons: %+v", inst.Spec.Addons)
	}
}

func assertL4D2WorkshopMapRender(t *testing.T, l4d2 *corev1.App) {
	t.Helper()
	if l4d2 == nil {
		t.Fatalf("expected left-4-dead-2 built-in app")
	}
	l4d2Inst := &corev1.Instance{
		Metadata: metav1.ObjectMeta{
			Name:        "l4d2-addon-map-test",
			Annotations: map[string]string{AnnotationAppConfig: `{"startMap":"uf1_boulevard"}`},
		},
	}
	if err := RenderInstanceSpec(l4d2, l4d2Inst); err != nil {
		t.Fatalf("RenderInstanceSpec(left-4-dead-2 workshop startMap): %v", err)
	}
	if l4d2Inst.Spec.Env["START_MAP"] != "uf1_boulevard" {
		t.Fatalf("expected START_MAP=uf1_boulevard, got %q", l4d2Inst.Spec.Env["START_MAP"])
	}
}

func assertBuiltInSevenDaysPalworldAndCoreKeeperBindings(t *testing.T, s7, pw, ck *corev1.App) {
	t.Helper()
	if s7 == nil || s7.AddonBinding == nil || s7.AddonBinding.Repository != "seven-days-mods" || s7.AddonBinding.InstallMode != corev1.AddonInstallModeSevenDaysMod {
		t.Fatalf("unexpected seven-days-to-die AddonBinding: %+v", s7)
	}
	if pw == nil || pw.AddonBinding == nil || pw.AddonBinding.Repository != "palworld-thunderstore" || pw.AddonBinding.InstallMode != corev1.AddonInstallModePalworldMod {
		t.Fatalf("unexpected palworld-dedicated AddonBinding: %+v", pw)
	}
	if ck == nil || ck.AddonBinding == nil || ck.AddonBinding.Repository != "core-keeper-thunderstore" ||
		ck.AddonBinding.InstallMode != corev1.AddonInstallModeCoreKeeperMod || len(ck.AddonBinding.Additional) != 1 ||
		ck.AddonBinding.Additional[0].Repository != "core-keeper-modio" {
		t.Fatalf("unexpected core-keeper dual AddonBinding: %+v", ck)
	}
	ckInst := &corev1.Instance{
		Metadata: metav1.ObjectMeta{Name: "ck-dual-binding", Annotations: map[string]string{AnnotationAppConfig: `{}`}},
		Spec: corev1.InstanceSpec{
			Addons: []corev1.InstanceAddon{
				{Repository: "core-keeper-thunderstore", Package: "CoreMods-CoreLib", Version: "2.1.3"},
				{Repository: "core-keeper-modio", Package: "55001", Version: "1.0.0"},
			},
		},
	}
	if err := RenderInstanceSpec(ck, ckInst); err != nil {
		t.Fatalf("RenderInstanceSpec(core-keeper dual-binding): %v", err)
	}
	if ckInst.Spec.Addons[0].InstallMode != corev1.AddonInstallModeCoreKeeperMod || ckInst.Spec.Addons[1].InstallMode != corev1.AddonInstallModeCoreKeeperMod {
		t.Fatalf("unexpected normalized core-keeper addons: %+v", ckInst.Spec.Addons)
	}
}

func assertBuiltInWave1And2AddonBindings(t *testing.T, byName map[string]*corev1.App) {
	t.Helper()
	cases := []struct {
		app, repo, mode, target, pkg, startupWant string
	}{
		{"vrising-dedicated", "vrising-thunderstore", corev1.AddonInstallModeBepInEx, "BepInEx", "BepInEx-BepInExPack_V_Rising", "WINEDLLOVERRIDES"},
		{"unturned-dedicated", "unturned-workshop", corev1.AddonInstallModeUnturnedWorkshop, "Servers/Default/Workshop/Steam/content/304930", "1753134636", ""},
		{"garrys-mod", "gmod-workshop", corev1.AddonInstallModeGModWorkshop, "garrysmod/addons", "104606562", ""},
		{"ark-survival-evolved", "ark-workshop", corev1.AddonInstallModeARKWorkshop, "ShooterGame/Content/Mods", "731604991", "-automanagedmods"},
		{"soulmask-dedicated", "soulmask-workshop", corev1.AddonInstallModeSoulmaskWorkshop, "WS/Saved/Mods", "3331511657", "-mod="},
		{"conan-exiles", "conan-exiles-workshop", corev1.AddonInstallModeConanWorkshop, "ConanSandbox/Mods", "880454836", ""},
		{"necesse-dedicated", "necesse-workshop", corev1.AddonInstallModeNecesseWorkshop, "mods", "2893104512", ""},
		{"sons-of-the-forest", "sotf-thunderstore", corev1.AddonInstallModeBepInEx, "BepInEx", "BepInEx-BepInExPack_IL2CPP", "WINEDLLOVERRIDES"},
		{"factorio-dedicated", "factorio-mods", corev1.AddonInstallModeFactorioMod, "mods", "bobinserters", ""},
		{"vintage-story", "vintagestory-mods", corev1.AddonInstallModeVintageStoryMod, "data/Mods", "carryon", ""},
		{"barotrauma", "barotrauma-workshop", corev1.AddonInstallModeBarotraumaWorkshop, "LocalMods", "2852315967", ""},
		{"eco-server", "eco-modio", corev1.AddonInstallModeEcoMod, "Mods/UserCode", "big-shovel", ""},
		{"minecraft-forge", "mc-forge-mods", corev1.AddonInstallModeFlatDir, "mods", "jei", "forge-unix-args.txt"},
		{"mindustry", "mindustry-mods", corev1.AddonInstallModeFlatDir, "config/mods", "anuken__examplejavamod", ""},
		{"starbound", "starbound-workshop", corev1.AddonInstallModeStarboundWorkshop, "mods", "729480149", "starbound_server"},
		{"dayz", "dayz-workshop", corev1.AddonInstallModeBohemiaWorkshop, "mods", "1559212036", "gp_bohemia_mods.txt"},
		{"arma3", "arma3-workshop", corev1.AddonInstallModeBohemiaWorkshop, "mods", "450814997", "gp_bohemia_mods.txt"},
	}
	for _, tc := range cases {
		appObj := byName[tc.app]
		if appObj == nil || appObj.AddonBinding == nil || appObj.AddonBinding.Repository != tc.repo ||
			appObj.AddonBinding.InstallMode != tc.mode || appObj.AddonBinding.TargetDir != tc.target {
			t.Fatalf("unexpected %s AddonBinding: %+v", tc.app, appObj)
		}
		if tc.startupWant != "" && !strings.Contains(appObj.StartupCommand, tc.startupWant) {
			t.Fatalf("expected %s StartupCommand to contain %q", tc.app, tc.startupWant)
		}
		inst := &corev1.Instance{
			Metadata: metav1.ObjectMeta{Name: tc.app + "-addon-test", Annotations: map[string]string{AnnotationAppConfig: `{}`}},
			Spec:     corev1.InstanceSpec{Addons: []corev1.InstanceAddon{{Package: tc.pkg, Version: "1.0.0"}}},
		}
		if err := RenderInstanceSpec(appObj, inst); err != nil {
			t.Fatalf("RenderInstanceSpec(%s): %v", tc.app, err)
		}
		if len(inst.Spec.Addons) != 1 || inst.Spec.Addons[0].Coordinate() != tc.repo+"."+tc.pkg+".1.0.0" ||
			inst.Spec.Addons[0].InstallMode != tc.mode || inst.Spec.Addons[0].TargetDir != tc.target {
			t.Fatalf("unexpected %s normalized Addons: %+v", tc.app, inst.Spec.Addons)
		}
	}
}
