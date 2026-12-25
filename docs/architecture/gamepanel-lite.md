# GamePanel Lite 单机轻量化架构与单源同步设计

2026-12-25 · 架构设计 · 开源仓：`https://github.com/smartcat999/game-panel-lite`（Apache-2.0）

本文定义 **GamePanel Lite** 的目标架构、Cloud/Lite 裁剪边界、4 个零外部中间件驱动，以及基于 **`game-panel-cloud` 单源开发 + 自动化单向同步** 的长期维护方案。

---

## 1. 目标与核心约束

当前 [deploy/1panel/apps/gamepanel-lite/2.1.0/docker-compose.yml](../../deploy/1panel/apps/gamepanel-lite/2.1.0/docker-compose.yml) 需要拉起 **10 个容器**（5 个应用进程 + PostgreSQL / Redis / NATS / SeaweedFS / Prometheus），空闲内存占用约 1.5–2 GB，远超个人服主和小型联机团队的单机运维预期。

### 目标形态（3 容器标准部署 / 2 容器复用外置 PG）

| 容器 | 职责 | 替代原组件 | 预计空闲内存 |
| --- | --- | --- | --- |
| `gamepanel-lite` | 单 Go 二进制，同进程运行 `apiserver` + 内嵌 `controller-manager` + 内嵌 `node-agent` + 按需 `registry-worker` | `apiserver` + `controller-manager` + `node-agent` + `registry-worker` + `redis` + `nats` + `seaweedfs` + `prometheus` | ~90–140 MiB |
| `web` | 与 Cloud **完全同一份代码**的 Next.js 独立容器，根据后端能力接口隐藏 Cloud 专属菜单 | `web`（不变） | ~120–160 MiB |
| `postgres:16-alpine` | 保留唯一外部数据库；在 1Panel 中支持一键复用已有 PostgreSQL（此时仅 2 容器） | `postgres:16-alpine`（不变） | ~35–50 MiB |

```mermaid
flowchart LR
    Browser[浏览器] --> Web["web (Next.js standalone)"]
    Web -->|"/apis/*, /_s3/*"| Lite["gamepanel-lite (单 Go 进程)"]
    subgraph LiteProc["gamepanel-lite 进程内"]
        API[HTTP/WS API Server]
        Ctrl[Embedded Controller Manager]
        Agent[Embedded Node Agent]
        Worker["On-Demand Registry Worker"]
        MemCache["cache/memory (ttlcache/v3)"]
        EmbNATS["mq/nats-embedded (nats-server/v2)"]
        EmbS3["s3/embedded (versitygw posix)"]
        EmbTSDB["metrics/tstorage (nakabonne/tstorage)"]
    end
    Lite --> PG[("postgres:16-alpine")]
    Lite --> Docker["宿主机 Docker Engine (/var/run/docker.sock)"]
    Lite --> DataDir["本地数据卷 (/var/lib/gamepanel)"]
```

### 四项硬约束

1. **单源开发，禁止业务分叉**：所有新游戏、模组源、存档、文件管理、控制台体验改进只在 `game-panel-cloud` 开发；`game-panel-lite` 不接受独立业务分叉。
2. **商业能力不泄露**：Cloud 专属商业与云端模块（计费/套餐/兑换码、云厂商网关、边端中继与桌面端联机大厅、小程序）不进入公开的 `game-panel-lite` 源码仓。
3. **无损升级路径**：保留 `postgres:16-alpine` 与 `pkg/repo` 全部表兼容，用户未来从 Lite 迁到 Cloud 时可直接复用同一数据库并自动补齐 Cloud 表。
4. **编译门禁前移**：`hack/verify-all.sh` 强制执行 `go build -tags lite ./cmd/gamepanel-lite`，Cloud 侧任何破坏 Lite 边界的 PR 当场拦截。

---

## 2. Cloud vs. Lite 模块裁剪清单

> 裁剪只发生在 **装配入口（`install*.go`、`register*.go`、`cmd/`）** 与极少数明确列出的 **7 个编译标签缝（`//go:build !lite` / `//go:build lite`）**，不在业务代码里散落 `if edition == "lite"`。

### 2.1 后端目录保留与排除清单

