# GamePanel Cloud 生产发布、隔离与回滚运维手册

本手册对应 V1 声明式架构的生产准入规范（见 [docker-compose.prod.yaml](../../deploy/production/docker-compose.prod.yaml) 与 [036 准入证据目录](../evidence/036-production-admission/README.md)）。

## 1. 三平面网络与凭证隔离模型

1. **控制平面（apiserver / controller-manager / registry-worker / web / PostgreSQL / Redis / NATS）**：
   - `postgres`、`redis`、`nats`、`prometheus`、`victorialogs` 在生产覆盖文件中均清空宿主端口映射（`ports: !reset []`），仅允许内网容器网络或受管专线可达；单机开发存储 `seaweedfs`、`seaweedfs-admin` 与 `minio` 均归入 `profiles: ["dev-only"]`，默认不会随生产栈拉起（且解除 `registry-worker` 对内置 `seaweedfs` 的启动依赖）。
   - `GP_S3_ENDPOINT` 与 `GP_S3_PUBLIC_ENDPOINT` 在生产环境须指向外部高可用 S3 或独立 3 节点 SeaweedFS 集群（参考 [SeaweedFS 部署说明](../../deploy/seaweedfs/README.md)）；若单机测试床显式通过 `--profile dev-only` 启用内置 `seaweedfs`，须同时挂载与 `GP_S3_ACCESS_KEY`/`GP_S3_SECRET_KEY` 匹配的 `/etc/seaweedfs/s3.json` 凭证。
   - `web`（`127.0.0.1:3000`）与 `apiserver`（`127.0.0.1:8080`）仅绑定环回口，公网入口须经 Nginx/Caddy/LB 终止 HTTPS/TLS 与 WSS。
   - 严禁在生产环境使用 `:latest` 镜像标签或默认口令；镜像必须固定 `GP_IMAGE_TAG`（不可变发布版本或 SHA256 digest），密钥由外部 Secret/`.env`（权限 `0600`）注入且全部设置必填校验，日志统一输出 JSON（`GP_LOG_FORMAT=json`），数据库连接默认要求加密（`GP_DB_SSLMODE=require`，单机回环测试按需显式覆盖）。
2. **节点数据面（node-agent / `.blob-cache` / `FileTicket`）**：
   - 节点注册后仅使用每节点独立签发并绑定在 `NodeRestriction` 隔离范围的节点会话凭证（`system:nodes`）；`apiserver` 拒绝普通用户签发 `kind: "Node"` 会话，并拒绝节点越权修改其他 `Node` 或未调度到自身的 `Instance` 及 `/users` 等 IAM 资源。
   - 宿主文件直传与下载统一经 `POST .../instances/{name}/files` 签发短期 HMAC-SHA256 `FileTicket`（严格绑定 `instanceUID`、`nodeUID`、`attemptID`、`epoch`、`approvedRevision`、`action`、`path`、`maxBytes`）；篡改签名、缺失票据（HTTP `401`）、方法或路径越权（HTTP `403`）、超额上传（HTTP `413`）均在节点侧直接拦截。
   - `gp-<instanceUID>` 游戏容器业务端口仅暴露已调度的宿主机端口范围（游戏流量平面），与控制面端口及 Docker Socket 隔离。
