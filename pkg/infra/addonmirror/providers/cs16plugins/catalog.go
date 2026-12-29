package cs16plugins

import (
	"strings"

	"github.com/smartcat999/game-panel-cloud/pkg/infra/addonmirror/driver"
)

const (
	PackageMetamodR       = "metamod-r"
	PackageAMXModXBase    = "amxmodx-base"
	PackageAMXModXCStrike = "amxmodx-cstrike"
	PackageYaPB           = "yapb"
	PackageReHLDS         = "rehlds"
	PackageReGameDLLCS    = "regamedll-cs"
)

type curatedPlugin struct {
	ID           string
	Owner        string
	Repo         string
	AMXXVariant  string // "base" | "cstrike"
	Title        string
	Summary      string
	Author       string
	Tags         []string
	Dependencies []driver.Dependency
}

var curatedCatalog = []curatedPlugin{
	{
		ID:           PackageMetamodR,
		Owner:        "rehlds",
		Repo:         "Metamod-R",
		Title:        "Metamod-R (CS 1.6 插件加载框架)",
		Summary:      "Counter-Strike 1.6 核心底层插件加载器（需搭配 ReHLDS 与 steam_legacy 分支），AMX Mod X 与 YaPB 机器人的必需前置。",
		Author:       "ReHLDS Team",
		Tags:         []string{"framework", "metamod", "loader"},
		Dependencies: []driver.Dependency{{ID: PackageReHLDS, Title: "ReHLDS (现代高性能 HLDS 引擎替换)"}},
	},
	{
		ID:           PackageAMXModXBase,
		Owner:        "alliedmodders",
		AMXXVariant:  "base",
		Title:        "AMX Mod X 1.9 基础包 (管理员与插件平台)",
		Summary:      "CS 1.6 最经典的管理员、投票换图、封禁、HUD 与 .amxx 脚本插件运行框架。",
		Author:       "AlliedModders",
		Tags:         []string{"framework", "amxmodx", "admin"},
		Dependencies: []driver.Dependency{{ID: PackageMetamodR, Title: "Metamod-R (CS 1.6 插件加载框架)"}},
	},
	{
		ID:           PackageAMXModXCStrike,
		Owner:        "alliedmodders",
		AMXXVariant:  "cstrike",
		Title:        "AMX Mod X 1.9 CS 1.6 扩展包 (战绩与经济模块)",
		Summary:      "为 AMX Mod X 提供 Counter-Strike 1.6 专属 cstrike/csx 模块、/rank /top15 战绩统计与武器限制功能。",
		Author:       "AlliedModders",
		Tags:         []string{"amxmodx", "cstrike", "stats"},
		Dependencies: []driver.Dependency{{ID: PackageAMXModXBase, Title: "AMX Mod X 1.9 基础包 (管理员与插件平台)"}},
	},
	{
		ID:           PackageYaPB,
		Owner:        "yapb",
		Repo:         "yapb",
		Title:        "YaPB 电脑机器人 (智能 AI 补位与练枪)",
		Summary:      "CS 1.6 最活跃的智能电脑机器人插件，支持自动补位、难度分级、全地图路点导航与无线电协作。",
		Author:       "YaPB Team",
		Tags:         []string{"bots", "ai", "training"},
		Dependencies: []driver.Dependency{{ID: PackageMetamodR, Title: "Metamod-R (CS 1.6 插件加载框架)"}},
	},
	{
		ID:      PackageReHLDS,
		Owner:   "rehlds",
		Repo:    "ReHLDS",
		Title:   "ReHLDS (现代高性能 HLDS 引擎替换)",
		Summary: "逆向重构的 CS 1.6 高性能服务端引擎，修复原版 HLDS 漏洞并提供更稳定的 Tickrate 与扩展 API。",
		Author:  "ReHLDS Team",
		Tags:    []string{"engine", "rehlds", "performance"},
	},
	{
		ID:           PackageReGameDLLCS,
		Owner:        "rehlds",
		Repo:         "ReGameDLL_CS",
		Title:        "ReGameDLL_CS (增强型 CS 1.6 游戏逻辑)",
		Summary:      "配合 ReHLDS 使用的增强版 CS 1.6 游戏规则库，提供丰富的竞技参数、无限金钱、死亡竞赛与回防扩展能力。",
		Author:       "ReHLDS Team",
		Tags:         []string{"engine", "regamedll", "competitive"},
		Dependencies: []driver.Dependency{{ID: PackageReHLDS, Title: "ReHLDS (现代高性能 HLDS 引擎替换)"}},
	},
}

func findCurated(id string) (curatedPlugin, bool) {
	trimmed := strings.TrimSpace(id)
	for _, c := range curatedCatalog {
		if strings.EqualFold(c.ID, trimmed) || (c.Repo != "" && strings.EqualFold(c.Repo, trimmed)) {
			return c, true
		}
	}
	return curatedPlugin{}, false
}

func parseGitHubSlug(id string) (owner, repo string, ok bool) {
	trimmed := strings.TrimSpace(id)
	if c, found := findCurated(trimmed); found && c.Owner != "" && c.Repo != "" {
		return c.Owner, c.Repo, true
	}
	if o, r, splitOK := strings.Cut(trimmed, "--"); splitOK && isValidSeg(o) && isValidSeg(r) {
		return o, r, true
	}
	if o, r, splitOK := strings.Cut(trimmed, "/"); splitOK && isValidSeg(o) && isValidSeg(r) {
		return o, r, true
	}
	return "", "", false
}

func isValidSeg(s string) bool {
	return s != "" && !strings.ContainsAny(s, "/\\ \t\r\n?&#")
}

func toCanonicalPackageID(owner, repo string) string {
	for _, c := range curatedCatalog {
		if c.Repo != "" && strings.EqualFold(c.Owner, owner) && strings.EqualFold(c.Repo, repo) {
			return c.ID
		}
	}
	return owner + "--" + repo
}

func curatedBaseItem(c curatedPlugin) driver.Item {
	srcURL := "https://www.amxmodx.org/downloads-new.php"
	if c.Owner != "" && c.Repo != "" {
		srcURL = "https://github.com/" + c.Owner + "/" + c.Repo
	}
	return driver.Item{
		ID:           c.ID,
		Title:        c.Title,
		Summary:      c.Summary,
		Author:       c.Author,
		IconURL:      driver.GitHubAvatarURL(c.Owner),
		SourceURL:    srcURL,
		UpstreamURL:  srcURL,
		Tags:         append([]string(nil), c.Tags...),
		Dependencies: append([]driver.Dependency(nil), c.Dependencies...),
	}
}

func matchesQuery(c curatedPlugin, q string) bool {
	if q == "" {
		return true
	}
	low := strings.ToLower(q)
	for _, field := range []string{c.ID, c.Title, c.Summary, c.Author, c.Repo, strings.Join(c.Tags, " ")} {
		if strings.Contains(strings.ToLower(field), low) {
			return true
		}
	}
	return false
}