| 层级 | Lite 保留（核心单机开服闭环） | Lite 排除（仅 Cloud，导出时剔除） |
| --- | --- | --- |
| `cmd/` | `cmd/gamepanel-lite`（新增） | `cmd/apiserver`、`cmd/controller-manager`、`cmd/node-agent`、`cmd/registry-worker`、`cmd/relay-server`（导出仓可仅留 `cmd/gamepanel-lite` 或按需保留） |
| `pkg/kapis/core/v1/` | `app`, `instance`, `node`, `runtimeclass`, `savearchive`, `task`, `tenant`（仅基础 CRUD 与成员/配额，不含订阅订单路由）, `event`, `alert`, `log` | `gateway`, `metering`, `prewarmjob`, `redeemcode`, `resourceplan`, `edgenode`, `lobbyroom`, `relaylease` |
| `pkg/kapis/iam/v1/` | `session`, `user`, `globalrole`, `globalrolebinding`, `tenantrole`, `tenantrolebinding` | `deviceauth`, `friend` |
| `pkg/kapis/registry/v1/` | 全部保留（`upstream`, `repository`, `pkg`, `artifact`, `blob`, `blobupload`, `policy`, `task`），支撑游戏服务端与 22+ 模组源直装 | 无 |
| `pkg/controller/core/` | `instance`, `node`, `tenant`, `event`, `notification` | `exposure`, `gateway`, `metering`, `prewarmjob` |
| `pkg/controller/iam/` | `user` | 无 |
| `pkg/controller/registry/` | `repository`, `artifact`, `policy` | 无 |
| `pkg/models/core/` | `app`（含全部内置游戏模板）, `instance`, `node`, `runtimeclass`, `savearchive`, `task`, `tenant`, `event`, `alert`, `log` | `gateway`（含 `tencentclb`/`aliyunnlb`/`envoy`/`dns`）, `metering`（含 `lago`/`cloudevents`）, `prewarmjob`, `resourceplan`, `subscription`, `edgenode`, `lobbyroom`, `relaylease` |
| `pkg/models/iam/` | `access`, `session`, `user`, `globalrole`, `globalrolebinding`, `tenantrole`, `tenantrolebinding` | `deviceauth`, `friend` |
| `pkg/repo/core/` | `app`, `audit`, `backup`, `instance`, `node`, `quota`, `runtimeclass`, `savearchive`, `task`, `tenant` | `edgenode`, `gateway`, `lobbyroom`, `prewarmjob`, `relaylease`, `resourceplan` |
| `pkg/repo/iam/` | `user`, `globalrole`, `globalrolebinding`, `tenantrole`, `tenantrolebinding` | `friend` |
| `pkg/infra/` | 全部保留 + 新增基于成熟开源库的轻量驱动：`cache/memory.go`（`ttlcache/v3`）、`mq/nats_embedded.go`（`nats-server/v2`）、`s3/embedded.go`（`versitygw`）、`prometheus/tstorage.go`（`tstorage`） | 无（`redis.go` / `nats.go` / `s3.go` 均为通用开源驱动，保留以便高级用户可外接 Redis/MinIO） |
| 顶层扩展目录 | `web/`, `pkg/agent/`, `pkg/registryworker/`, `pkg/client/`, `deploy/lite/`, `deploy/1panel/apps/gamepanel-lite/` | `desktop/`, `miniprogram/`, `pkg/cloudbridge/`, `extensions/`, `docs/research/` |

> **关于 `pkg/apis/*/v1/`**：Layer 1 仅含纯结构体定义与 GORM 记录模型，不含任何商业逻辑。保持 `pkg/apis` 完整不变可避免结构分叉；[pkg/infra/db/pool.go](../../pkg/infra/db/pool.go) 通过 `tables_cloud.go`（`//go:build !lite`）与 `tables_lite.go`（`//go:build lite`）控制自动建表集合，既保持 Lite 数据库干净，又保证未来迁到 Cloud 时无缝 `AutoMigrate`。

### 2.2 已盘点的 7 处后端编译裁剪缝

经全库依赖扫描，核心保留包对 Cloud 专属包的硬引用只有以下 7 处，每处均可拆为 10–30 行的 `*_cloud.go`（`//go:build !lite`）与 `*_lite.go`（`//go:build lite`）：

