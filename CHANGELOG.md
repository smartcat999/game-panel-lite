# Changelog

All notable changes to **GamePanel Lite** are documented in this file.

## [v2.2.2] - 2026-12-11

**GamePanel Lite v2.2.2** 聚焦游戏版本实时检测与泰拉瑞亚（原版 / tModLoader）存档导入与开服体验优化，并包含只读游客体验模式与配置编辑器排版打磨。

### New Features & UX Improvements
- **游戏本体上游版本实时检测**：修复 `enrichServerProxyPackage` 对已持久化版本号未刷新 `latestVersion` 的缺陷，并在镜像站游戏本体版本弹窗新增一键 **「检查更新」** 与新版本提示；同步升级内置《泰拉瑞亚》原版服务端支持与推荐版本至 **`1.4.6.2`**（支持 PC 与移动端跨平台联机）。
- **泰拉瑞亚存档零配置自动识别**：原版与 tModLoader 启动脚本新增 `/data/Worlds/*.wld` 自动探测兜底——用户将已有世界文件上传到 `Worlds/` 目录后，无需手动对齐 `worldName` 或关闭 `autoCreateWorld`，启动即自动加载上传的存档；文件管理同步将 `.wld` / `.twld` / `.bak` 加入二进制保护防止误编辑。
- **创建向导支持「暂不启动」与 tModLoader 一键归档重开图**：创建服务器确认页新增「创建后立即启动 / 暂不启动（先装模组或导入存档）」开关；tModLoader 模组页新增带二次确认的 **「归档旧世界并重开图」**，自动停服并将旧 `.wld`/`.twld`/`.bak` 安全移至 `Worlds/archive-<时间戳>/` 后重启按已装模组生成全新地形。
- **登录页只读演示体验与配置编辑器优化**：支持通过环境变量按需开启「游客体验」一键只读演示登录；优化 `GameConfigEditor` 工具栏与参数分组排版，消除换行变形与视觉抖动。

## [v2.2.1] - 2026-12-09

**GamePanel Lite v2.2.1** 是一次面向生产环境的安全加固与稳定性维护版本，涵盖会话与凭据隔离、WebSocket 代理安全、异步备份上传闭环、游戏模板与运行时镜像修复，以及 S3 流式传输与上游 SSRF 防护。

### Security Hardening
- **会话与凭据隔离**：`sessions` 自助接口与路径鉴权严格限定 `SubjectKindUser`，阻断同名普通用户读取或撤销节点会话；Factorio Mod Portal 凭据从 `Artifact.Spec.SourceURL` 移除并改为下载期运行时注入，同时收敛 `Upstream.APIKey` 可见范围并对响应查询参数脱敏；SteamCMD 非匿名登录密码改为 `0600` 临时 `+runscript` 投递并在日志与错误输出中脱敏。
- **Web 代理与文件系统防护**：加固 `web/ws-proxy-server.mjs`，拦截路径穿越（`..` / 编码斜杠）、校验 WebSocket Upgrade 同源 `Origin`、客户端断连即时销毁上游连接并默认不信任伪造 `X-Forwarded-For`；移除硬编码默认文件票据/图片代理回退秘钥；加固 `hostpath` 符号链接校验与 `WildcardToSQLLike` 反斜杠转义；为 `addonmirror` 上游 API 与下载客户端补齐链路本地/元数据地址（`169.254.0.0/16`、`fe80::/10`）与公网跳私网重定向 SSRF 防护。

