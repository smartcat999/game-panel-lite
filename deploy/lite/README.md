# GamePanel Lite

GamePanel Lite 是一款基于 Go 与 Next.js 构建的开源单机游戏服务器管理面板（Apache-2.0 协议），面向个人服主与联机小团队提供轻量、开箱即用的游戏服运维体验。

- 官网与文档：[gamepanel.site](https://gamepanel.site) · [使用文档](https://gamepanel.site/docs) · [更新日志](https://gamepanel.site/changelog)

## 轻量化架构（3 容器即开即用）

无需单独部署 Redis、NATS、SeaweedFS 或 Prometheus：

- **`gamepanel-lite`**：单 Go 进程内置控制面、控制器、本机节点 Agent、制品同步器、内存缓存（`ttlcache`）、内嵌 NATS JetStream、内嵌本地对象存储（`versitygw` POSIX S3）以及本地 7 天时序指标库（`tstorage`）。
- **`web`**：Next.js 控制台界面。
- **`postgres:16-alpine`**：唯一外部数据库（约 35–50 MiB 空闲内存；也支持直接复用已有 PostgreSQL）。

## 一键安装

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

## 界面在线配置（零改配置、零重启）

进入 **平台管理 → 系统设置** 即可在界面上热切换并测试连通性：
- **对象存储**：在内置本地存储与外部 S3 兼容存储（阿里云 OSS / 腾讯云 COS / Cloudflare R2 / MinIO）间切换；
- **镜像站**：内置本地镜像站或接入外部共享镜像站；
- **监控时序**：默认内置 7 天本地监控，可选接入外部 Prometheus / VictoriaLogs；
- **邮件服务**：支持 **Resend (HTTP API)** 与 **标准 SMTP**，配置后即可开启邮箱验证码找回密码。

## 忘记管理员密码？

若尚未配置邮件服务，可直接在宿主机执行一条命令立即重置密码：

```bash
docker exec gamepanel-lite gamepanel-lite reset-password --user admin
```

## 从源码构建

```bash
go build -tags lite -o bin/gamepanel-lite ./cmd/gamepanel-lite
```