1. [pkg/apiserver/server.go](../../pkg/apiserver/server.go)：`edgenodemodel.NewOperator` 构造 `EdgeNodeBinder` → Lite 返回 `nil`；同时按构建标签安装路由集合并挂载 `/_s3/` 与 `/apis/meta/v1/capabilities`。
2. [pkg/apiserver/auth.go](../../pkg/apiserver/auth.go)：`Bootstrap` 中初始化默认 `ResourcePlan` → Lite 为 no-op，并为默认管理员工作区默认启用无配额限制（`UnlimitedQuota: true`）。
3. [pkg/apiserver/authorization/rbac_labels.go](../../pkg/apiserver/authorization/rbac_labels.go)：label-selector 查询中的 `gatewaydb` / `prewarmjobdb` 分支 → 拆到 `rbac_labels_cloud.go`。
4. [pkg/controller/setup.go](../../pkg/controller/setup.go)：`gatewaymodel.WarmupAndStart` 与 DNS 初始化 → 拆到 `setup_gateway_cloud.go` / `setup_gateway_lite.go`。
5. [pkg/controller/core/node/controller.go](../../pkg/controller/core/node/controller.go) 与 [pkg/models/core/node/operator.go](../../pkg/models/core/node/operator.go)：`prewarmjob` 同步与 `validateGateway` → Lite 分别为 no-op 与拒绝非空 `spec.gatewayName`。
6. [pkg/models/core/tenant/orders.go](../../pkg/models/core/tenant/orders.go) 与 [pkg/controller/core/tenant/controller.go](../../pkg/controller/core/tenant/controller.go)：`subscription` 订阅/订单/兑换码逻辑 → Lite 禁用订阅模式（仅 `Manual`），不注册 `/redeem`、`/orders`、`/reclaim` 子路由。
7. [pkg/models/core/instance/status.go](../../pkg/models/core/instance/status.go) 与 [pkg/models/core/instance/reconcile.go](../../pkg/models/core/instance/reconcile.go)：`meteringmodel` 执行事实采集 → Lite 为 no-op，直接写入实例观测状态。

---

## 3. 四个零外部中间件驱动设计（优先复用成熟开源库）

原则：**不重复造轮子**——4 个组件全部基于成熟、协议兼容（Apache-2.0 / MIT）的 Go 嵌入式开源库薄封装（每个适配器约 40–100 行），直接对接 `pkg/infra/` 现有接口，业务层零感知，且 Cloud 与 Lite 行为语义高度一致。

| 替换组件 | 选用开源库 | 协议 | 关键收益 | 预计内存 |
| --- | --- | --- | --- | --- |
| Redis | `github.com/jellydator/ttlcache/v3` | MIT | 泛型 TTL 缓存 + 自动过期清理 + 容量上限，零手写清扫协程；限流器与分布式锁已具备本地回退 | < 5 MiB |
| NATS 容器 | `github.com/nats-io/nats-server/v2/server` | Apache-2.0 | 官方进程内嵌入（`DontListen: true` + `nats.InProcessServer`），**直接复用现有 [pkg/infra/mq/nats.go](../../pkg/infra/mq/nats.go) 全套 JetStream 去重/Ack/重试逻辑**，零端口暴露 | ~20–30 MiB |
| SeaweedFS 容器 | `github.com/versity/versitygw`（`embedgw` + `backend/posix`） | Apache-2.0 | 完整兼容 AWS S3 SigV4、预签名 URL、Multipart 分片上传、Range 断点续传与 CopyObject；**`pkg/infra/s3/s3.go` 零改动** | ~15–25 MiB |
| Prometheus 容器 | `github.com/nakabonne/tstorage` | MIT | 嵌入式 Go TSDB（Gorilla 压缩 + 本地磁盘持久化），直接挂入现有 `metrics.SampleRecorder`，**重启后监控曲线不丢失** | < 10 MiB |

### 3.1 `pkg/infra/cache/memory.go`（`jellydator/ttlcache/v3`）

- 通过 `cache.Register("memory", openMemory)` 自注册（[pkg/infra/cache/cache.go](../../pkg/infra/cache/cache.go) 已预留该注册点与 `TryLock` 本地锁回退；[pkg/apiserver/filters/ratelimit.go](../../pkg/apiserver/filters/ratelimit.go) 亦已内置 `golang.org/x/time/rate` 内存回退）。
- 内部用 `ttlcache.New[string, string](ttlcache.WithCapacity[string, string](...))` 并启动 `cache.Start()` 后台自动过期回收，`Close()` 时调用 `cache.Stop()` 优雅退出。
- Lite 单机重启后会话自然过期，用户重新登录即可，无需额外持久化文件。

### 3.2 `pkg/infra/mq/nats_embedded.go`（`nats-io/nats-server/v2` 内嵌）

