# GamePanel 三端统一生态与 `pkg/cloudbridge` 架构设计

> 状态：**P0 定稿（架构边界与数据模型已评审确认）**  
> 适用范围：**GamePanel Desktop**（个人电脑端）、**GamePanel Lite**（Linux/Docker 自托管版）、**GamePanel Cloud**（云端平台与联机中枢）  
> 关联文档：[GamePanel Desktop Windows 本地开服架构](./gamepanel-desktop.md)

---

## 1. 三端定位、核心原则与统一边界

按**游戏运行位置**区分产品形态，以**本地自治优先**为前提，用**同一套账号、同一套云端能力中枢、同一个共享接入 SDK** 串联为完整生态：

| 产品形态 | 运行位置与技术形态 | 目标用户 | 与 Cloud 的关系 |
|---|---|---|---|
| **GamePanel Desktop** | 玩家个人电脑（Windows/macOS · MyGo + React/Vite + SQLite · 免 Docker） | 普通玩家、个人服主 | 离线可完整运行；按需通过 `pkg/cloudbridge` 接入公网中继、大厅、好友与可选远程节点管理 |
| **GamePanel Lite** | 自有 Linux 服务器 / NAS（Go + Next.js + Docker Compose · 开源自托管） | 有独立主机、需 24h 在线的服主 | 本地 Docker 自治；通过同一套 `pkg/cloudbridge` 接入公网中继、大厅与可选租户级远程管理 |
| **GamePanel Cloud** | 官方托管平台（K8s 声明式控制平面 + `node-agent` + 多租户计费） | 免维护云服用户 + 全生态联机中枢 | 提供统一账号（IAM）、权益校验、联机地址分配与中继服务、大厅、好友及自治节点远程控制 |

### 1.1 五条不可违背的架构原则

1. **离线自治优先（Desktop / Lite 产品铁律）**：玩家即使没有注册账号、没有网络、没有购买任何权益，也能完整管理本机游戏、导入已有存档、多房间开服与本地备份；删除实例或卸载面板绝不误删用户原有游戏文件与存档。
2. **托管节点与自治设备严格分离**：
   - `pkg/agent`（`nodes`）面向 **Cloud 托管节点**，Cloud 拥有全量调度权、端口分配权与工作目录管理权；
   - `edgenodes` 面向 **用户自治设备（Desktop / Lite）**，房间由用户在本地创建并持有主权，不进入 Cloud 调度池，绝不暴露宿主机任意 Shell 或任意文件路径访问。
3. **控制面与游戏数据面严格分离**：Cloud API（控制面）、Edge 反向控制通道（设备管理）、公网游戏中继通道（TCP/UDP 流量）三条通道物理或逻辑解耦；游戏流量不经过 `apiserver` 与 `MQ`，也不与设备控制共用 WebSocket。
4. **术语跨层统一**：UI 统一称「房间」；Desktop 本地后端继续沿用 `instance`；Cloud 保持 `Instance`；「游戏库」负责管理安装记录（`Installation`）与自动识别结果。避免在各层同时出现 `Room / Server / GameInstance / LocalInstance` 等同义模型。
5. **严格遵守主仓规范**：Cloud 新增接口全部使用 `/apis/{group}/v1/...` 声明式复数资源路径与扁平化 DTO 规范，兼容现有 `RequestInfoResolver`、`PathAuthorizer`、`RBACAuthorizer`（Casbin）与分层依赖检查（`hack/verify-imports.sh`）。

```mermaid
flowchart TB
    subgraph Local["用户自治运行端（离线完整可用 · 可选接入 pkg/cloudbridge）"]
        D["GamePanel Desktop<br/>多实例原生进程 + SQLite"]
        L["GamePanel Lite<br/>Docker + 控制平面"]
        DB["pkg/cloudbridge (独立 Module)"]
        LB["pkg/cloudbridge (独立 Module)"]
        D <-->|"EdgeRuntime"| DB
        L <-->|"EdgeRuntime"| LB
    end

    subgraph CloudCtrl["GamePanel Cloud 控制面（/apis/）"]
        IAM["iam.gamepanel.io/v1<br/>User · Session · DeviceAuthorization<br/>Friendships · FriendRequests"]
        CORE["core.gamepanel.io/v1<br/>Tenant/权益 · LobbyRooms<br/>Tenants/EdgeNodes · Nodes/Instances"]
    end

    subgraph Relay["公网游戏中继面（独立于 apiserver / MQ）"]
        GW["公网中继服务（TCP / UDP）<br/>公网端口池 · 出站隧道终结 · 带宽与连接统计"]
    end

    P["好友游戏客户端<br/>（V1 无需安装 Desktop）"]

    DB <-->|"控制面 API & Edge 反向控制通道"| CloudCtrl
    LB <-->|"控制面 API & Edge 反向控制通道"| CloudCtrl
    DB -->|"出站游戏中继连接"| GW
    LB -->|"出站游戏中继连接"| GW
    P -->|"游戏内直连公网 host:port"| GW
```