3. **存储配额与 CoW 执行边界**：
   - 默认 `hostpath` 驱动通过 `FileTicket MaxBytes`（`413`）与 `.quota/<uid>.json` 目录计量校验保证超限上传拒收与“未释放磁盘至目标容量前禁止 `SettleDecrease` 缩容结算”。
   - 若生产节点需要内核级容器内硬配额隔离（Linux XFS project quota 触发 `ENOSPC`/`EDQUOT` 拦截）与 zero-copy `FICLONE` CoW 实例化，须按以下方式准备 Linux XFS 宿主机与工作负载 `RuntimeClass`：
     1. 使用 `mkfs.xfs -m reflink=1,crc=1 <dev>` 格式化数据分区，并以 `-o prjquota`（或 `pquota`）直接挂载到 `GP_AGENT_WORK_DIR`（默认 `/var/lib/gamepanel/instances`），使 `.blob-cache` 与 `instances/<uid>` 处于同一 XFS 文件系统，避免跨设备降级触发 `requireReflink` Fail-Closed 拒绝。
     2. 若 `node-agent` 运行于容器内，镜像已内置 Alpine `xfsprogs` + `xfsprogs-extra`（`/usr/sbin/xfs_quota`），须同时为容器配置 `cap_add: ["SYS_ADMIN"]` 并映射 XFS 数据分区块设备（如 `devices: ["/dev/<xfs-dev>:/dev/<xfs-dev>"]`），否则容器内 `xfs_quota`/`quotactl` 会因缺少设备节点报 `No such device or address`。
     3. 在 `RuntimeClass.parameters` 配置 `storageQuotaProvider: "xfs-project-quota"`、`storageQuotaMount`（与宿主机挂载点一致）、`storageQuotaProjectIDMin` 与 `storageQuotaProjectIDMax`（保留 31-bit 正整数 project ID 区间）。启用 `xfs-project-quota` 时，工作区物化自动开启 `requireReflink` 严格 `FICLONE` CoW；实例销毁时 `node-agent` 在移除 `instances/<uid>` 后自动执行 `syncfs` + `xfs_quota limit -p bsoft=0 bhard=0` 并归还 project ID 池；直传文件命中内核配额返回 HTTP `507 Insufficient Storage`。

## 2. 发布前准入检查清单

1. **代码与构建门禁**：在待发布提交上执行 `PRE_PR_ALL=1 make pre-pr`，确认 Go 单元测试、静态规则校验与 Web 类型检查全部通过。
2. **隔离真 Docker 与 XFS/CoW 准入验证**：在目标 Linux Docker 主机运行：
   ```bash
   python3 tests/acceptance/run.py --host <host>
   python3 tests/acceptance/run_xfs.py --host <host>
   ```
   分别验证资源账本守恒、多租户 RBAC 隔离、`NodeRestriction`、`FileTicket` 越权拦截、超额配额拦截（`PendingQuota`）、S3 备份恢复零丢数、审计/计费/签名 Webhook 分离，以及真实 Linux XFS (`reflink=1,prjquota`) 硬配额拦截、删除回收与 `FICLONE` 共享 extent 均全部 `passed` 且无残留。
3. **编排配置校核**：
   ```bash
   docker compose -f docker-compose.yaml -f deploy/production/docker-compose.prod.yaml config >/dev/null
   ```
4. **发布前状态保护**：
   - 使用 `pg_dump` 完成控制面 PostgreSQL 快照备份并确认 S3/SeaweedFS 健康（三节点集群部署参见 [SeaweedFS 部署说明](../../deploy/seaweedfs/README.md)）。
   - 记录当前在线 `Instance` 与容器清单（严禁对在线运行中的游戏实例执行 `docker compose down` 或清库）。

## 3. 滚动发布流程（不停服现有游戏实例）

按照“依赖无破坏前向兼容，先控后边、分组件探活”的顺序滚动更新：

1. 校验 `.env` 与目标 `GP_IMAGE_TAG` 后拉取不可变镜像：
   ```bash
   docker compose -f docker-compose.yaml -f deploy/production/docker-compose.prod.yaml pull apiserver controller-manager registry-worker node-agent web
   ```