- 通过 `mq.Register("nats-embedded", openEmbeddedNATS)` 自注册，启动进程内 NATS Server：
  - `DontListen: true`（不监听任何 TCP 端口，完全走进程内内存通道 `nats.InProcessServer(ns)`）；
  - `JetStream: true`，设置严格资源封顶（如 `JetStreamMaxMemory: 32 MiB`、`JetStreamMaxStore: 256 MiB`、`StoreDir: <DataDir>/nats`）；
  - 通过 `nats.Connect("", nats.InProcessServer(ns))` 得到标准 `*nats.Conn`，**直接交给现有 `natsQueue`（[pkg/infra/mq/nats.go](../../pkg/infra/mq/nats.go)）**，天然保留 JetStream 持久化、去重与重试语义，不再维护第二套自研 MQ 语义。
- 关闭时按序 `nc.Drain()` → `ns.Shutdown()` → `ns.WaitForShutdown()`。

### 3.3 `pkg/infra/s3/embedded.go`（`versity/versitygw` 内嵌 POSIX S3）

- 在 `cmd/gamepanel-lite`（或 `pkg/infra/s3/embedded.go`）中以 `embedgw.RunVersityGW(ctx, posixBackend, cfg)` 启动本机回环 S3 网关（监听 `127.0.0.1:8333`，数据落盘 `<DataDir>/objects`，元数据启用 sidecar 模式避免 Docker overlayfs / 无 xattr 文件系统报错）。
- **零自研 S3 协议**：现有 [pkg/infra/s3/s3.go](../../pkg/infra/s3/s3.go)（`minio-go/v7` + SigV4 预签名）原封不动指向 `http://127.0.0.1:8333`，自动支持 `savearchive` 分片上传、断点下载、文件备份/恢复与 `registry` Blob 存储。
- **浏览器直传代理**：[web/next.config.ts](../../web/next.config.ts) 新增一条反向代理 `{ source: "/_s3/:path*", destination: "${s3InternalOrigin}/:path*" }`，同时 `GP_S3_PUBLIC_ENDPOINT=/_s3`（或自动适配访问 Host），让浏览器直接上传/下载备份而无需额外开放 S3 宿主机端口。
- **Phase 1 准入验证**：先在 `go.mod` 实测 `versitygw` 引入后的依赖树大小与二进制增量；若其传递依赖引入了过多云厂商 SDK 导致二进制显著膨胀，备选方案为轻量 `github.com/johannesboyne/gofakes3`（MIT）或极简 POSIX+SigV4 处理器。

### 3.4 `pkg/infra/prometheus/tstorage.go`（`nakabonne/tstorage` 嵌入式 TSDB）

- [pkg/infra/prometheus/client.go](../../pkg/infra/prometheus/client.go) 已定义 `metrics.SampleRecorder`（`RecordInstanceSample`、`RecordNodeSample`、`ForgetInstance`、`ForgetNode`）。
- 当 `GP_PROMETHEUS_URL` 为空时，`DefaultClient()` 自动切换到 `tstorageClient`：
  - 使用 `tstorage.NewStorage(tstorage.WithDataPath(<DataDir>/metrics), tstorage.WithRetention(7*24*time.Hour), tstorage.WithPartitionDuration(time.Hour))`；
  - 将 `node-agent` 上报的 CPU / 内存 / 磁盘 / 网络收发写入对应 metric（按 `tenant`/`instance`/`node` 贴 label）；
  - `QueryInstanceSamples` / `QueryNodeSamples` 按时间窗口调用 `Select` 聚合返回，前端监控折线图直接复用，且面板重启后仍保留最近 7 天历史监控数据。
  - 若用户配置了外部 `GP_PROMETHEUS_URL`，无缝切回 Prometheus HTTP 查询。

---

## 4. `cmd/gamepanel-lite` 单进程启动与配置约定

`cmd/gamepanel-lite/main.go` 是薄组合根（遵守每个函数 `<= 60` 行规范），顺序启动以下子系统并共享同一 `context.Context` 实现优雅停机：

1. **默认配置覆盖（Lite Profile）**：
   - `Edition = "lite"`
   - `Cache.Driver = "memory"`（`ttlcache/v3`）
   - `MQ.Driver = "nats-embedded"`（内嵌 `nats-server/v2`，`StoreDir = "<DataDir>/nats"`）
   - `S3.Embedded = true`（内嵌 `versitygw` POSIX S3，监听 `127.0.0.1:8333`，数据目录 `<DataDir>/objects`，浏览器走 `web` 的 `/_s3/` 代理）
   - `Observability.PrometheusURL = ""`（自动启用 `tstorage` 嵌入式 TSDB，数据目录 `<DataDir>/metrics`）
   - `Server.EnableController = true`
   - 自动生成/持久化本机内部 `Agent.Token`、`Registry.WorkerToken` 与内嵌 S3 凭据（未显式配置时）