---

## 2. Desktop 多实例本地架构与数据隔离规范（P1 / P2 核心）

Desktop 采用**多游戏、多房间、多进程并发运行**模型，彻底替换早期原型中的单行 SQLite（`id = 1`）与全局单例进程句柄。

### 2.1 三层本地领域模型

```text
游戏定义 Game（只读模板/适配器）
  └── 游戏安装记录 Installation（游戏库管理：来源、程序路径、手动修正结果）
        ├── 房间 Instance A（运行配置、端口配置、独立运行目录、存档、备份记录）
        └── 房间 Instance B（运行配置、端口配置、独立运行目录、存档、备份记录）
```

### 2.2 数据与目录隔离边界

多房间并发运行时，仅隔离端口与存档目录远远不够（例如两个 Minecraft Paper 进程若共享同一 `Root`，仍会并发争抢 `server.properties`、`plugins/`、`logs/`、`whitelist.json` 等文件）。因此必须显式区分三类目录：

| 资源目录 | 职责 | 共享策略 | 约束说明 |
|---|---|---|---|
| **游戏安装目录** | 游戏服务端程序、JAR、原生可执行文件 | 视游戏支持情况可共享 | 属于 `Installation`，多个房间可引用同一份只读服务端程序 |
| **房间运行目录** | 配置文件、插件/模组、日志、白名单、运行时文件 | **每个房间独立** | 禁止两个运行中实例共享同一房间运行目录；文件管理严格限定在用户确认的该目录内（防目录穿越与符号链接逃逸） |
| **存档目录** | 玩家实际世界/存档数据 | **禁止并发写入同一份存档** | 启动、恢复备份与导入时必须检测存档占用冲突 |

- **既有目录不强迁原则**：导入用户已有游戏服务端时，允许直接使用原目录作为第一个房间的运行目录，绝不为了多房间强制搬迁用户已有文件；用户基于同一游戏创建第二个房间时，再提供「创建独立运行目录 / 复制配置模板」的引导。

### 2.3 端口配置单一来源与启动前占用保护

#### 端口结构模型
端口配置必须原生支持多端口与协议（复用项目常量 `corev1.ProtocolTCP` = `"TCP"`、`corev1.ProtocolUDP` = `"UDP"`）：

```json
{
  "ports": [
    { "name": "game", "port": 25565, "protocol": "TCP" }
  ]
}
```

#### 配置优先级（杜绝双写冲突）

| 场景 | 配置策略 |
|---|---|
| **导入已有游戏** | 优先从游戏真实配置文件（如 `server.properties`）读取端口，经用户确认后写入 SQLite |
| **面板新建房间** | 面板保存期望端口配置，启动前同步写回游戏配置文件或通过启动参数注入 |
| **用户手动修改了配置文件** | 面板启动/打开配置页时检测真实文件与本地记录差异，提示用户选择「重新读取文件配置」或「以面板设置覆盖」 |
| **游戏正在运行** | 允许保存修改后的期望端口，但明确提示「重启房间后生效」，不热切换正在监听的端口 |

#### 启动前检查与占用流水线
仅靠启动前 `net.Listen` 探测存在探测释放到子进程实际绑定之间的竞争窗口，因此采用“面板内占坑 + 系统探测 + 就绪确认”流程：

```text
校验房间配置与已确认路径
  ↓
检查房间运行目录与存档目录占用（覆盖 Starting / Running / Stopping 及备份/恢复任务）
  ↓
检查面板内所有活跃实例的端口占用（覆盖 Starting / Running / Stopping）
  ↓
探测宿主机系统端口是否被外部进程占用
  ↓
在内存占用表中登记本次启动占用的目录与端口
  ↓
启动游戏子进程（状态置为 Starting）
  ↓
就绪确认（按游戏适配器可选探针：如 Paper 端口可达或就绪日志；无探针则按进程稳定存活判定）
  ↓
Running / Failed（失败或退出时立即释放占用表）
```

- **冲突交互原则**：端口冲突时**绝不静默自动修改端口**（防止玩家已保存或分享的联机地址失效），必须明确指出冲突端口与占用方，并提供「使用推荐端口」按钮由玩家显式确认。

### 2.4 进程状态机与实例级并发锁