2. 确认底层状态服务（`postgres`、`redis`、`nats`）及外部 S3 / SeaweedFS 集群就绪，避免非必要重建有状态存储容器。
3. 按序重建无状态与边缘组件并逐个等待就绪探针：
   - `apiserver`：等待 `GET /readyz` 返回 HTTP `200`（PostgreSQL、Redis、NATS 全链路连通）；
   - `controller-manager`：等待 `GET /readyz` 返回 HTTP `200`；
   - `registry-worker`：等待 `GET /readyz` 返回 HTTP `200`；
   - `node-agent`：重启仅重连 `/livez` 与心跳，不主动销毁或重启标签匹配且 `approvedRevision` 未变更的现有运行态容器（如已有游戏服容器）；
   - `web`：等待 `GET /readyz` 返回 HTTP `200`。
4. 核对现存游戏实例 `status.phase == Running` 与容器 `startedAt` 未意外重置，并抽查控制面新签发一次心跳、审计事件列表及监控指标页正常。

## 4. 回滚 SOP 与故障恢复

1. **软件版本回滚**：
   - 将 `GP_IMAGE_TAG` 改回上一已验证稳定版本，执行：
     ```bash
     docker compose -f docker-compose.yaml -f deploy/production/docker-compose.prod.yaml up -d --no-build --no-deps apiserver controller-manager registry-worker node-agent web
     ```
   - 所有数据库表结构变更遵循前向兼容原则（禁止在未确认旧版本下线前删列或改字段语义），确保控制面可安全降级且不破坏现网游戏容器。
2. **实例级存档恢复（RPO/RTO 验证路径）**：
   - 控制面或游戏世界损坏时，通过 `POST /apis/core.gamepanel.io/v1/tenants/{tenant}/instances/{name}/files` 提交 `{"action":"restore","path":"<backupPath>"}`，由 `controller-manager` 签发预签名 S3 读取并通知 `node-agent` 流式还原、保持相同 `UID/allocationID/attemptID` 完成重启生效。
   - 恢复后核对 `status.backups[].lastRestoreResult == "Succeeded"` 与业务端口连通性。
3. **控制面数据库恢复**：
   - 先停写 `apiserver` 与 `controller-manager`，使用发布前 `pg_dump` 快照恢复 PostgreSQL 后按第 3 节顺序拉起控制面组件；恢复后 `controller-manager` 将根据数据库持久化记录与 `node-agent` 心跳/容器标签重新收敛实际状态。

## 5. 现有测试床与多节点高可用边界说明

| 维度 | `um773` 单机 LAN 准入环境（本次实测） | 多节点高可用生产目标态 |
| --- | --- | --- |
| 运行形态 | 单节点（`x86_64` / Ubuntu / Docker Desktop/Engine / `ext4`），`apiserver`/`controller-manager`/`node-agent` 与独立隔离依赖容器 | 多计算节点分担负载 + 控制面双活冗余 + 3 节点 SeaweedFS S3 集群（参考 [deploy/seaweedfs/README.md](../../deploy/seaweedfs/README.md)） |
| 文件系统与存储配额 | 默认 `ext4` + `hostpath`（`92/92 passed`：`FileTicket MaxBytes` `413` + 缩容前磁盘校验）；同机隔离 loopback `XFS (reflink=1,prjquota)` + `xfs-project-quota` 实测全部通过（`17/17 passed`：容器内 `ENOSPC` 硬限停于 `32 MiB`、满额写入 `507`、删除回收并复用 project ID、`filefrag` 共享 extent；`16 x 64 MiB` `FICLONE` 耗时 `195.59 ms` / 物理增量 `0 B` vs 全量拷贝 `8958.39 ms` / `1 GiB`，加速 `45.8x`） | 生产计算节点使用 `XFS (reflink=1,crc=1)` 并以 `-o prjquota` 挂载工作目录，启用 `xfs-project-quota` 与自动 `requireReflink` `FICLONE` CoW（容器化 `node-agent` 需额外配置 `cap_add: ["SYS_ADMIN"]` 与 XFS 块设备映射） |
| 公网与 TLS 入口 | Tailscale 专线 / 回环口调试 | 外置 TLS 终止反向代理 + KMS/Vault 密钥注入 + 独立外部托管 PostgreSQL HA / Redis Sentinel |