2. **启动顺序**：
   1. `repo.Open`（连接 `postgres:16-alpine` 并执行 Lite 表迁移）
   2. 加载数据库 `PlatformSetting` 覆盖配置（见 §5）；若 S3 为 `embedded` 模式，启动内嵌 `versitygw` POSIX S3 并绑定 `s3.SetDefault`
   3. `cache.Open`（`memory`）& `mq.Open`（`nats-embedded`）& 初始化 `tstorage`（当未配置外部 Prometheus 时）
   4. `apiserver.Bootstrap`（管理员账号 + 默认个人工作区 + 内置 33+ 游戏模板 + 默认镜像站上游）
   5. `apiserver.NewServer` 启动监听（默认 `:8080`，含 `/_s3/` 动态代理与 `/apis/meta/v1/capabilities`）并等待 `/livez` 就绪
   6. 启动内嵌 `controller.Manager`（仅 Lite 控制器集）并订阅 `core.v1.settings` 热配置广播
   7. 启动内嵌 `agent.Agent`（监听 `127.0.0.1:8082`，直接对接宿主机 Docker Engine，自动向 `127.0.0.1:8080` 注册为本地默认节点 `local`）
   8. 启动内嵌按需 `registryworker.Worker`（消费本机内嵌 NATS / 轮询 `artifacts` 同步任务，无任务时近零 CPU/内存占用）

---

## 5. 界面化热配置外部组件（Cloud & Lite 通用）

无论是 Cloud 管理员还是 Lite 单机服主，都不应该为了接入阿里云 OSS / 腾讯云 COS / Cloudflare R2 / MinIO 或外接 Prometheus / VictoriaLogs 去手工改 YAML、改 Docker Compose 并重启容器。该能力作为 **Cloud 与 Lite 共享的一等能力** 建设。

### 5.1 哪些配置支持界面热改，哪些保留在 Bootstrap

| 类别 | 配置项 | 归属 | 原因 |
| --- | --- | --- | --- |
| **Bootstrap 底座** | `GP_DB_DSN`（PostgreSQL）、`GP_AUTH_JWT_SECRET`、`GP_CACHE_*`、`GP_MQ_*` | 仅环境变量 / YAML | 进程启动前必须就绪，且数据库本身是运行时配置的存储介质 |
| **对象存储（S3）** | `mode`（Lite 可选 `embedded` / `external`，Cloud 可选 `external` / `disabled`）、`endpoint`、`publicEndpoint`、`region`、`bucket`、`accessKey`、`secretKey`、`usePathStyle`、`presignTTL` | **支持界面配置 + 测通 + 热生效** | 现有业务统一走 `s3.Default()` 与 `config.Get().S3`，支持无缝热切 |
| **观测栈（Observability）** | `prometheusURL`（留空时 Lite 自动使用内嵌 `tstorage`）、`victoriaLogsURL`、`alertmanagerURL`、`auditLevel` | **支持界面配置 + 测通 + 热生效** | 现有 `prometheus`/`alert`/`log`/`auditing` 均在请求期读取 `config.Get().Observability` |
| **扩展集成（预留）** | 平台级通知渠道、Steam Web API Key、OIDC / 外部登录提供商等 | **同一套声明式模型扩展** | 按 `name` 分组，无需为每类第三方集成新建表或新接口 |

### 5.2 声明式资源设计与安全机制

- **资源定义（`core.gamepanel.io/v1`：`PlatformSetting`）**：
  - 按 `AGENTS.md` API 扁平化规则，配置型资源不含 `.Spec`/`.Status`，字段扁平挂顶层；落库 `platform_settings` 表（`pkg/apis/core/v1/records.go`）。
  - 集群级端点（仅平台管理员 RBAC 可读写，变更自动进入 `audit.event` 审计日志）：
    - `GET /apis/core.gamepanel.io/v1/settings` / `GET /apis/core.gamepanel.io/v1/settings/{name}`（内置分组：`storage`、`observability`）
    - `PUT / PATCH /apis/core.gamepanel.io/v1/settings/{name}`
    - `POST /apis/core.gamepanel.io/v1/settings/{name}/test`（**连通性探测，不落库**：对 S3 校验 Bucket 可访问并执行微小探针写入/删除；对 Prometheus/VictoriaLogs/Alertmanager 探测健康端点并返回延迟与错误原因）