- **状态机**：复用项目 `InstancePhase` 语义：
  ```text
  Stopped ──→ Starting ──→ Running ──→ Stopping ──→ Stopped
                  │           │           │
                  └───────────┴───────────┴──→ Failed
  ```
  `Starting` 阶段即开放实时日志查看与中止/停止操作，不再在 `cmd.Start()` 返回后直接置为 `Running`。
- **锁粒度拆分**：
  - 全局短锁仅保护 `instances` 索引表与共享资源（目录/端口）占用登记表；
  - 每个实例持有独立的 `roomRuntime`（子进程句柄、stdin、环形日志缓冲、`RunID`、`Phase`、独立操作锁与备份锁），确保 A 房间打包数 GB 存档时，B 房间的启停、控制台、日志和主窗口状态查询完全不阻塞。

### 2.5 本地存储迁移与边界场景

| 场景 | 必须落地的约束 |
|---|---|
| **SQLite 版本迁移** | 替换当前 `id = 1` 单行表约束，引入 `schema_version` 迁移并在升级前自动备份 `state.db`，无损保留已有单实例配置 |
| **备份归属兼容** | `backups` 表增加 `instance_id` 字段关联房间，兼容历史仅记录 `world` 的旧备份记录 |
| **应用正常退出** | 汇总检查全部运行中房间与正在进行的备份/恢复任务；托盘退出时按实例并发优雅停服并处理超时确认 |
| **应用异常退出** | 明确各平台子进程生命周期（Windows 沿用每实例独立 Job Object；Unix 进程组），启动时校验残留状态并重置脏相位 |
| **重启后路径校验** | 不再仅依赖内存中的确认快照，应用重启后在启动/操作前重新核验已保存的目录与可执行文件完整性 |
| **游戏库持久化** | 持久化保存自动识别结果（Steam / 常见目录）、来源标识及用户的手动路径修正，与房间建立 `installation_id` 关联 |

---

## 3. 共享 Go SDK：`pkg/cloudbridge` 独立子 Module 设计

### 3.1 模块形态与依赖边界

`pkg/cloudbridge` 定义为**独立的 Go 子 Module**（`pkg/cloudbridge/go.mod`）：

```text
pkg/cloudbridge/
├── go.mod            # 仅依赖 Go 标准库 + 轻量 WS/加密依赖；零依赖主仓根 Module
├── client.go         # 统一 Cloud 控制面客户端入口
├── types.go          # 共享资源与状态 DTO（InstancePort, EdgeInstanceStatus, LogOptions 等）
├── runtime.go        # Desktop / Lite 实现的 EdgeRuntime 契约
├── auth/             # DeviceAuthorization 与 EdgeNode 凭证管理（按阶段创建）
├── lobby/            # LobbyRoom 同步、检索与访问校验（按阶段创建）
├── edge/             # EdgeNode 状态上报与反向控制隧道（按阶段创建）
└── tunnel/           # 联机传输层（driver/providers 抽象：V1 单边中继，预留 P2P）
```

- **严格禁止依赖**：GORM、Docker SDK、Kubernetes 运行时、Cloud 内部 `pkg/repo` / `pkg/models` / `pkg/controller` / `pkg/infra/db` / `pkg/infra/mq` 及桌面 UI 框架。在 `hack/verify-imports.sh` 中补齐 `pkg/cloudbridge` 的边界检查。
- **跨端共享与版本发布**：
  - `main` 分支按独立子模块 Tag（如 `pkg/cloudbridge/v0.1.0`）发布；
  - `lite` 分支通过明确版本号引用该 Tag，避免靠手工 cherry-pick 导致漂移；
  - 本地联调允许通过 `go.work` 临时联动，不将临时 `replace` 提交到发布分支；
  - `desktop/go.mod` 目前仅从主仓根模块引入了 4 个 `corev1.InstancePhase` 常量，待 `pkg/cloudbridge` 落地后迁出常量定义，即可彻底移除 `desktop/go.mod` 对主仓根模块的 `replace ..` 依赖。

### 3.2 `EdgeRuntime` 契约（对齐主仓 K8s / CRI 命名风格）

Desktop 与 Lite 各自实现 `EdgeRuntime` 接口，4 个方法与 Cloud 侧 `edgenodes/{name}/{status,state,log,backups}` 子资源一一对应，复用与 `pkg/apis/core/v1`、`pkg/infra/runtime` 一致的术语（`InstancePhase`、`InstancePort`、`LogOptions`、`UpdateInstanceState`、`Logs`）：

