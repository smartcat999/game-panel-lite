package bootstrap

import (
	"context"
	"errors"
	"fmt"

	metav1 "github.com/smartcat999/game-panel-cloud/pkg/apis/meta/v1"
	registryv1 "github.com/smartcat999/game-panel-cloud/pkg/apis/registry/v1"
	"github.com/smartcat999/game-panel-cloud/pkg/infra/db"
	"github.com/smartcat999/game-panel-cloud/pkg/repo"
	policydb "github.com/smartcat999/game-panel-cloud/pkg/repo/registry/policy"
	repositorydb "github.com/smartcat999/game-panel-cloud/pkg/repo/registry/repository"
	upstreamdb "github.com/smartcat999/game-panel-cloud/pkg/repo/registry/upstream"
)

// EnsureBuiltInRegistry seeds default Harbor-style Upstreams, Proxy Repositories, and ReplicationPolicy templates.
func EnsureBuiltInRegistry(ctx context.Context, reg *repo.Registry) error {
	if reg == nil || reg.Pool() == nil {
		return nil
	}
	upDB := upstreamdb.NewDB(reg.Pool())
	for _, up := range defaultBuiltInUpstreams() {
		if err := upsertBuiltInUpstream(ctx, upDB, up); err != nil {
			return err
		}
	}
	repoDB := repositorydb.NewDB(reg.Pool())
	for _, r := range defaultBuiltInRepositories() {
		if _, err := repoDB.Get(ctx, r.Metadata.Name); errors.Is(err, db.ErrNotFound) {
			if _, err := repoDB.Create(ctx, r); err != nil && !errors.Is(err, db.ErrAlreadyExists) {
				return fmt.Errorf("create built-in repository %s: %w", r.Metadata.Name, err)
			}
		}
	}
	polDB := policydb.NewDB(reg.Pool())
	for _, p := range defaultBuiltInPolicies() {
		if _, err := polDB.Get(ctx, p.Metadata.Name); errors.Is(err, db.ErrNotFound) {
			if _, err := polDB.Create(ctx, p); err != nil && !errors.Is(err, db.ErrAlreadyExists) {
				return fmt.Errorf("create built-in replicationpolicy %s: %w", p.Metadata.Name, err)
			}
		}
	}
	return nil
}

func upsertBuiltInUpstream(ctx context.Context, upDB *upstreamdb.DB, up *registryv1.Upstream) error {
	existing, err := upDB.Get(ctx, up.Metadata.Name)
	if errors.Is(err, db.ErrNotFound) {
		if _, cErr := upDB.Create(ctx, up); cErr != nil && !errors.Is(cErr, db.ErrAlreadyExists) {
			return fmt.Errorf("create built-in upstream %s: %w", up.Metadata.Name, cErr)
		}
		return nil
	}
	if err != nil || existing == nil {
		return nil
	}
	changed := false
	for _, key := range []string{registryv1.AnnotationSteamPlatforms, registryv1.AnnotationSteamLoginRequired, registryv1.AnnotationSteamAppMod} {
		want := up.Metadata.Annotations[key]
		if want != "" && existing.Metadata.Annotations[key] != want {
			if existing.Metadata.Annotations == nil {
				existing.Metadata.Annotations = make(map[string]string, 2)
			}
			existing.Metadata.Annotations[key] = want
			changed = true
		}
	}
	if changed {
		_, _ = upDB.Update(ctx, existing)
	}
	return nil
}

func defaultBuiltInUpstreams() []*registryv1.Upstream {
	return append(defaultBuiltInServerUpstreams(), defaultBuiltInAddonUpstreams()...)
}