- **敏感凭据加密与脱敏**：
  - `secretKey` 等凭据使用 `HKDF(GP_AUTH_JWT_SECRET | GP_CONFIG_ENCRYPTION_KEY)` 派生的密钥经 **AES-256-GCM** 加密后落库。
  - `GET` 响应永远不回传明文，仅返回 `secretKeyConfigured: true` 和脱敏前缀；`PUT/PATCH` 时若 `secretKey` 留空则自动保留已有密文。
- **配置优先级与托管锁定**：
  - 生效优先级：`Profile 默认值 < YAML / 环境变量 < 数据库 PlatformSetting`。
  - 提供可选只读锁 `GP_CONFIG_UI_LOCKED=true`（适用于托管 SaaS 不希望后台被改写基础设施配置的场景），锁定时 UI 仅展示当前生效来源与连通性状态，禁用保存按钮。

### 5.3 多副本热生效与零重启代理

1. **进程间热同步（Cloud 多副本 + Lite 单进程统一机制）**：
   - `apiserver` 保存 `PlatformSetting` 后，除写入 PostgreSQL 外，向现有 MQ 发布 `core.v1.settings` 事件（复用已有 `mq.Interface`）。
   - 所有控制面组件（多副本 `apiserver`、`controller-manager`、`registry-worker`、以及 Lite 单进程）启动时从 DB 装载覆盖项，并订阅 `core.v1.settings`（辅以低频兜底刷新）：收到事件后原子刷新 `config.Get()` 快照并调用 `s3.SetDefault(newClient)`。
2. **彻底解耦 `web` 容器对 S3 地址的环境变量依赖与大文件流式转发护栏**：
   - 浏览器走公网对象存储（OSS / COS / R2 / 公网 MinIO）时，预签名 URL 直接指向 `publicEndpoint`，**完全不经过 `web` 和 `apiserver`**，零控制面带宽开销。
   - 进程内 `node-agent` 与 `registry-worker` 访问内嵌 S3 直接走本机回环 `127.0.0.1:8333`，**不经过 `apiserver`**。
   - 仅浏览器访问 Lite 内嵌 S3 或无公网地址的内网 S3 时才走 `apiserver` 的 `/_s3/` 动态流式反代（`httputil.ReverseProxy` 32 KiB 固定缓冲流式转发，不占大内存），并在 [pkg/apiserver/server.go](../../pkg/apiserver/server.go) 显式绕过 `WithMaxRequestBodyBytes` / `WithDistributedRateLimit` / `WithAuditLog`，同时用 `http.ResponseController` 解除单请求读写超时限制，确保 GB 级存档上传下载不截断、不超时；[web/next.config.ts](../../web/next.config.ts) 固定只需 `{ source: "/_s3/:path*", destination: "${apiserverOrigin}/_s3/:path*" }`，从此删掉 `web` 容器里的 `GAMEPANEL_S3_URL` 环境变量。
3. **切换存储的安全护栏**：
   - UI 保存新 S3 前强制要求（或推荐）先通过 `/test` 连通性检查；
   - 若系统内已有历史 `SaveArchive` / `Blob` 记录且 `endpoint`/`bucket` 发生变化，UI 明确提示“历史备份与制品不会自动搬迁，旧对象仍留在原存储中”，防止用户误以为切换桶会自动迁移数据。

---

## 6. 后端能力契约与零分叉前端（`web/`）

### 5.1 能力接口契约：`GET /apis/meta/v1/capabilities`

无需登录即可读取（供登录页和控制台初始化使用，仅返回非敏感布尔特性开关）：

```json
{
  "edition": "lite",
  "version": "2.2.0",
  "features": {
    "multiTenant": false,
    "billing": false,
    "gateways": false,
    "prewarm": false,
    "edgeNodes": false,
    "lobby": false,
    "observabilityStack": false,
    "registry": true,
    "saveArchives": true,
    "alerts": true
  }
}
```

Cloud 版返回 `edition: "cloud"` 且所有特性按实际配置为 `true`。

### 5.2 前端菜单与路由门控规则

`web/app/console/ConsoleProvider.tsx` 启动时请求 `GET /apis/meta/v1/capabilities`（失败或旧后端 404 时安全回退为全量 Cloud 能力，保证向后兼容），在 UI 层做声明式过滤：