```go
package cloudbridge

import "context"

// InstancePhase 与 Cloud core.gamepanel.io/v1 的 InstancePhase 保持一致。
type InstancePhase string

const (
    InstancePhaseStopped  InstancePhase = "Stopped"
    InstancePhaseStarting InstancePhase = "Starting"
    InstancePhaseRunning  InstancePhase = "Running"
    InstancePhaseStopping InstancePhase = "Stopping"
    InstancePhaseFailed   InstancePhase = "Failed"
)

// InstanceStateValue 表示期望的实例运行态（与 core.gamepanel.io/v1 对齐）。
type InstanceStateValue string

const (
    InstanceStateRunning InstanceStateValue = "Running"
    InstanceStateStopped InstanceStateValue = "Stopped"
    InstanceStateRestart InstanceStateValue = "Restart"
)

// InstancePort 描述实例对外提供服务的单个端口（协议常量与 corev1.ProtocolTCP/UDP 对齐）。
type InstancePort struct {
    Name     string `json:"name"`     // 如 game, query
    Port     int    `json:"port"`     // 本地监听端口
    Protocol string `json:"protocol"` // "TCP" | "UDP"
}

// EdgeInstanceStatus 是自治节点上报到 Cloud EdgeNode.status 的实例观测摘要。
// 注意：不包含任何密码明文或密码哈希。
type EdgeInstanceStatus struct {
    Name           string         `json:"name"`           // 本机唯一实例标识
    DisplayName    string         `json:"displayName"`    // UI 展示的房间名称
    AppName        string         `json:"appName"`        // 与 core/v1 App metadata.name 一致
    AppDisplayName string         `json:"appDisplayName"` // 游戏展示名称
    Phase          InstancePhase  `json:"phase"`
    PlayersOnline  int            `json:"playersOnline"`
    MaxPlayers     int            `json:"maxPlayers"`
    Ports          []InstancePort `json:"ports"`
    RelayEnabled   bool           `json:"relayEnabled"`
    LobbyPublished bool           `json:"lobbyPublished"`
    LobbyTitle     string         `json:"lobbyTitle,omitempty"`
}

// InstanceStateRequest 对应 PUT .../edgenodes/{name}/state 的指令载荷。
type InstanceStateRequest struct {
    State       InstanceStateValue `json:"state"`                 // Running | Stopped | Restart
    OperationID string             `json:"operationId,omitempty"` // Restart 必填，用于客户端幂等去重
}

// LogOptions 对应 GET .../edgenodes/{name}/log 的增量日志查询选项（对齐 runtime.LogOptions）。
type LogOptions struct {
    RunID     int `json:"runId,omitempty"`
    Cursor    int `json:"cursor,omitempty"`
    TailLines int `json:"tailLines,omitempty"`
}

// LogResult 返回基于游标的增量日志切片。
type LogResult struct {
    RunID      int      `json:"runId"`
    NextCursor int      `json:"nextCursor"`
    Lines      []string `json:"lines"`
}

// BackupRequest / BackupResult 对应 POST .../edgenodes/{name}/backups。
type BackupRequest struct {
    OperationID string `json:"operationId"` // 必填，用于防重复打包与结果查询
}

type BackupResult struct {
    BackupID  string `json:"backupId"`
    SizeBytes int64  `json:"sizeBytes,omitempty"`
}

// EdgeRuntime 由 Desktop（原生多实例）和 Lite（Docker 实例）各自实现。
type EdgeRuntime interface {
    ListInstances(ctx context.Context) ([]EdgeInstanceStatus, error)
    UpdateInstanceState(ctx context.Context, name string, req InstanceStateRequest) error
    Logs(ctx context.Context, name string, opts LogOptions) (*LogResult, error)
    CreateBackup(ctx context.Context, name string, req BackupRequest) (*BackupResult, error)
}
```

### 3.3 `cloudbridge.Client` 核心能力边界

接口方法遵循 Kubernetes / `pkg/client` 资源动词规范（`Create / Get / List / Update / Patch / Delete / Run`）：