func defaultBuiltInServerUpstreams() []*registryv1.Upstream {
	return []*registryv1.Upstream{
		{Metadata: metav1.ObjectMeta{Name: "papermc-official"}, Provider: registryv1.UpstreamProviderPaperMC, Endpoint: "https://fill.papermc.io"},
		{Metadata: metav1.ObjectMeta{Name: "fabricmc-official"}, Provider: registryv1.UpstreamProviderFabricMC, Endpoint: "https://meta.fabricmc.net"},
		{Metadata: metav1.ObjectMeta{Name: "neoforge-official"}, Provider: registryv1.UpstreamProviderNeoForge, Endpoint: "https://maven.neoforged.net"},
		{Metadata: metav1.ObjectMeta{Name: "forge-official"}, Provider: registryv1.UpstreamProviderForge, Endpoint: "https://maven.minecraftforge.net"},
		{Metadata: metav1.ObjectMeta{Name: "bedrock-official"}, Provider: registryv1.UpstreamProviderHTTP, Endpoint: "https://net-secondary.web.minecraft-services.net"},
		{Metadata: metav1.ObjectMeta{Name: "terraria-official"}, Provider: registryv1.UpstreamProviderHTTP, Endpoint: "https://terraria.org"},
		{Metadata: metav1.ObjectMeta{Name: "tmodloader-github"}, Provider: registryv1.UpstreamProviderHTTP, Endpoint: "https://api.github.com"},
		{Metadata: metav1.ObjectMeta{Name: "factorio-official"}, Provider: registryv1.UpstreamProviderFactorio, Endpoint: "https://factorio.com"},
		{Metadata: metav1.ObjectMeta{Name: "steam-palworld"}, Provider: registryv1.UpstreamProviderSteam, SteamAppID: 2394010},
		{Metadata: metav1.ObjectMeta{Name: "steam-pz-server"}, Provider: registryv1.UpstreamProviderSteam, SteamAppID: 380870},
		{Metadata: metav1.ObjectMeta{Name: "steam-dst-server"}, Provider: registryv1.UpstreamProviderSteam, SteamAppID: 343050},
		{Metadata: metav1.ObjectMeta{Name: "steam-7dtd-server"}, Provider: registryv1.UpstreamProviderSteam, SteamAppID: 294420},
		{Metadata: metav1.ObjectMeta{Name: "steam-valheim-server"}, Provider: registryv1.UpstreamProviderSteam, SteamAppID: 896660},
		{Metadata: metav1.ObjectMeta{Name: "steam-core-keeper-server"}, Provider: registryv1.UpstreamProviderSteam, SteamAppID: 1963720},
		{Metadata: metav1.ObjectMeta{Name: "steam-satisfactory-server"}, Provider: registryv1.UpstreamProviderSteam, SteamAppID: 1690800},
		{Metadata: metav1.ObjectMeta{Name: "steam-l4d2-server", Annotations: map[string]string{registryv1.AnnotationSteamPlatforms: "windows,linux"}}, Provider: registryv1.UpstreamProviderSteam, SteamAppID: 222860},
		{Metadata: metav1.ObjectMeta{Name: "steam-cs2-server"}, Provider: registryv1.UpstreamProviderSteam, SteamAppID: 730},
		{Metadata: metav1.ObjectMeta{Name: "steam-cs16-server", Annotations: map[string]string{registryv1.AnnotationSteamPlatforms: "linux", registryv1.AnnotationSteamAppMod: "cstrike"}}, Provider: registryv1.UpstreamProviderSteam, SteamAppID: 90},
		{Metadata: metav1.ObjectMeta{Name: "steam-rust-server"}, Provider: registryv1.UpstreamProviderSteam, SteamAppID: 258550},
		{Metadata: metav1.ObjectMeta{Name: "steam-ark-server"}, Provider: registryv1.UpstreamProviderSteam, SteamAppID: 376030},
		{Metadata: metav1.ObjectMeta{Name: "steam-gmod-server"}, Provider: registryv1.UpstreamProviderSteam, SteamAppID: 4020},
		{Metadata: metav1.ObjectMeta{Name: "steam-unturned-server"}, Provider: registryv1.UpstreamProviderSteam, SteamAppID: 1110390},
		{Metadata: metav1.ObjectMeta{Name: "steam-ets2-server"}, Provider: registryv1.UpstreamProviderSteam, SteamAppID: 1948160},
		{Metadata: metav1.ObjectMeta{Name: "steam-soulmask-server", Annotations: map[string]string{registryv1.AnnotationSteamPlatforms: "windows"}}, Provider: registryv1.UpstreamProviderSteam, SteamAppID: 3017310},
		{Metadata: metav1.ObjectMeta{Name: "steam-enshrouded-server", Annotations: map[string]string{registryv1.AnnotationSteamPlatforms: "windows"}}, Provider: registryv1.UpstreamProviderSteam, SteamAppID: 2278520},
		{Metadata: metav1.ObjectMeta{Name: "steam-vrising-server", Annotations: map[string]string{registryv1.AnnotationSteamPlatforms: "windows"}}, Provider: registryv1.UpstreamProviderSteam, SteamAppID: 1829350},
		{Metadata: metav1.ObjectMeta{Name: "steam-necesse-server"}, Provider: registryv1.UpstreamProviderSteam, SteamAppID: 1169370},
		{Metadata: metav1.ObjectMeta{Name: "steam-sotf-server", Annotations: map[string]string{registryv1.AnnotationSteamPlatforms: "windows"}}, Provider: registryv1.UpstreamProviderSteam, SteamAppID: 2465200},
		{Metadata: metav1.ObjectMeta{Name: "steam-abiotic-factor-server", Annotations: map[string]string{registryv1.AnnotationSteamPlatforms: "windows"}}, Provider: registryv1.UpstreamProviderSteam, SteamAppID: 2857200},
		{Metadata: metav1.ObjectMeta{Name: "steam-conan-exiles-server", Annotations: map[string]string{registryv1.AnnotationSteamPlatforms: "windows"}}, Provider: registryv1.UpstreamProviderSteam, SteamAppID: 443030},
		{Metadata: metav1.ObjectMeta{Name: "vintagestory-official"}, Provider: registryv1.UpstreamProviderHTTP, Endpoint: "https://api.vintagestory.at"},
		{Metadata: metav1.ObjectMeta{Name: "steam-eco-server"}, Provider: registryv1.UpstreamProviderSteam, SteamAppID: 739590},
		{Metadata: metav1.ObjectMeta{Name: "steam-barotrauma-server"}, Provider: registryv1.UpstreamProviderSteam, SteamAppID: 1026340},
		{Metadata: metav1.ObjectMeta{Name: "steam-icarus-server", Annotations: map[string]string{registryv1.AnnotationSteamPlatforms: "windows"}}, Provider: registryv1.UpstreamProviderSteam, SteamAppID: 2089300},
		{Metadata: metav1.ObjectMeta{Name: "steam-scum-server", Annotations: map[string]string{registryv1.AnnotationSteamPlatforms: "windows"}}, Provider: registryv1.UpstreamProviderSteam, SteamAppID: 3792580},
		{Metadata: metav1.ObjectMeta{Name: "mindustry-github"}, Provider: registryv1.UpstreamProviderHTTP, Endpoint: "https://api.github.com"},
		{Metadata: metav1.ObjectMeta{Name: "openttd-official"}, Provider: registryv1.UpstreamProviderOpenTTD, Endpoint: "https://cdn.openttd.org"},
		{Metadata: metav1.ObjectMeta{Name: "steam-ats-server"}, Provider: registryv1.UpstreamProviderSteam, SteamAppID: 2239530},
		{Metadata: metav1.ObjectMeta{Name: "steam-arma-reforger-server"}, Provider: registryv1.UpstreamProviderSteam, SteamAppID: 1874900},
		{Metadata: metav1.ObjectMeta{Name: "steam-starbound-server", Annotations: map[string]string{registryv1.AnnotationSteamLoginRequired: "true"}}, Provider: registryv1.UpstreamProviderSteam, SteamAppID: 533830},
		{Metadata: metav1.ObjectMeta{Name: "steam-dayz-server", Annotations: map[string]string{registryv1.AnnotationSteamLoginRequired: "true"}}, Provider: registryv1.UpstreamProviderSteam, SteamAppID: 223350},
		{Metadata: metav1.ObjectMeta{Name: "steam-arma3-server", Annotations: map[string]string{registryv1.AnnotationSteamLoginRequired: "true"}}, Provider: registryv1.UpstreamProviderSteam, SteamAppID: 233780},
	}
}

