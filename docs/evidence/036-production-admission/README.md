# Issue #36 Production Admission Evidence Package

本目录归档 Issue `#36`（`[P1] 建立生产发布、隔离、容量与恢复准入证据`）在真实 Linux Docker 宿主机上的隔离实机准入报告、原始结构化审计 JSON，以及生产部署/回滚配套基线。

## 1. Deliverables Summary

| Artifact | Purpose | Path |
| --- | --- | --- |
| Production Compose Overlay | Hardened release overlay (pinned tags/digests, mandatory secrets, TLS loopback bindings, `sslmode=require`, `dev-only` profile) | [docker-compose.prod.yaml](../../../deploy/production/docker-compose.prod.yaml) |
| Release & Rollback Runbook | Pre-flight, non-disruptive rolling upgrade, rollback, S3 restore SOP, and single-host vs HA boundary | [production-release-and-rollback.md](../../runbooks/production-release-and-rollback.md) |
| Isolated Acceptance Harness | Real Linux Docker acceptance supervisor & SeaweedFS S3 fixture | [run.py](../../../tests/acceptance/run.py) |
| Acceptance Scenarios | Real cgroup v2, TCP/UDP ports, hostpath ticket quota, RBAC/`NodeRestriction`/ticket isolation, quota denial, S3 backup/restore, audit/metering/HMAC webhook, crash/contention recovery | [scenarios.py](../../../tests/acceptance/scenarios.py) |
| Latest Acceptance Report | Redacted human-readable & machine-readable evidence bundle | [report.md](./latest-run/report.md) · [report.json](./latest-run/report.json) · [supervisor.json](./latest-run/supervisor.json) |
| XFS & CoW Acceptance Harness | Isolated Linux loopback XFS (`reflink=1,prjquota`) + `FICLONE` CoW supervisor & 17-check suite | [run_xfs.py](../../../tests/acceptance/run_xfs.py) · [xfs_scenarios.py](../../../tests/acceptance/xfs_scenarios.py) |
| Latest XFS & CoW Report | Redacted Linux 6.8 XFS `pquota`, project-ID pool reclamation & `FICLONE` benchmark bundle | [report.md](./latest-xfs-run/report.md) · [report.json](./latest-xfs-run/report.json) · [supervisor.json](./latest-xfs-run/supervisor.json) |

> 相关实机联机证据（Issue `#398`）：已于基础提交 `10692c21` 完成真实 Steam 客户端连接 `terraria-88` 实机联机并归档。本轮 `#36` 在 `um773` 基于 `b509cdf8` 执行全程隔离，验证完成后 `studio-alpha/terraria-88` 保持 `phase: Running`、`startedAt: 2026-11-14T04:54:44.429906Z` 未中断，既有 176 个容器未受影响。

## 2. Target Host & Build Identity (`smartcat-um773-se`)

| Field | Observed Value |
| --- | --- |
| Run ID | `rc-20261115T084926-3221715d76a3` |
| Started At (UTC) | `2026-11-15T00:49:51Z` |
| Duration | `145.485s` (`elapsed_seconds: 128.842s`) |
| Base Git Revision | `b509cdf815e7b270d52c8efe3ff4b43ba6b16656` (working tree includes `testpg` `TestMain` leak fixes, `.gp-*` reserved direct-file guard, `complete_upload_backup` CAS race fix & `DirectUpload`/mapped-restore acceptance coverage) |
| Hostname / Kernel | `smartcat-um773-se` / `Linux-6.8.0-147-generic-x86_64-with-glibc2.39` (`x86_64`) |
| Docker Engine | `28.1.1` (`overlay2`, `CgroupVersion: 2`, `CgroupDriver: systemd`, `NCPU: 16`, `MemTotal: 31266156544`) |
| Root Filesystem | `ext4 rw,relatime,errors=remount-ro` |
| Pre-existing Running Containers | `176` (untouched; post-run `/tmp/gamepanel-docker-acceptance/rc-*` and `gpc-rc-*` containers removed) |
| `apiserver` SHA-256 | `3398718113f11163957de670b640897929041ba966cdda91c627230f622ba613` |
| `controller-manager` SHA-256 | `c8ad8fb0ca87b8a5c7f1c34e3a12cca103f93d45622bd101988ad3a9491a45b5` |
| `node-agent` SHA-256 | `993d4bfdaaad42c3ab7918077801a49a4ef6d4596da0476790bfe0a852f08308` |
| `run.py` SHA-256 | `36f9ba7337414c28d0bdb1a00cbf930fd6ea4df07d3c661acdbde7cfabe3bb7f` |
| `scenarios.py` SHA-256 | `932dbdf553b9f8acfa2f5f0b8ae6878ba61432da322f3830792102a8e18b2ea9` |

## 3. Admission Verification Summary (`92 passed, 0 failed, 0 blocked`)