```go
type Client interface {
    // 1. 设备授权（iam.gamepanel.io/v1 DeviceAuthorization · RFC 8628）与租户权益
    CreateDeviceAuthorization(ctx context.Context, req DeviceAuthorizationRequest) (*DeviceAuthorization, error)
    GetDeviceAuthorization(ctx context.Context, name string) (*DeviceAuthorization, error)
    GetTenantEntitlement(ctx context.Context, tenant string) (*TenantEntitlement, error)

    // 2. 公网中继租约（独立数据面连接，V1 为单边出站中继）
    CreateRelayLease(ctx context.Context, req RelayLeaseRequest) (*RelayLease, error)
    RotateRelayLease(ctx context.Context, name string) (*RelayLease, error)
    DeleteRelayLease(ctx context.Context, name string) error

    // 3. 联机大厅（core.gamepanel.io/v1 LobbyRoom，不含游戏流量）
    UpdateLobbyRoom(ctx context.Context, name string, room *LobbyRoom) (*LobbyRoom, error)
    DeleteLobbyRoom(ctx context.Context, name string) error
    ListLobbyRooms(ctx context.Context, opts LobbyListOptions) ([]LobbyRoom, error)
    JoinLobbyRoom(ctx context.Context, name string, req LobbyJoinRequest) (*LobbyJoinResult, error)

    // 4. 好友（iam.gamepanel.io/v1 Friendship / FriendRequest）
    ListFriendships(ctx context.Context) ([]Friendship, error)
    DeleteFriendship(ctx context.Context, name string) error
    ListFriendRequests(ctx context.Context) ([]FriendRequest, error)
    CreateFriendRequest(ctx context.Context, req FriendRequestCreate) (*FriendRequest, error)
    PatchFriendRequest(ctx context.Context, name string, patch FriendRequestPatch) (*FriendRequest, error)

    // 5. 自治节点代理循环（需用户显式开启，阻塞运行至 ctx 取消或凭证撤销）
    RunEdgeAgent(ctx context.Context, cfg EdgeAgentConfig, rt EdgeRuntime) error
}
```

---

## 4. 公网联机中继与大厅安全边界

### 4.1 V1 选型：房主单边公网中继（预留后续 P2P）

```text
房主安装 Desktop → 启动本地房间 → 开启公网联机 → 复制公网地址 → 好友直接在游戏内加入
```

- **数据面完全独立**：中继服务独立承接 TCP / UDP 游戏流量、带宽限制、连接数限制与流量统计；**绝不经过 `apiserver` 或 `MQ`**，也不与 Edge 远程控制共用 WebSocket。
- **与现有 `Gateway` 的关系**：评估复用现有 `Gateway` 体系的公网地址池、端口池分配与流量指标上报；反向出站隧道终结能力在 P5 启动前单独验证，不假设现有单向转发驱动天然支持反向打洞。
- **支持范围清晰声明**：P5 按游戏协议逐一明确 TCP / UDP 支持范围（例如先验证 Minecraft TCP，再验证 UDP 专服如 Palworld / Valheim）。
- **低成本防泄露手段**：提供「一键轮换公网端口/地址」（`RotateRelayLease`），房主发现地址外泄时可立即作废旧端口映射并换新地址。
- **扩展性**：`pkg/cloudbridge/tunnel` 采用 `driver/providers` 结构，P7 阶段视中继带宽成本按需扩展 P2P / DERP 双端驱动。

### 4.2 公网直连与大厅密码的真实边界

对于标准 TCP / UDP 公网端口映射，**一旦外部玩家获得了公网 `host:port`，裸中继层无法仅凭 Cloud 大厅密码阻止其直接连入游戏**。因此必须诚实界定产品能力，避免制造伪安全感：

| 访问控制能力 | V1 定位 | 说明 |
|---|---|---|
| **公开联机（入大厅）** | 支持 | 房间展示在大厅，玩家按需获取公网地址 |
| **私密联机（不入大厅，仅分享地址）** | 支持 | 仅开公网中继不发布大厅，房主直接发给朋友，并支持随时换端口 |
| **大厅查看密码（Access Code）** | 支持（明确提示范围） | 仅在大厅**获取联机地址前**由 Cloud 校验；UI 明确提示“如需限制进服玩家，请同时启用游戏内白名单或密码” |
| **游戏原生密码 / 白名单** | 支持（随游戏提供） | 真正拦截未授权进服连接的首选手段，面板提供快捷开关与管理入口 |
| **GamePanel 账号级好友准入** | 后续（P7） | 需依托特定游戏协议鉴权插件或双端客户端隧道能力实现 |