| 前端区域 | Lite 保留 | Lite 隐藏 |
| --- | --- | --- |
| 租户主导航（[TopBar.tsx](../../web/app/components/console/TopBar.tsx)） | 服务器（`/servers`）、新建实例（`/new`）、存档库（`/saves`）、事件动态（`/events`）、设置（`/settings`） | 联机设备（`/devices`，依赖 `edgeNodes`）、用量与计费（`/usage`，依赖 `billing`）、团队成员/新建工作区（依赖 `multiTenant`） |
| 平台管理（`ADMIN_SECTIONS`） | 节点状态（`/admin/nodes`，单机概览，隐藏预热区块）、镜像站（`/admin/registry`）、应用市场（`/admin/runtimes`）、用户（`/admin/users`）、系统集成配置（`/admin/settings`，S3 与观测栈热配置）、告警与审计（简化入口） | 网络接入（`/admin/gateways`，依赖 `gateways`）、多租户与套餐管理（`/admin/tenants`，依赖 `multiTenant`/`billing`）、外置观测栈日志页（`/admin/logs`，当未配置 `victoriaLogsURL` 时隐藏） |
| 工作区切换器 | 单机单工作区模式下隐藏冗余的“新建工作区”入口，保留简洁的“控制台 / 平台管理”切换 | 多组织切换搜索与创建 |
| 数据拉取（`ConsoleProvider`） | 仅订阅与拉取已启用的资源 | `features.gateways === false` 时跳过 `/gateways` 与 `/exposures` 请求，避免 404 噪声 |

> **开源导出时的前端处理**：`web/` 下所有页面均为前端展示代码，不包含云端私钥或计费核心逻辑；如希望在公开仓进一步精简，也可在 `export-manifest.yaml` 中仅排除纯 Cloud 专属页面目录（如 `web/app/console/admin/gateways`、`web/app/console/t/[tenant]/devices`）并确保 `pnpm build` 通过，或者完整保留 `web/` 仅靠 `capabilities` 控制显示（维护成本最低，推荐优先采用后者）。

---

## 7. 单源迭代与自动同步流水线（`game-panel-cloud` → `game-panel-lite`）

### 7.1 日常开发与 PR 门禁

```mermaid
flowchart LR
    Dev["在 game-panel-cloud 开发 PR"] --> Gate["make pre-pr / verify-all.sh"]
    Gate --> Check1["go build ./cmd/... (Cloud)"]
    Gate --> Check2["go build -tags lite ./cmd/gamepanel-lite"]
    Gate --> Check3["go test -tags lite ./pkg/infra/... ./pkg/apiserver/..."]
    Check1 & Check2 & Check3 --> Merge["合入 game-panel-cloud main"]
    Merge --> Release["发版打 tag (v2.x.y)"]
    Release --> Sync["hack/sync-lite.sh"]
    Sync --> Verify["在隔离临时目录跑 go test -tags lite + web build"]
    Verify --> Push["推送干净源码 commit / PR 到 smartcat999/game-panel-lite"]
    Verify --> Image["构建并推送 gamepanel-lite + web 镜像 & 更新 1Panel 模板"]
```

### 7.2 清单驱动导出：`deploy/lite/export-manifest.yaml` + `hack/sync-lite.sh`

- **`deploy/lite/export-manifest.yaml`**：声明式维护：
  - `exclude_paths`：明确排除的 Cloud 专属目录与文件（与 §2.1 排除列严格一一对应，外加 `*_cloud.go`、`desktop/`、`miniprogram/`、`pkg/cloudbridge/`、`extensions/` 等）；
  - `rewrites`：把 `deploy/lite/README.md`、`deploy/lite/docker-compose.yaml` 映射为导出仓根目录的 `README.md`、`docker-compose.yaml`；
  - `verify_commands`：导出后在干净临时目录强制执行：
    1. `go build -tags lite ./cmd/gamepanel-lite`
    2. `go test -tags lite -count=1 ./pkg/infra/cache/... ./pkg/infra/mq/... ./pkg/infra/s3/... ./pkg/infra/prometheus/...`
    3. 静态防泄漏检查（`grep` 确认导出树中不含任何 `exclude_paths` 残留引用、商业网关/计费包名）。
- **`hack/sync-lite.sh`**：
  - 默认以 `--dry-run` 输出待导出文件清单与 diff 摘要，并在临时目录完整跑通上述验证；
  - 带 `--push <remote-url> --branch <branch>` 参数时，将验证通过的源码树同步到 `smartcat999/game-panel-lite`（保留清晰的 `Synced from game-panel-cloud@<short-sha>` 提交信息，支持自动创建 PR 或打 Release Tag）。
