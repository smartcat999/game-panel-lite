# GamePanel Lite

**开源免费的多人联机游戏开服面板**（Apache-2.0 协议），支持 **40+ 热门游戏**（饥荒联机版、Minecraft、泰拉瑞亚 / tModLoader、幻兽帕鲁、CS2、英灵神殿、僵尸毁灭工程等），提供 **「电脑直接开房的桌面版」** 与 **「云服务器 / NAS 常驻部署的 Lite 版」** 两种形态。

- **官网与下载**：[gamepanel.site](https://gamepanel.site)
- **使用文档与联机教程**：[gamepanel.site/docs](https://gamepanel.site/docs) · [更新日志](https://gamepanel.site/changelog)
- **在线体验（游客一键登录）**：[dev.gamepanel.site](https://dev.gamepanel.site/login?demo=1)
- **官方玩家交流群**：QQ 群 `1139230527` · [一键加群 / 飞书群入口](https://gamepanel.site/join)

<p align="center">
  <img src="https://gamepanel.site/docs/screenshots/lite-servers-list.jpg" alt="GamePanel Lite 控制台总览" width="100%" />
</p>

## 两种形态怎么选？

| 形态 | 适用设备 | 安装方式 | 适合场景 |
| --- | --- | --- | --- |
| **GamePanel Desktop（桌面版）** | Windows / macOS 个人电脑 | 免 Docker，下载安装包双击即用 | 和朋友临时开房、玩完即关 |
| **GamePanel Lite（服务器版）** | 云服务器 / NAS（群晖、飞牛、绿联、Unraid 等） | 一行脚本 3 容器部署 | 7×24 小时在线、Web 远程管理与自动备份 |

### 桌面版直接下载（国内加速直链）
- **Windows (x64)**：[GamePanel-Desktop-windows-amd64.exe](https://gamepanel.site/downloads/desktop/latest/GamePanel-Desktop-windows-amd64.exe)
- **macOS (Apple Silicon)**：[GamePanel-Desktop-darwin-arm64.dmg](https://gamepanel.site/downloads/desktop/latest/GamePanel-Desktop-darwin-arm64.dmg)
- 更多历史版本与校验文件见 [GitHub Releases](https://github.com/smartcat999/game-panel-lite/releases)

## Lite 服务器版一键安装（3 容器即开即用）

无需单独部署 Redis、NATS、SeaweedFS 或 Prometheus：
- **`gamepanel-lite`**：单 Go 进程内置控制面、节点 Agent、制品镜像同步、内嵌缓存 / NATS / 本地 S3 对象存储及 7 天本地监控时序库。
- **`web`**：Next.js 控制台界面（同时适配 PC 与手机浏览器）。
- **`postgres:16-alpine`**：唯一外部数据库（约 35–50 MiB 空闲内存，支持复用已有 PostgreSQL）。

国内推荐（自动使用阿里云杭州镜像源，无需代理）：

```bash
curl -fsSL https://gamepanel.site/install.sh | bash
```

海外环境或直接从 GitHub 拉取：

```bash
curl -fsSL https://raw.githubusercontent.com/smartcat999/game-panel-lite/main/install.sh | bash
```

或手动启动：

```bash
cp .env.example .env
sudo mkdir -p /var/lib/gamepanel/instances
docker compose up -d
```

打开浏览器访问 `http://<你的服务器IP>:3000` 登录控制台。

## 核心能力

- **40+ 游戏模板与可视化配置**：饥荒主洞双分片、MC 多核心/模组、泰拉瑞亚 tModLoader、幻兽帕鲁、CS2 等开箱即用，告别手改配置文件。
- **创意工坊 & Modrinth 一键装模组**：支持自动下载、版本固定、开关启停与一键更新。
- **实时控制台、在线文件管理与定时备份**：支持本地与外部 S3 对象存储（阿里云 OSS / 腾讯云 COS / Cloudflare R2 / MinIO）存档备份与回档。
- **界面热配置（零改配置、零重启）**：在 **平台管理 → 系统设置** 即可在线配置对象存储、外部共享镜像站、监控时序、邮箱找回密码（Resend / SMTP）与云端连接。

## 忘记管理员密码？

若尚未配置邮件服务，可直接在宿主机执行一条命令立即重置密码：

```bash
docker exec gamepanel-lite gamepanel-lite reset-password --user admin
```

## 加入玩家交流群与反馈

遇到开服配置、模组排查、异地组网联机问题，或有希望适配的新游戏，欢迎加入交流群或直接反馈：

- **QQ 交流群**：`1139230527`（[点击一键加群](https://gamepanel.site/join)）
- **飞书交流群 & 扫码入群**：访问 [gamepanel.site](https://gamepanel.site) 页脚点击「交流群」查看 QQ / 飞书二维码
- **问题反馈**：[GitHub Issues](https://github.com/smartcat999/game-panel-lite/issues) 或在官网 / 桌面端直接点击「提交反馈」

## 从源码构建

```bash
go build -tags lite -o bin/gamepanel-lite ./cmd/gamepanel-lite
```