func defaultBuiltInAddonUpstreams() []*registryv1.Upstream {
	return []*registryv1.Upstream{
		{Metadata: metav1.ObjectMeta{Name: "modrinth-paper"}, Provider: registryv1.UpstreamProviderModrinth, Endpoint: "https://api.modrinth.com/v2", ModrinthLoader: registryv1.ModrinthLoaderPaper, ModrinthProjectType: registryv1.ModrinthProjectPlugin},
		{Metadata: metav1.ObjectMeta{Name: "modrinth-fabric"}, Provider: registryv1.UpstreamProviderModrinth, Endpoint: "https://api.modrinth.com/v2", ModrinthLoader: registryv1.ModrinthLoaderFabric, ModrinthProjectType: registryv1.ModrinthProjectMod},
		{Metadata: metav1.ObjectMeta{Name: "modrinth-neoforge"}, Provider: registryv1.UpstreamProviderModrinth, Endpoint: "https://api.modrinth.com/v2", ModrinthLoader: registryv1.ModrinthLoaderNeoForge, ModrinthProjectType: registryv1.ModrinthProjectMod},
		{Metadata: metav1.ObjectMeta{Name: "modrinth-forge"}, Provider: registryv1.UpstreamProviderModrinth, Endpoint: "https://api.modrinth.com/v2", ModrinthLoader: registryv1.ModrinthLoaderForge, ModrinthProjectType: registryv1.ModrinthProjectMod},
		{Metadata: metav1.ObjectMeta{Name: "thunderstore-valheim"}, Provider: registryv1.UpstreamProviderThunderstore, Endpoint: "https://thunderstore.io/c/valheim"},
		{Metadata: metav1.ObjectMeta{Name: "thunderstore-palworld"}, Provider: registryv1.UpstreamProviderThunderstore, Endpoint: "https://thunderstore.io/c/palworld"},
		{Metadata: metav1.ObjectMeta{Name: "thunderstore-core-keeper"}, Provider: registryv1.UpstreamProviderThunderstore, Endpoint: "https://thunderstore.io/c/core-keeper"},
		{Metadata: metav1.ObjectMeta{Name: "thunderstore-vrising"}, Provider: registryv1.UpstreamProviderThunderstore, Endpoint: "https://thunderstore.io/c/v-rising"},
		{Metadata: metav1.ObjectMeta{Name: "modio-core-keeper"}, Provider: registryv1.UpstreamProviderModIO, Endpoint: "https://api.mod.io/v1/games/5289"},
		{Metadata: metav1.ObjectMeta{Name: "umod-rust"}, Provider: registryv1.UpstreamProviderUMod, Endpoint: "https://umod.org/games/rust"},
		{Metadata: metav1.ObjectMeta{Name: "ficsit-satisfactory"}, Provider: registryv1.UpstreamProviderFicsit, Endpoint: "https://api.ficsit.app/v2/query"},
		{Metadata: metav1.ObjectMeta{Name: "cs2plugins-github"}, Provider: registryv1.UpstreamProviderCS2Plugins, Endpoint: "https://api.github.com"},
		{Metadata: metav1.ObjectMeta{Name: "cs16plugins-github"}, Provider: registryv1.UpstreamProviderCS16Plugins, Endpoint: "https://api.github.com"},
		{Metadata: metav1.ObjectMeta{Name: "sevendaysmods-github"}, Provider: registryv1.UpstreamProviderSevenDaysMods, Endpoint: "https://api.github.com"},
		{Metadata: metav1.ObjectMeta{Name: "steam-tmodloader-workshop"}, Provider: registryv1.UpstreamProviderSteam, SteamAppID: 1281930},
		{Metadata: metav1.ObjectMeta{Name: "steam-pz-workshop"}, Provider: registryv1.UpstreamProviderSteam, SteamAppID: 108600},
		{Metadata: metav1.ObjectMeta{Name: "steam-dst-workshop"}, Provider: registryv1.UpstreamProviderSteam, SteamAppID: 322330},
		{Metadata: metav1.ObjectMeta{Name: "steam-l4d2-workshop"}, Provider: registryv1.UpstreamProviderSteam, SteamAppID: 550},
		{Metadata: metav1.ObjectMeta{Name: "steam-cs2-workshop"}, Provider: registryv1.UpstreamProviderSteam, SteamAppID: 730},
		{Metadata: metav1.ObjectMeta{Name: "steam-ark-workshop"}, Provider: registryv1.UpstreamProviderSteam, SteamAppID: 346110},
		{Metadata: metav1.ObjectMeta{Name: "steam-gmod-workshop"}, Provider: registryv1.UpstreamProviderSteam, SteamAppID: 4000},
		{Metadata: metav1.ObjectMeta{Name: "steam-unturned-workshop"}, Provider: registryv1.UpstreamProviderSteam, SteamAppID: 304930},
		{Metadata: metav1.ObjectMeta{Name: "steam-soulmask-workshop"}, Provider: registryv1.UpstreamProviderSteam, SteamAppID: 2646460},
		{Metadata: metav1.ObjectMeta{Name: "thunderstore-sotf"}, Provider: registryv1.UpstreamProviderThunderstore, Endpoint: "https://thunderstore.io/c/sons-of-the-forest"},
		{Metadata: metav1.ObjectMeta{Name: "steam-necesse-workshop"}, Provider: registryv1.UpstreamProviderSteam, SteamAppID: 1169040},
		{Metadata: metav1.ObjectMeta{Name: "steam-conan-exiles-workshop"}, Provider: registryv1.UpstreamProviderSteam, SteamAppID: 440900},
		{Metadata: metav1.ObjectMeta{Name: "factorio-mods-portal"}, Provider: registryv1.UpstreamProviderFactorioMods, Endpoint: "https://mods.factorio.com"},
		{Metadata: metav1.ObjectMeta{Name: "vintagestory-mods-db"}, Provider: registryv1.UpstreamProviderVintageStoryMods, Endpoint: "https://mods.vintagestory.at"},
		{Metadata: metav1.ObjectMeta{Name: "steam-barotrauma-workshop"}, Provider: registryv1.UpstreamProviderSteam, SteamAppID: 602960},
		{Metadata: metav1.ObjectMeta{Name: "modio-eco"}, Provider: registryv1.UpstreamProviderModIO, Endpoint: "https://api.mod.io/v1/games/254"},
		{Metadata: metav1.ObjectMeta{Name: "steam-starbound-workshop", Annotations: map[string]string{registryv1.AnnotationSteamLoginRequired: "true"}}, Provider: registryv1.UpstreamProviderSteam, SteamAppID: 211820},
		{Metadata: metav1.ObjectMeta{Name: "steam-dayz-workshop", Annotations: map[string]string{registryv1.AnnotationSteamLoginRequired: "true"}}, Provider: registryv1.UpstreamProviderSteam, SteamAppID: 221100},
		{Metadata: metav1.ObjectMeta{Name: "steam-arma3-workshop", Annotations: map[string]string{registryv1.AnnotationSteamLoginRequired: "true"}}, Provider: registryv1.UpstreamProviderSteam, SteamAppID: 107410},
		{Metadata: metav1.ObjectMeta{Name: "mindustry-mods-index"}, Provider: registryv1.UpstreamProviderMindustryMods, Endpoint: "https://raw.githubusercontent.com/Anuken/MindustryMods/master"},
	}
}