- **密码存储规范**：大厅查看密码独立于 `EdgeInstanceStatus` 与 Edge 状态上报通道（绝不出现在普通实例列表、状态心跳和日志中），经 TLS 传输至 Cloud，服务端按 [OWASP Password Storage](https://cheatsheetseries.owasp.org/cheatsheets/Password_Storage_Cheat_Sheet.html) 仅存加盐慢哈希（Argon2id / bcrypt）。

### 4.3 Redis 大厅存储与筛选边界

- `lobbyrooms` 仅在 Redis 中以 TTL 存续（不写 PostgreSQL），房主心跳续期，掉线或停服自动过期清理。
- 心跳上报携带 `clientInstanceID` 与 `edgeUID` / `instanceName` 组合键，防止客户端崩溃重连产生重复僵尸房。
- **明确白名单筛选字段**：`GET /apis/core.gamepanel.io/v1/lobbyrooms` 仅承诺支持结构化白名单筛选（`appName`、`hasAccessCode`、`region`、`owner`、`keyword`）与分页，不硬套全量任意 K8s `fieldSelector` 语法。

---

## 5. Cloud 侧声明式 API 与安全模型

所有路由严格使用主仓 `/apis/{group}/v1/...` 根路径（对齐 [webservice.go](../../pkg/apiserver/runtime/webservice.go) 与 [requestinfo.go](../../pkg/apiserver/request/requestinfo.go)），严格遵守**单层子资源**规范与**扁平化 DTO 规则**（仅异步状态机资源保留 `.Spec` + `.Status`）。

### 5.1 设备授权（`iam.gamepanel.io/v1` · `deviceauthorizations`）

参照 [RFC 8628](https://www.rfc-editor.org/rfc/rfc8628.html) 实现，资源字段扁平化：

| 方法与路径 | 鉴权方式 | RBAC 资源 / Verb | 说明 |
|---|---|---|---|
| `POST /apis/iam.gamepanel.io/v1/deviceauthorizations` | 匿名白名单（限流） | `deviceauthorizations` / `create` | 发起设备授权，返回高熵不可猜测的 `metadata.name`（即 `deviceCode`）、短 `userCode`、`verificationUri` 与轮询 `interval` |
| `GET /apis/iam.gamepanel.io/v1/deviceauthorizations/{name}` | 匿名白名单（严格限流） | `deviceauthorizations` / `get` | 客户端按 `deviceCode` 轮询授权结果；审批通过后**单次消费**返回凭证并立即失效，遵循 `slow_down` 退避 |
| `PATCH /apis/iam.gamepanel.io/v1/deviceauthorizations/{name}` | 已登录用户 | `deviceauthorizations` / `patch` | 用户在浏览器中确认目标 `tenant` 与授权范围（用户登录或 EdgeNode 绑定），服务端强制绑定当前已登录确认者身份 |

- `POST` / `GET` 显式登记在 `PathAuthorizer` 白名单中，绝不使用短 `userCode` 作为路径 `{name}`。

### 5.2 权益与激活码（复用现有 `core.gamepanel.io/v1` · 零新增端点）

- 查询权益：`GET /apis/core.gamepanel.io/v1/tenants/{tenant}`（读取 `status.subscription` 与 `spec.quota`）；
- 兑换激活码：`POST /apis/core.gamepanel.io/v1/tenants/{tenant}/redeem`；
- 公网中继端口数、带宽上限与大厅发布配额一律由 Cloud 后端强制校验，客户端展示仅为 UI 提示。

### 5.3 联机大厅（`core.gamepanel.io/v1` · `lobbyrooms`）

| 方法与路径 | RBAC 资源 / Verb | 说明 |
|---|---|---|
| `GET /apis/core.gamepanel.io/v1/lobbyrooms` | `lobbyrooms` / `list` | 检索在线公开房间（白名单筛选字段 + 分页，不返回隐藏联机地址与密码哈希） |
| `GET /apis/core.gamepanel.io/v1/lobbyrooms/{name}` | `lobbyrooms` / `get` | 查看单个公开房间详情 |
| `PUT /apis/core.gamepanel.io/v1/lobbyrooms/{name}` | `lobbyrooms` / `update` | 声明或续期公开房间（纯 Redis TTL）；服务端强制校验 `ownerUser == caller` |
| `DELETE /apis/core.gamepanel.io/v1/lobbyrooms/{name}` | `lobbyrooms` / `delete` | 主动下线房间；服务端强制校验 `ownerUser == caller` |
| `POST /apis/core.gamepanel.io/v1/lobbyrooms/{name}/join` | `lobbyrooms/join` / `create` | 校验大厅查看密码（若有）与账号状态，返回可连接的公网地址或后续接入凭证 |

### 5.4 好友模型（`iam.gamepanel.io/v1` · 独立顶层资源）

为彻底避免 4 段嵌套路径与 `RequestInfoResolver` Verb 错配（`GET /users/{name}/friends` 会被解析为 `get` 且丢弃第 4 段参数），采用标准顶层扁平资源，由服务端强制按当前登录用户做归属过滤与操作校验：

| 方法与路径 | RBAC 资源 / Verb | 说明 |
|---|---|---|
| `GET /apis/iam.gamepanel.io/v1/friendships` | `friendships` / `list` | 列出当前用户的好友列表、在线状态与公开房间摘要 |
| `DELETE /apis/iam.gamepanel.io/v1/friendships/{name}` | `friendships` / `delete` | 解除好友关系（仅关系双方可操作） |
| `GET /apis/iam.gamepanel.io/v1/friendrequests` | `friendrequests` / `list` | 查看收到的/发出的好友申请 |
| `POST /apis/iam.gamepanel.io/v1/friendrequests` | `friendrequests` / `create` | 通过好友码发起好友申请 |
| `PATCH /apis/iam.gamepanel.io/v1/friendrequests/{name}` | `friendrequests` / `patch` | 接收方同意或忽略好友申请 |

### 5.5 租户级自治节点（`core.gamepanel.io/v1` · `tenants/{tenant}/edgenodes`）

`EdgeNode` 归属 `Tenant`（个人用户自动使用 Personal Tenant，团队/服主绑定到 Organization Tenant 即可按 `TenantRoleBinding` 协作管理），且保留 `.Spec` + `.Status`。

#### API 路径与细粒度 RBAC 拆分
远程控制不采用单一 `actions` 入口，而是对齐 `instances` 拆分为单层子资源，使现有 Casbin `TenantRoleBinding` 无需额外自定义鉴权即可精确区分查看、启停、读日志、备份与解绑权限：

| 方法与路径 | 调用方 | RBAC 资源 / Verb | 说明 |
|---|---|---|---|
| `GET /apis/core.gamepanel.io/v1/tenants/{tenant}/edgenodes` | 控制台 / 小程序 | `edgenodes` / `list` | 列出租户下绑定的 Desktop / Lite 设备 |
| `GET /apis/core.gamepanel.io/v1/tenants/{tenant}/edgenodes/{name}` | 控制台 / 小程序 | `edgenodes` / `get` | 查看设备状态、资源概况与房间摘要列表 |
| `DELETE /apis/core.gamepanel.io/v1/tenants/{tenant}/edgenodes/{name}` | 控制台 / 小程序 | `edgenodes` / `delete` | 解绑设备、撤销设备凭证并立即断开反向连接 |
| `PUT /apis/core.gamepanel.io/v1/tenants/{tenant}/edgenodes/{name}/status` | Edge 设备 | `edgenodes/status` / `update` | 设备上报在线状态、开关能力与 `[]EdgeInstanceStatus` |
| `GET /apis/core.gamepanel.io/v1/tenants/{tenant}/edgenodes/{name}/tunnel` | Edge 设备 | `edgenodes/tunnel` / `get` | 设备主动发起的 WebSocket 反向控制长连接 |
| `PUT /apis/core.gamepanel.io/v1/tenants/{tenant}/edgenodes/{name}/state` | 控制台 / 小程序 | `edgenodes/state` / `update` | 远程更新指定 `instanceName` 运行态（`Running / Stopped / Restart`，重启携带 `operationId`） |
| `GET /apis/core.gamepanel.io/v1/tenants/{tenant}/edgenodes/{name}/log` | 控制台 / 小程序 | `edgenodes/log` / `get` | 按需读取指定 `instanceName` 的增量日志 |
| `POST /apis/core.gamepanel.io/v1/tenants/{tenant}/edgenodes/{name}/backups` | 控制台 / 小程序 | `edgenodes/backups` / `create` | 触发指定 `instanceName` 创建本地备份（携带 `operationId`） |

#### 设备端三个独立开关（本地主权优先）
客户端本地强制维护三个互不耦合的授权开关：
1. **允许发布到联机大厅**
2. **允许公网联机（出站中继）**
3. **允许云端远程管理（Edge 反向控制隧道）**

用户可仅开启「公网联机」而彻底关闭「云端远程管理」；关闭远程管理后客户端立即断开 `tunnel` 并拒绝任何远程指令。

#### 独立设备身份（`SubjectKindEdgeNode`）与凭证生命周期
绝不复用用户全权 Session Token 给 EdgeNode 常驻，也不复用 `SubjectKindNode`（避免与 `NodeRestriction` 混淆）：

```text
设备发起绑定（Device Flow）
  ↓
浏览器登录并确认目标 Tenant 与设备名称
  ↓
Cloud 创建 EdgeNode（生成全局唯一 edgeUID），签发 SubjectKindEdgeNode 专用凭证
  ↓
设备使用凭证上报 status 并建立 tunnel
  ↓
支持凭证轮换（仿照 RotateNode / RotateGateway）
  ↓
解绑或撤销 → 写入撤销水位线 + 主动关闭现有 WebSocket 连接
```

- **身份绑定铁律**：`SubjectKindEdgeNode` 令牌的 Claims 必须同时绑定 **`tenant` + `edgeName` + `edgeUID`**；同名 `EdgeNode` 删除后重建会获得新的 `edgeUID`，旧凭证自动失效。
- **强制隔离检查**：在 `RBACAuthorizer` 中新增与 `nodeRestriction` 独立的 `edgeNodeRestriction`，将 `SubjectKindEdgeNode` 权限硬性锁死在自身的 `tenants/{tenant}/edgenodes/{name}/status` 与 `.../tunnel`，禁止访问任何其他租户、用户、托管节点或云端实例。WebSocket 鉴权与撤销遵循 [OWASP WebSocket Security](https://cheatsheetseries.owasp.org/cheatsheets/WebSocket_Security_Cheat_Sheet.html)。

### 5.6 反向控制通道的多副本路由与可靠性

现有 `pkg/infra/mq.Interface` 仅提供异步 `Publish / Subscribe`，不能直接当作同步 RPC 使用。设计反向控制执行模型时遵循以下边界：

1. **连接归属与代次（Epoch）**：设备建连 `tunnel` 时，服务端在 Redis 记录 `edgeUID -> {apiserverID, connectionEpoch, connectedAt}`（TTL 心跳续期）。设备断线重连会递增 `connectionEpoch`，旧连接立即关闭且不得再执行任何新指令。
2. **按操作语义区分幂等策略**：
   - **启动 / 停止**（`state`）：表达目标状态，允许安全幂等重试；
   - **重启 / 创建备份**（`state: restart`、`backups`）：必须携带唯一 `operationId`，客户端本地记录已完成/进行中的 `operationId` 去重，防止响应丢包后重试导致房间重复重启或重复打包，并支持按 `operationId` 查询结果；
   - **日志读取**（`log`）：按需建立短时请求或独立游标拉取，不阻塞状态心跳。
3. **多副本跨节点投递**：当控制请求落到非持有该设备 WS 的 `apiserver` 副本时，通过 Redis 记录的 `apiserverID` 定向路由（经内部短超时 RPC 或按 `apiserverID` 分主题的 MQ 通道转发 + 独立回执通道），V1 实现最小必要可靠投递，不额外构建重型分布式任务平台。

---

## 6. 分阶段实施路线（P0 – P7）

优先确保 **GamePanel Desktop 完全离线可用**，再逐步叠加 Cloud 联机与跨端生态能力：

| 阶段 | 核心范围 | 阶段验收目标 |
|---|---|---|
| **P0** | 架构文档修订（本文档） | 锁定多实例模型、数据隔离、API 路径、权限与安全边界 |
| **P1** | Desktop 多实例核心：SQLite 迁移、三层目录隔离、多端口与冲突预检、独立进程状态机与实例级锁 | 同一台电脑上两个 Paper 房间同时稳定运行、互不干扰 |
| **P2** | 游戏库持久化、自动识别、存档导入、多房间备份/恢复、限定目录的文件管理与配置编辑 | 用户完全离线即可独立完成日常开服与运维 |
| **P3** | Desktop UI 全量接入真实本地后端、消除 Mock、多游戏适配与 Windows 实机安装包验证 | Windows 用户安装后无需配置即可直接使用 |
| **P4** | 独立 `pkg/cloudbridge` 子 Module、`deviceauthorizations`、租户级 `edgenodes` 与 `SubjectKindEdgeNode` 认证 | Desktop / Lite 可选绑定到 Cloud 账号与租户 |
| **P5** | 单边公网中继服务（TCP/UDP）、公网地址分配、一键换端口与权益校验 | 好友无需安装任何客户端，在游戏内直接输入公网地址加入 |
| **P6** | Redis `lobbyrooms`、顶层 `friendships` / `friendrequests`、Edge 远程控制与云备份迁移 | 完成三端联机大厅、好友与跨端统一管理闭环 |
| **P7** | P2P / DERP 双端穿透扩展、更多游戏协议级准入能力 | 依据线上中继带宽与成本按需演进 |

### P1 必须通过的 9 条硬性验收场景

1. 同一款游戏（Paper）创建两个独立房间，各自拥有独立的运行目录与配置；
2. 两个房间配置不同端口后可同时启动并稳定进入 `Running`；
3. 两个房间配置相同端口（含外部进程占用或 `Starting/Stopping` 状态）时，拦截启动并给出明确冲突提示与推荐端口选项，不静默修改配置；
4. 禁止两个房间同时写入同一份存档目录（包含运行中与备份/恢复任务冲突检测）；
5. 停止、重启或异常退出一个房间，完全不影响另一个运行中的房间；
6. 不同房间的控制台输入、命令历史与增量日志流严格隔离；
7. 一个房间正在执行停服与大体积备份时，其他房间的控制台、启停与主窗口仍可流畅操作；
8. 重启 Desktop 后，全部房间配置、安装记录与历史备份（含房间归属）完整保留，且启动前重新复核目录完整性；
9. 原有单实例（`id = 1`）的 `state.db` 与旧 `backups` 表能够无损自动升级并保留既有数据。