| Pillar | Verified Assertions | Key Observed Evidence |
| --- | --- | --- |
| Lifecycle, cgroup v2 & TCP/UDP Ports | `bootstrap.*`, `create.*`, `state.*`, `resize.*` | cgroup v2 `cpu.max="25000 100000"`, `memory.max="67108864"`, loopback TCP/UDP echo (`27092/tcp`, `27076/udp`, plus multi-published `44117/tcp`, `50655/tcp` onto target `8080/tcp`), Stopped preserves container ID & ports |
| Storage & Ticket Hard Quota | `disk.file_ticket_hard_quota_32Mi`, `disk.shrink_*`, `disk.restore_32Mi.*` | `hostpath` `FileTicket` enforces HTTP `413` on `33555456 > 33554432` bytes (`32Mi`); 20Mi file (`20971520` bytes) withholds `16Mi` shrink until unlink reclaim, then restores `32Mi` |
| Multi-Tenant RBAC, `NodeRestriction` & File Tickets | `security.tenant_rbac_isolation`, `security.node_restriction_isolation`, `security.file_ticket_isolation` | Member sees only own personal + bound tenant (`tenant_b` hidden/403), write/delete/node-mint `403`; rogue node `403` on other node/unscheduled instance/IAM users; missing/tampered file ticket `401`, wrong method `403`, API traversal `400`, direct ticket traversal `403` |
| Capacity Admission & Ledger Conservation | `capacity.quota_overcommit_denied`, `capacity.quota_denial_conservation` | Over-CPU (`2` > finite budget `1`) instance stays `PendingQuota` (`approvedRevision: 0`), zero container, zero account mutation |
| S3 Backup, DirectUpload `.zip` & Mapped Restore | `recovery.s3_*`, `recovery.backup_delete_*`, `recovery.direct_upload_*`, `recovery.backup_inspect_*`, `recovery.mapped_restore_*`, `recovery.oversize_*` | SeaweedFS 4.53 S3 native `.tar.gz` (`862` bytes, SHA-256 `22b078da845779c701a09d172399a58d7a6b8bdadddf140c706afdc95c89225c`), `backup_rto_ms=561.8`, `restore_rto_ms=21095.9`, `expected_bytes=262144`, `restored_bytes=262144`, `sha256_match=true`, `rpo_bytes_lost=0`; `DirectUpload` `.zip` (`671` bytes, `upload_rto_ms=330.1`, quota settles `4767 -> 671`), `inspect_backup` (`archiveFormat="zip"`, `fileCount=2`, `.gp-*` stripped), mapped `replaceTarget` restore (`mapped_rto_ms=21051.0`, `.gp-*` restore/read `400`), oversize upload fail-closed S3 object cleanup (`existed_after=false`, deleted download `409`) & full quota refund (`0/0`) |
| Three-Plane Separation | `separation.audit_and_metering_exports`, `separation.signed_webhook_notification` | 57 control-plane audit events; metering CloudEvents (`200`, 1 item) & Lago (`200`, 1 item); signed alert webhook delivered (`body_bytes=1198`, `hmac_verified=true`) |
| Crash, Contention & Final Cleanup | `restart.*`, `interruption.*`, `ports.*`, `cleanup.*` | `apiserver` / `postgres` / `controller` / `agent` restart & SIGKILL recovery preserves original UIDs, zero orphan containers/workdirs, `cleanup.passed=true`, final ledger conservation `0/0` |

### 3.1 Linux XFS Project Quota & `FICLONE` CoW Verification (`17 passed, 0 failed, 0 blocked`)

Run `rc-20261115T151139-c2cbff07fb56` on `smartcat-um773-se` (`duration_seconds: 93.444s`, isolated `12 GiB` loopback `mkfs.xfs -m reflink=1,crc=1` mounted with `-o prjquota`, base revision `b595fb1fbd892fd7ce24a7ad725e9611daa709e3` + PR `#929` XFS/CoW changes; see [latest-xfs-run/report.md](./latest-xfs-run/report.md) and [latest-xfs-run/report.json](./latest-xfs-run/report.json)):