- **关于 Go Module 路径**：导出仓继续保持 `go.mod` 中原始模块路径（或在 `sync-lite.sh` 中统一无损替换，推荐**保持原 module path 不变**，可把脚本复杂度降到最低，且社区 `go build` 零问题）。

---

## 8. 1Panel 与 Docker Compose 部署形态

### 8.1 标准 3 容器部署（`deploy/lite/docker-compose.yaml`）

- `gamepanel-lite`：挂载 `/var/run/docker.sock`、宿主机游戏数据目录（如 `./data/work:/var/lib/gamepanel/work`，容器内与宿主机路径一致以保证 Docker bind mount 正确）及对象存储目录 `./data/objects:/var/lib/gamepanel/objects`；使用 `network_mode: host` 或桥接网络 + 宿主机动态游戏端口段。
- `web`：仅需设置 `GAMEPANEL_APISERVER_URL=http://gamepanel-lite:8080`，对外暴露单个 HTTP 端口（如 `3000`）。
- `postgres:16-alpine`：仅暴露于内部网络，挂载 `./data/postgres`。

### 8.2 1Panel 应用商店模板升级（`deploy/1panel/apps/gamepanel-lite/2.2.0/`）

- 镜像从原来 10 个缩减为 **3 个**（`gamepanel-lite`、`gamepanel-lite-web`、`postgres:16-alpine`），`data.yml` 同步支持可选复用 1Panel 已安装的 PostgreSQL 实例（减少至 **2 容器**）。
- 从 `2.1.0` 升级指引：
  - PostgreSQL 数据卷直接沿用（`MigrateSchema` 兼容现有表）；
  - 原 `data/seaweedfs` 若已有备份，可在升级文档中提供一次性导回或重新备份说明（无破坏性操作）。

---

## 9. 分阶段实施路线与验收门槛

| 阶段 | 交付内容 | 验收标准 |
| --- | --- | --- |
| **Phase 1：零外部中间件驱动** | 基于开源库薄封装：`pkg/infra/cache/memory.go`（`ttlcache/v3`）、`pkg/infra/mq/nats_embedded.go`（`nats-server/v2`）、`pkg/infra/s3/embedded.go`（`versitygw` POSIX 实测选型）、`pkg/infra/prometheus/tstorage.go`（`tstorage`）、`pkg/config` 新增 Lite 字段与单测 | 四个驱动单测（含 `-race`）全绿；`apiserver` 可在仅依赖 PostgreSQL（无 Redis/NATS/SeaweedFS/Prometheus）的情况下完成实例创建、文件上传、存档备份恢复与重启不丢历史监控曲线 |
| **Phase 2：平台集成热配置（Cloud & Lite 通用）** | `PlatformSetting` API/Repo/Model（AES-256-GCM 密文存储、`POST /settings/{name}/test` 探活、MQ `core.v1.settings` 多副本热广播、`apiserver` `/_s3/` 动态代理）+ 平台管理「系统集成」UI（S3 / 观测栈配置与测试连接） | Cloud 多副本与 Lite 单进程均可不改 YAML、不重启容器在界面接入外部 OSS/COS/R2/MinIO 与外部 Prometheus/VictoriaLogs；脱敏与审计日志完整 |
| **Phase 3：Lite 编译裁剪 + 单二进制 + 前端门控** | §2.2 的 7 处 `*_cloud.go`/`*_lite.go` 拆分、`GET /apis/meta/v1/capabilities`、`cmd/gamepanel-lite/main.go`、`web/next.config.ts` `/_s3/` 代理、`ConsoleProvider` + `TopBar` 能力门控 | `go build -tags lite ./cmd/gamepanel-lite` 通过；单进程启动后自动注册本机节点并完成一款游戏开服、控制台、模组安装与存档备份全流程；前端隐藏所有 Cloud 专属菜单且无 404 控制台报错 |
| **Phase 4：容器打包、1Panel 模板与单源同步** | `build/gamepanel-lite/Dockerfile`、`deploy/lite/docker-compose.yaml`、`deploy/lite/export-manifest.yaml`、`hack/sync-lite.sh`、`hack/verify-all.sh` 增加 Lite 构建门禁、`deploy/1panel/apps/gamepanel-lite/2.2.0/` | 3 容器 `docker compose up` 空闲内存 < 400 MiB；`hack/sync-lite.sh --dry-run` 在干净临时目录跑通 `go test -tags lite` 与防泄漏扫描；`make pre-pr` 全部通过 |