### Core Reliability & Runtime Fixes
- **异步幂等备份上传与原子实例删除**：`POST /files { action: "upload_backup" }` 改为纯意图入队（`PendingQuota` -> 控制器异步扣减配额转 `Ready` -> 客户端领取预签名上传地址转 `Uploading`），API 路径零同步配额写入与退款；Instance 物理 `DELETE` 补齐 `uid` + `resource_version` + 零 finalizer 原子 CAS 校验；Docker 端口绑定对未分配的 `PublishedPort <= 0` 显式报错。
- **消息队列、S3 与任务日志**：NATS JetStream 补齐 `registry.v1.>` 主题并动态推导持久流路由；S3 `Get`/`Put` 拆分为独立无总超时流式客户端并显式设置 `ContentLength`，`CreateMultipartUpload` 正确透传 `Content-Type`；修复 `pkg/infra/tasklog` 锁超时写状态与 `PipeReader` 提前关闭导致的 goroutine/订阅泄漏；全量 22 个领域仓库补齐 `metadata.continue` 游标翻页。
- **游戏模板与运行时镜像**：9 款 JSON 模板改用 `toJson` 安全转义并支持无损回读提取；修复 7 款游戏 `storagePolicy.anchorFiles` 子树前缀；修复 `barotraumaworkshop` 清空模组时误删 `config_player.xml`；补齐 `cs2workshop` 备份提取器与 `addonBinding.additional` 遍历；修复 Starbound 控制台回显明文密码、Terraria/tModLoader 特殊字符种子转义及 MindustryMods UTF-8 截断；`runtime` / `runtime-wine` 镜像引入 `tini` 转发 `SIGTERM`/`SIGINT`、直装 .NET 8/10 运行时并修复 Xvfb 动态 `$DISPLAY` 与属主保留问题。

### Web Console Improvements
- 修复 `ConsoleProvider` 将有限 `0` 配额强转为默认值的缺陷；修正服务器详情页 `gamepanel.io/app` 标签键；修复 `InviteModal` 中 IPv6 `[host]:port` 解析；收口 `InfoTabs`、`FloatingTerminal`、`ConsoleTab`、`nodes` 页面的卡片嵌套与徽章密度。

## [v2.2.0] - 2026-12-08

**GamePanel Lite v2.2.0** 将内置联机游戏模板从 33 款扩展至 **41 款（+ 自定义容器）**，支持一键模组/插件市场的游戏提升至 **31 款**，实现全部 41 款游戏 **100% 控制台快捷指令与实时在线玩家指标全覆盖**，并新增 SteamCMD 非匿名账号登录支持与多项实机启动稳定性修复。

### Games & Runtime Expansion
- **新增 8 款主流与硬核联机游戏模板（总计 41 款 + 自定义容器）**：
  - **Minecraft Forge**（`01e-minecraft-forge.yaml`）：独立 Forge 加载器模板，支持全版本列表拉取、离线 `--installServer` 打包（支持 JVM 出站代理与失败自动重试）、`forge-unix-args.txt` 与 Modrinth Forge 模组直装。
  - **像素工厂 Mindustry**（`07y-mindustry.yaml`）：官方 GitHub Release 自动拉取，新增官方 `Anuken/MindustryMods` 1,000+ 模组索引一键装入 `config/mods/`，支持 UDP 实时在线人数探测。
  - **运输大亨 OpenTTD**（`07z-openttd.yaml`）：自动打包官方 OpenGFX 基础图像集实现开箱即用，支持声明式 `[newgrf]` 扩展清单同步、BaNaNaS 在线内容控制台指令及 `runtime:latest` 补齐 `libfluidsynth3` 依赖。
  - **美国卡车模拟 ATS**（`07za-ats-dedicated.yaml`）：SCS 原生 Linux 车队专用服，支持 `export_server_packages`（`.sii`/`.dat`）校验与房管指令。
  - **武装突袭：重铸者 Arma Reforger**（`07zb-arma-reforger.yaml`）：支持埃弗龙/阿兰德场景切换、声明式 `workshopMods` 清单与 `config.json` 双向同步及 A2S 在线人数探测。
  - **星界边境 Starbound**（`07zc-starbound.yaml`）、**DayZ**（`07zd-dayz.yaml`）、**武装突袭 3 Arma 3**（`07ze-arma3.yaml`）：官方 Linux 原生专用服，新增 `starbound_workshop`（`.pak` 防冲突重命名）与共享 `bohemia_workshop`（自动小写化 `mods/@<wid>/`、同步 `.bikey` 密钥至 `keys/` 并生成 `-mod=` 参数）。