func defaultBuiltInRepositories() []*registryv1.Repository {
	return append(defaultBuiltInServerRepos(), defaultBuiltInAddonRepos()...)
}

func defaultBuiltInServerRepos() []*registryv1.Repository {
	return []*registryv1.Repository{
		proxyRepo("mc-paper", "Minecraft Paper 服务端", registryv1.FormatServerPackage, "papermc-official"),
		proxyRepo("mc-fabric", "Minecraft Fabric 服务端", registryv1.FormatServerPackage, "fabricmc-official"),
		proxyRepo("mc-neoforge", "Minecraft NeoForge 服务端", registryv1.FormatServerPackage, "neoforge-official"),
		proxyRepo("mc-forge", "Minecraft Forge 服务端", registryv1.FormatServerPackage, "forge-official"),
		proxyRepo("mc-bedrock", "Minecraft 基岩版服务端", registryv1.FormatServerPackage, "bedrock-official"),
		proxyRepo("terraria-vanilla", "泰拉瑞亚原版服务端", registryv1.FormatServerPackage, "terraria-official"),
		proxyRepo("terraria-tmodloader", "泰拉瑞亚 tModLoader 服务端", registryv1.FormatServerPackage, "tmodloader-github"),
		proxyRepo("factorio-server", "异星工厂服务端", registryv1.FormatServerPackage, "factorio-official"),
		proxyRepo("palworld-server", "幻兽帕鲁服务端", registryv1.FormatServerPackage, "steam-palworld"),
		proxyRepo("pz-server", "僵尸毁灭工程服务端", registryv1.FormatServerPackage, "steam-pz-server"),
		proxyRepo("dst-server", "饥荒联机版服务端", registryv1.FormatServerPackage, "steam-dst-server"),
		proxyRepo("seven-days-server", "七日杀服务端", registryv1.FormatServerPackage, "steam-7dtd-server"),
		proxyRepo("valheim-server", "英灵神殿服务端", registryv1.FormatServerPackage, "steam-valheim-server"),
		proxyRepo("core-keeper-server", "护核纪元服务端", registryv1.FormatServerPackage, "steam-core-keeper-server"),
		proxyRepo("satisfactory-server", "幸福工厂服务端", registryv1.FormatServerPackage, "steam-satisfactory-server"),
		proxyRepo("l4d2-server", "求生之路 2 服务端", registryv1.FormatServerPackage, "steam-l4d2-server"),
		proxyRepo("cs2-server", "反恐精英 2 服务端", registryv1.FormatServerPackage, "steam-cs2-server"),
		proxyRepo("cs16-server", "反恐精英 1.6 服务端", registryv1.FormatServerPackage, "steam-cs16-server"),
		proxyRepo("rust-server", "腐蚀服务端", registryv1.FormatServerPackage, "steam-rust-server"),
		proxyRepo("ark-server", "方舟：生存进化服务端", registryv1.FormatServerPackage, "steam-ark-server"),
		proxyRepo("gmod-server", "盖瑞模组服务端", registryv1.FormatServerPackage, "steam-gmod-server"),
		proxyRepo("unturned-server", "未转变者服务端", registryv1.FormatServerPackage, "steam-unturned-server"),
		proxyRepo("ets2-server", "欧洲卡车模拟 2 服务端", registryv1.FormatServerPackage, "steam-ets2-server"),
		proxyRepo("soulmask-server", "灵魂面甲服务端", registryv1.FormatServerPackage, "steam-soulmask-server"),
		proxyRepo("enshrouded-server", "雾锁王国服务端", registryv1.FormatServerPackage, "steam-enshrouded-server"),
		proxyRepo("vrising-server", "夜族崛起服务端", registryv1.FormatServerPackage, "steam-vrising-server"),
		proxyRepo("necesse-server", "奈斯启示录服务端", registryv1.FormatServerPackage, "steam-necesse-server"),
		proxyRepo("sotf-server", "森林之子服务端", registryv1.FormatServerPackage, "steam-sotf-server"),
		proxyRepo("abiotic-factor-server", "非生物因素服务端", registryv1.FormatServerPackage, "steam-abiotic-factor-server"),
		proxyRepo("conan-exiles-server", "流放者柯南服务端", registryv1.FormatServerPackage, "steam-conan-exiles-server"),
		proxyRepo("vintagestory-server", "复古物语服务端", registryv1.FormatServerPackage, "vintagestory-official"),
		proxyRepo("eco-server", "生态 Eco 服务端", registryv1.FormatServerPackage, "steam-eco-server"),
		proxyRepo("barotrauma-server", "潜渊症服务端", registryv1.FormatServerPackage, "steam-barotrauma-server"),
		proxyRepo("icarus-server", "翼星求生服务端", registryv1.FormatServerPackage, "steam-icarus-server"),
		proxyRepo("scum-server", "人渣 SCUM 服务端", registryv1.FormatServerPackage, "steam-scum-server"),
		proxyRepo("mindustry-server", "像素工厂服务端", registryv1.FormatServerPackage, "mindustry-github"),
		proxyRepo("openttd-server", "运输大亨 OpenTTD 服务端", registryv1.FormatServerPackage, "openttd-official"),
		proxyRepo("ats-server", "美国卡车模拟服务端", registryv1.FormatServerPackage, "steam-ats-server"),
		proxyRepo("arma-reforger-server", "武装突袭：重铸者服务端", registryv1.FormatServerPackage, "steam-arma-reforger-server"),
		proxyRepo("starbound-server", "星界边境服务端", registryv1.FormatServerPackage, "steam-starbound-server"),
		proxyRepo("dayz-server", "DayZ 服务端", registryv1.FormatServerPackage, "steam-dayz-server"),
		proxyRepo("arma3-server", "武装突袭 3 服务端", registryv1.FormatServerPackage, "steam-arma3-server"),
	}
}

