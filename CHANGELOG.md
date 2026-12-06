# Changelog

All notable changes to **GamePanel Lite** are documented in this file.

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