- **SteamCMD 非匿名账号登录支持（Fail-Closed）**：
  - 新增 `GP_REGISTRY_STEAMCMD_USERNAME` / `GP_REGISTRY_STEAMCMD_PASSWORD` 与 `registry.gamepanel.io/steam-login-required` 注解；匿名游戏继续沿用 `+login anonymous`，需正版账号认证的游戏在未配置账号时立即给出明确中文提示并快速失败。

### Mod Ecosystems & Operations Parity
- **Wave 4 模组生态全面接入**：
  - **复古物语 Vintage Story**：接入官方 Mod DB（`vintagestorymods` / `vintagestory_mod`），支持版本与侧别校验并完成实机 `.NET 10` 验证。
  - **潜渊症 Barotrauma**：接入 Steam 创意工坊内容包与代码 Mod（`barotrauma_workshop`），自动维护 `config_player.xml` 加载顺序。
  - **生态 Eco**：接入 mod.io 官方模组源（`eco_mod`）自动装配至 `Mods/UserCode`。
  - **欧洲卡车模拟 2 ETS2**：新增启动期与控制台 `server_packages.sii`/`.dat` 文件头及 DLC/Mod 校验。
- **全游戏运维体验齐平**：
  - 补齐 10 款既有游戏的真实 `consoleDelivery` 与 `consoleActions` 快捷指令，补齐 4 款游戏的 `online_players` 在线玩家指标，全平台 41 款游戏达成 100% 覆盖。
  - 控制台分类导航新增 `strategy`（策略模拟）排序，优化多游戏浏览体验。

## [v2.1.0] - 2026-12-07

**GamePanel Lite v2.1.0** 将开箱即用的联机游戏模板从 13 款大幅扩展至 **33 款（含 8 款基于 `runtime-wine` 的 Windows 专用服务端）+ 自定义容器**，并全面打通 **22 款游戏的模组/插件生态**，同时带来了路径式工作区路由、设置页与标签栏重构、Mojang 国内镜像加速、饥荒双分片存档确认与多项底层稳定性加固。

### Games & Runtime Expansion
- **新增 20 款主流联机游戏模板（总计 33 款 + 自定义容器）**：
  - **Minecraft 全生态补齐**：新增 **Minecraft Fabric**、**Minecraft NeoForge** 与 **Minecraft 基岩版（Bedrock）**（与 Paper 组成 4 套独立模板）；支持 BMCLAPI2 + FastMirror 国内 Mojang 镜像回退与校验重试。
  - **Linux 原生新游**：新增 **异星工厂（Factorio）**、**方舟：生存进化（ARK）**、**盖瑞模组（Garry's Mod）**、**未转变者（Unturned）**、**欧洲卡车模拟 2（ETS2）**、**奈斯启示录（Necesse）**、**复古物语（Vintage Story）**、**生态（Eco）**、**潜渊症（Barotrauma）**。
  - **全新 `runtime-wine` 镜像与 8 款 Windows 专用服**：新增基于 Wine + Xvfb 的 `runtime-wine` 基础运行时，原生支持 **灵魂面甲（Soulmask）**、**雾锁王国（Enshrouded）**、**夜族崛起（V Rising）**、**森林之子（Sons of the Forest）**、**非生物因素（Abiotic Factor）**、**流放者柯南（Conan Exiles）**、**翼星求生（Icarus）**、**人渣（SCUM）**。
  - **既有模板增强**：《反恐精英 2 (CS2)》默认上架并提高存储下限至 80 GiB；《泰拉瑞亚原版》推荐版本升级至 `1.4.6.1`。