func defaultBuiltInAddonRepos() []*registryv1.Repository {
	return []*registryv1.Repository{
		proxyRepo("mc-paper-plugins", "Minecraft Paper 插件镜像", registryv1.FormatModrinthAddon, "modrinth-paper"),
		proxyRepo("mc-fabric-mods", "Minecraft Fabric 模组镜像", registryv1.FormatModrinthAddon, "modrinth-fabric"),
		proxyRepo("mc-neoforge-mods", "Minecraft NeoForge 模组镜像", registryv1.FormatModrinthAddon, "modrinth-neoforge"),
		proxyRepo("mc-forge-mods", "Minecraft Forge 模组镜像", registryv1.FormatModrinthAddon, "modrinth-forge"),
		proxyRepo("valheim-thunderstore", "英灵神殿 Thunderstore 模组库", registryv1.FormatThunderstoreMod, "thunderstore-valheim"),
		proxyRepo("palworld-thunderstore", "幻兽帕鲁 Thunderstore 模组库", registryv1.FormatThunderstoreMod, "thunderstore-palworld"),
		proxyRepo("core-keeper-thunderstore", "护核纪元 Thunderstore 模组库", registryv1.FormatThunderstoreMod, "thunderstore-core-keeper"),
		proxyRepo("core-keeper-modio", "护核纪元 mod.io 官方模组库", registryv1.FormatModIOMod, "modio-core-keeper"),
		proxyRepo("vrising-thunderstore", "夜族崛起 Thunderstore 模组库", registryv1.FormatThunderstoreMod, "thunderstore-vrising"),
		proxyRepo("rust-umod", "腐蚀 Rust uMod/Oxide 插件库", registryv1.FormatUModPlugin, "umod-rust"),
		proxyRepo("satisfactory-ficsit", "幸福工厂 ficsit.app 模组库", registryv1.FormatFicsitMod, "ficsit-satisfactory"),
		proxyRepo("cs2-plugins", "CS2 Metamod / CounterStrikeSharp 插件库", registryv1.FormatCS2Plugin, "cs2plugins-github"),
		proxyRepo("cs16-plugins", "CS 1.6 Metamod-R / AMX Mod X / YaPB 插件库", registryv1.FormatCS16Plugin, "cs16plugins-github"),
		proxyRepo("seven-days-mods", "七日杀 7DTD 服务端模组库", registryv1.FormatSevenDaysMod, "sevendaysmods-github"),
		proxyRepo("tmodloader-workshop", "泰拉瑞亚 tModLoader 创意工坊", registryv1.FormatWorkshopMod, "steam-tmodloader-workshop"),
		proxyRepo("pz-workshop", "僵尸毁灭工程创意工坊", registryv1.FormatWorkshopMod, "steam-pz-workshop"),
		proxyRepo("dst-workshop", "饥荒联机版创意工坊", registryv1.FormatWorkshopMod, "steam-dst-workshop"),
		proxyRepo("l4d2-workshop", "求生之路 2 创意工坊", registryv1.FormatWorkshopMod, "steam-l4d2-workshop"),
		proxyRepo("cs2-workshop", "反恐精英 2 创意工坊地图", registryv1.FormatWorkshopMod, "steam-cs2-workshop"),
		proxyRepo("ark-workshop", "方舟：生存进化创意工坊", registryv1.FormatWorkshopMod, "steam-ark-workshop"),
		proxyRepo("gmod-workshop", "盖瑞模组创意工坊", registryv1.FormatWorkshopMod, "steam-gmod-workshop"),
		proxyRepo("unturned-workshop", "未转变者创意工坊", registryv1.FormatWorkshopMod, "steam-unturned-workshop"),
		proxyRepo("soulmask-workshop", "灵魂面甲创意工坊", registryv1.FormatWorkshopMod, "steam-soulmask-workshop"),
		proxyRepo("sotf-thunderstore", "森林之子 Thunderstore 模组库", registryv1.FormatThunderstoreMod, "thunderstore-sotf"),
		proxyRepo("necesse-workshop", "奈斯启示录创意工坊", registryv1.FormatWorkshopMod, "steam-necesse-workshop"),
		proxyRepo("conan-exiles-workshop", "流放者柯南创意工坊", registryv1.FormatWorkshopMod, "steam-conan-exiles-workshop"),
		proxyRepo("factorio-mods", "异星工厂官方 Mod 门户", registryv1.FormatFactorioMod, "factorio-mods-portal"),
		proxyRepo("vintagestory-mods", "复古物语官方 Mod DB", registryv1.FormatVintageStoryMod, "vintagestory-mods-db"),
		proxyRepo("barotrauma-workshop", "潜渊症创意工坊", registryv1.FormatWorkshopMod, "steam-barotrauma-workshop"),
		proxyRepo("eco-modio", "生态 Eco mod.io 官方模组库", registryv1.FormatModIOMod, "modio-eco"),
		proxyRepo("starbound-workshop", "星界边境创意工坊", registryv1.FormatWorkshopMod, "steam-starbound-workshop"),
		proxyRepo("dayz-workshop", "DayZ 创意工坊", registryv1.FormatWorkshopMod, "steam-dayz-workshop"),
		proxyRepo("arma3-workshop", "武装突袭 3 创意工坊", registryv1.FormatWorkshopMod, "steam-arma3-workshop"),
		proxyRepo("mindustry-mods", "像素工厂官方 Mod 索引", registryv1.FormatMindustryMod, "mindustry-mods-index"),
	}
}