| Pillar | Verified Assertions | Key Observed Evidence |
| --- | --- | --- |
| Mount, Hard Kernel Cap & File Ticket `507`/`413` | `xfs.mount_and_provider_ready`, `xfs.kernel_edquot_and_full_quota_stable` | `xfs_quota` `Accounting: ON` / `Enforcement: ON`; `bhard=33554432` (`32Mi`) caps in-container write at exact `33554432` bytes (`errno 28` `ENOSPC`), `phase=Running`, `FileTicket` returns `507` at full quota and `413` on oversize upload |
| Bounded Project-ID Pool & Delete Reclamation | `xfs.project_pool_exhaustion_fail_closed`, `xfs.delete_reclaims_kernel_quota_and_pool`, `xfs.reclaimed_project_id_reused` | Pool `[20001..20002]` fails closed on 3rd instance (`no free XFS project IDs available in range [20001..20002]`); deletion clears kernel limits (`hard=0, used=0`) and `.volume-quotas/<mountHash>.json`, and subsequent instance reuses project ID `20002` |
| XFS Disk-Charge Shrink Gating & Ledger Conservation | `xfs.shrink_withheld_while_charged_above_target`, `xfs.shrink_settled_on_disk_after_reclaim`, `xfs.shrink_account_conservation` | `32Mi -> 16Mi` shrink withheld while `20971520` bytes (`20Mi`) charged (`xfs_hard_bytes=33554432`, `early_settles=[]`), settles to `xfs_hard_bytes=16777216` after unlink reclaim with full quota/node ledger conservation (`50331648` allocated storage) |
| `FICLONE` Shared Extents, Isolation & `16 x 64Mi` Benchmark | `cow.blobcache_to_workspaces_shared_extents`, `cow.mutation_isolated_from_cache_and_peer`, `cow.require_reflink_fail_closed_on_ext4`, `bench.16x64Mi_ficlone_vs_copy` | `filefrag -v` confirms `shared` physical extents (`1589272..1594391`) across `.blob-cache` and 2 workspaces; mutating one workspace splits only `0..255` and keeps `.blob-cache` and peer SHA-256 unchanged; `RequireReflink=true` fails closed on `ext4`; `16 x 64 MiB` (`1073741824` bytes) benchmark measures `FICLONE` `195.59 ms` (`5.11 GiB/s`, `0 B` physical delta) vs full copy `8958.39 ms` (`0.11 GiB/s`, `1073741824 B` physical delta) — `45.8x` speedup |
| Containerized `alpine:3.22` `xfs_quota` & Cleanup | `xfs.alpine322_container_xfs_quota_sys_admin`, `cleanup.*` | `alpine:3.22` (`xfsprogs` + `xfsprogs-extra`) with `--cap-add SYS_ADMIN` and backing block `--device /dev/loop40` executes `xfs_quota` (`exit_code: 0`); final cleanup & ledger conservation `passed=true`, `17/17` passed |

## 4. Measured Step Latencies (`latencies` in `report.json`)

- **Max Phase Duration (`max_duration_ms`)**: `23403.4 ms` (`recovery.direct_upload_backup_restore`)
- **P95 Phase Duration (`p95_duration_ms`)**: `22812.9 ms` (`recovery.s3_backup_restore`)

| Phase | Duration (ms) | Phase | Duration (ms) |
| --- | ---: | --- | ---: |
| `create.cgroup_probe` | `2031.0` | `restart.postgres` | `1611.4` |
| `create.echo_probe` | `1266.4` | `security.isolation` | `1088.6` |
| `create.write_markers` | `247.2` | `capacity.quota_denial` | `3057.3` |
| `create.ledger_probe` | `98.6` | `recovery.s3_backup_restore` | `22812.9` |
| `create.core` | `4511.8` | `recovery.direct_upload_backup_restore` | `23403.4` |
| `state.stop_start` | `12377.4` | `separation.planes` | `550.2` |
| `resize.running_grow` | `3230.8` | `interruption.controller` | `5534.1` |
| `resize.running_shrink` | `4814.8` | `ports.contention_recovery` | `6410.6` |
| `resize.stopped_case` | `18348.1` | `interruption.agent_delete` | `2769.1` |
| `disk.negative_case` | `11045.2` | `ports.optional_duplicate_target` | `4189.4` |
| `restart.apiserver` | `2101.9` | — | — |

## 5. Additional Local Quality Gates

- `docker compose -f docker-compose.yaml -f deploy/production/docker-compose.prod.yaml config >/dev/null`: passed (`exit 0` with required production variables populated; fail-closed on missing `GP_IMAGE_TAG` / secrets).
- `PRE_PR_ALL=1 make pre-pr`: passed (`exit 0` — `verify-gofmt.sh`, `verify-govet.sh`, `verify-imports.sh`, `verify-rules.sh`, `verify-golangci-lint.sh` `0 issues`, full Go backend test suite, `eslint --max-warnings=0`, `tsc --noEmit`).
- Remote GitHub Actions CI remains manual-only (`workflow_dispatch`, tracked in `#176`).

## 6. Known Boundaries & Non-Goals

1. **`ext4` (`hostpath`) vs `XFS pquota` (`xfs-project-quota`)**: Root `/` on `smartcat-um773-se` is `ext4`, covered by `./latest-run/` (`hostpath` `FileTicket` HTTP `413` + controller/agent storage shrink reclaim gating). Real Linux 6.8 kernel `XFS` (`reflink=1,prjquota`), `FICLONE` CoW materialization, project-ID pool reclamation, and containerized `alpine:3.22` `xfs_quota` (`--cap-add SYS_ADMIN` + backing `--device`) are verified in `./latest-xfs-run/` via isolated loopback XFS (`run_xfs.py`).
2. **Single-Host / LAN Production vs Multi-Node HA**: [docker-compose.prod.yaml](../../../deploy/production/docker-compose.prod.yaml) and [production-release-and-rollback.md](../../runbooks/production-release-and-rollback.md) cover single-host or LAN multi-node deployments with external/managed TLS termination, PostgreSQL, Redis, and S3. Multi-region active-active failover, Anycast L4 load balancing, and zero-downtime live container migration remain outside V1 scope.