### Mod & Plugin Ecosystems
- **全面打通多源模组与插件市场（22 款游戏支持一键安装与配置管理）**：
  - **Modrinth**：支持 Minecraft Fabric / NeoForge 模组精确 `gameVersion` 锁定与兼容性检测，NeoForge 索引补全全历史版本。
  - **Thunderstore / BepInEx / mod.io**：接入《英灵神殿》《夜族崛起》《森林之子》《幻兽帕鲁》《护核纪元》（支持持久化包多版本列表与依赖解析）。
  - **uMod / Oxide、ficsit / SML、Factorio Mod Portal**：接入《腐蚀 Rust》《幸福工厂》《异星工厂》官方模组市场（含 32 MiB 目录上限提升与串行防抖）。
  - **CS2 服务端插件 & 7DTD GitHub 模组**：接入 Metamod:Source 2.0、CounterStrikeSharp 与 GitHub 插件/模组源，自动解析并持久化 GitHub 头像与元数据。
  - **Steam 创意工坊扩展**：新增《ARK》《Garry's Mod》（含 `.gma` 解包）、《Unturned》《Soulmask》《Necesse》《Conan Exiles》《CS2 创意工坊地图》专用注入器。

### Web Console & UX
- **路径式工作区路由**：全面采用 `/console/t/[tenant]` 路径式工作区切换，首次登录默认优先进入个人工作区。
- **实例设置页与标签栏重构**：引入通用 `CardTabs` 组件统一卡片内嵌套标签栏，重构实例设置页头部（下划线标签 + 仅脏数据展示操作栏），支持无绑定实例改配与取消扩缩容。
- **镜像站体验优化**：修复同步中进度条与版本/速率文案的水平对齐问题，新增空壳/缺头像包元数据自动回填与持久化。

### Reliability & Security
- **饥荒双分片备份落盘确认**：增强 `Master`/`Caves` 存盘回执校验，并在未确认时向前端透出明确告警提示。
- **Registry Worker 与 MQ 稳定性加固**：镜像入口引入 `tini` 回收 SteamCMD 僵尸进程；删除同步中制品时立即中止子进程并清理暂存目录；为 `GAMEPANEL_EVENTS` JetStream 流设置容量上限；修复 `PrewarmJob` 空节点调谐死循环；构建镜像默认禁用 Next.js Telemetry 显著加快容器构建速度。

## [v2.0.0] - 2026-11-18

**GamePanel Lite v2** 是一次面向生产稳定性的架构重塑：全面从旧版 Python/FastAPI 重构为 **Go 1.26 声明式控制平面 + Next.js 15 控制台**。

### Architecture & Core
- **全新 Go 1.26 + Next.js 15 架构**：`apiserver`、`controller-manager`、`node-agent`、`registry-worker` 与 `web` 五大服务协同，基于 PostgreSQL + Redis + NATS + SeaweedFS 提供轻量可靠的状态协调与对象存储。
- **开箱即用一键部署**：新增 [install.sh](./install.sh)、[.env.example](./.env.example) 与全预构建公共阿里云 ACR 镜像支持，内部组件默认安全绑定 `127.0.0.1`。
- **同源网络与大文件代理**：`web` 层内置 API / WebSocket 终端与日志 / `/files` 签名票据 / SeaweedFS S3 同源反向代理，仅暴露单一 Web 端口即可满足复杂反向代理与移动端访问。

### Games, Mods & Operations
- **13 款开箱即用联机游戏 + 自定义容器**：内置 Minecraft (Paper)、幻兽帕鲁、泰拉瑞亚原版/tModLoader、僵尸毁灭工程、饥荒联机版、七日杀、英灵神殿、护核纪元、幸福工厂、求生之路 2、CS2、腐蚀 Rust 及自定义容器镜像模板。
- **Steam 创意工坊 & Modrinth 直装**：支持有 Key 分类搜索浏览，并在未配置 Steam Web API Key 时自动收起无效控件、支持直接粘贴创意工坊单品或合集链接免 Key 解析安装。
- **饥荒双分片安全备份**：在线备份《饥荒联机版》前向运行中的 `Master` 与 `Caves` 双分片注入带唯一 Token 的 `c_save()` 并确认双分片均落盘后再归档，保障主世界与洞穴存档一致性。
- **移动端深度适配**：修复实例设置页头部及「邀请好友」弹窗在手机窄屏下的溢出、重叠与端口截断问题。