func proxyRepo(name, displayName, format, upstream string) *registryv1.Repository {
	return &registryv1.Repository{
		Metadata: metav1.ObjectMeta{Name: name},
		Spec: registryv1.RepositorySpec{
			DisplayName:  displayName,
			Mode:         registryv1.RepositoryModeProxy,
			Format:       format,
			UpstreamName: upstream,
		},
		Status: registryv1.RepositoryStatus{Phase: registryv1.RepositoryPhaseActive},
	}
}

func defaultBuiltInPolicies() []*registryv1.ReplicationPolicy {
	return []*registryv1.ReplicationPolicy{
		{Metadata: metav1.ObjectMeta{Name: "sync-mc-paper"}, Repository: "mc-paper", Enabled: false, Mode: registryv1.ReplicationModeTrackReleases, Packages: []string{"paper"}, IntervalMinutes: 360},
		{Metadata: metav1.ObjectMeta{Name: "sync-mc-fabric"}, Repository: "mc-fabric", Enabled: false, Mode: registryv1.ReplicationModeTrackReleases, Packages: []string{"fabric"}, IntervalMinutes: 360},
		{Metadata: metav1.ObjectMeta{Name: "sync-mc-neoforge"}, Repository: "mc-neoforge", Enabled: false, Mode: registryv1.ReplicationModeTrackReleases, Packages: []string{"neoforge"}, IntervalMinutes: 360},
		{Metadata: metav1.ObjectMeta{Name: "sync-mc-forge"}, Repository: "mc-forge", Enabled: false, Mode: registryv1.ReplicationModeTrackReleases, Packages: []string{"forge"}, IntervalMinutes: 360},
		{Metadata: metav1.ObjectMeta{Name: "sync-mc-bedrock"}, Repository: "mc-bedrock", Enabled: false, Mode: registryv1.ReplicationModeTrackReleases, Packages: []string{"bedrock"}, IntervalMinutes: 360},
		{Metadata: metav1.ObjectMeta{Name: "sync-terraria-vanilla"}, Repository: "terraria-vanilla", Enabled: false, Mode: registryv1.ReplicationModeTrackReleases, Packages: []string{"terraria-vanilla"}, IntervalMinutes: 720},
		{Metadata: metav1.ObjectMeta{Name: "sync-terraria-tmodloader"}, Repository: "terraria-tmodloader", Enabled: false, Mode: registryv1.ReplicationModeTrackReleases, Packages: []string{"terraria-tmodloader"}, IntervalMinutes: 720},
		{Metadata: metav1.ObjectMeta{Name: "sync-factorio"}, Repository: "factorio-server", Enabled: false, Mode: registryv1.ReplicationModeTrackReleases, Packages: []string{"factorio"}, IntervalMinutes: 720},
		{Metadata: metav1.ObjectMeta{Name: "sync-vintage-story"}, Repository: "vintagestory-server", Enabled: false, Mode: registryv1.ReplicationModeTrackReleases, Packages: []string{"vintagestory"}, IntervalMinutes: 720},
		{Metadata: metav1.ObjectMeta{Name: "sync-mindustry"}, Repository: "mindustry-server", Enabled: false, Mode: registryv1.ReplicationModeTrackReleases, Packages: []string{"mindustry"}, IntervalMinutes: 720},
		{Metadata: metav1.ObjectMeta{Name: "sync-openttd"}, Repository: "openttd-server", Enabled: false, Mode: registryv1.ReplicationModeTrackReleases, Packages: []string{"openttd"}, IntervalMinutes: 720},
		{Metadata: metav1.ObjectMeta{Name: "sync-popular-tmodloader"}, Repository: "tmodloader-workshop", Enabled: false, Mode: registryv1.ReplicationModeTopPopular, TopN: 10, IntervalMinutes: 1440},
		{Metadata: metav1.ObjectMeta{Name: "sync-popular-dst"}, Repository: "dst-workshop", Enabled: false, Mode: registryv1.ReplicationModeTopPopular, TopN: 10, IntervalMinutes: 1440},
	}
}
