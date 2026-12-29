"use client";

import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import {
  ArrowDown,
  ArrowLeft,
  Check,
  Copy,
  Laptop,
  Server,
  Unlink,
} from "lucide-react";
import {
  BackupIcon,
  LogIcon,
  RefreshIcon,
  RestartIcon,
  StartIcon,
  StopIcon,
} from "../../../../../components/console/icons";
import { useConsole } from "../../../../ConsoleProvider";
import { formatBytes, isSameDisplayIdentifier, relativeTime } from "../../../../lib/format";
import { tenantRoute } from "../../../../lib/routes";
import { errorMessage } from "../../../../lib/session";
import { formatBackupDisplayName } from "../../../../../components/console/servers/backupUtils";
import {
  CapabilityDot,
  edgeCapabilities,
  isEdgeOnline,
  platformLabel,
} from "../../../../../components/console/devices/shared";
import type {
  EdgeInstanceStatus,
  EdgeNodeBackupResult,
  EdgeNodeItem,
  EdgeNodeLogResult,
  RelayLeaseItem,
} from "../../../../lib/types";
import {
  Button,
  Card,
  ConfirmDialog,
  CopyButton,
  EmptyState,
  IconButton,
  LinkButton,
  ListSurface,
  Modal,
  Mono,
  MoreMenu,
  Skeleton,
  StatusPill,
} from "../../../../../components/console/ui";
import { useWebI18n } from "@/app/lib/i18n";

type PendingEdgeStateOp = {
  state: "Running" | "Stopped" | "Restart";
  startedAt: number;
  sawTransition: boolean;
};

const PENDING_OP_TTL_MS = 45_000;
const RESTART_QUIET_SETTLE_MS = 18_000;

export default function DeviceDetailPage() {
  const { t, tf } = useWebI18n();
  const params = useParams<{ name: string }>();
  const router = useRouter();
  const deviceName = decodeURIComponent(params?.name || "");
  const { tenant, apiFetch, toast, canManageTenant } = useConsole();
  const tenantCoreBase = `/apis/core.gamepanel.io/v1/tenants/${encodeURIComponent(tenant)}`;

  const [edge, setEdge] = useState<EdgeNodeItem | null>(null);
  const [relays, setRelays] = useState<RelayLeaseItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [notFound, setNotFound] = useState(false);

  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [pendingOps, setPendingOps] = useState<Record<string, PendingEdgeStateOp>>({});
  const [unbindOpen, setUnbindOpen] = useState(false);
  const [backupTarget, setBackupTarget] = useState<EdgeInstanceStatus | null>(null);

  const [logInstance, setLogInstance] = useState<EdgeInstanceStatus | null>(null);
  const [logData, setLogData] = useState<EdgeNodeLogResult | null>(null);
  const [logLoading, setLogLoading] = useState(false);
  const [logAutoRefresh, setLogAutoRefresh] = useState(true);
  const [logCopied, setLogCopied] = useState(false);
  const [logFollowBottom, setLogFollowBottom] = useState(true);
  const logRef = useRef<HTMLPreElement>(null);

  const load = useCallback(
    async (silent = false) => {
      if (!tenant || !deviceName) return;
      if (silent) setRefreshing(true);
      else setLoading(true);
      try {
        const [eRes, rRes] = await Promise.all([
          apiFetch(`${tenantCoreBase}/edgenodes/${encodeURIComponent(deviceName)}`),
          apiFetch(`${tenantCoreBase}/relayleases`),
        ]);
        if (eRes.status === 404) {
          setNotFound(true);
          setEdge(null);
          return;
        }
        if (!eRes.ok) throw new Error(await errorMessage(eRes, t("加载设备详情失败")));
        setNotFound(false);
        setEdge((await eRes.json()) as EdgeNodeItem);
        if (rRes.ok) {
          const data = (await rRes.json()) as { items?: RelayLeaseItem[] };
          setRelays((data.items || []).filter((r) => r.edgeNodeName === deviceName));
        }
      } catch (err) {
        toast("error", err instanceof Error ? err.message : t("加载设备详情失败"));
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [apiFetch, deviceName, tenant, tenantCoreBase, toast, t],
  );

  const hasActiveTransition = useMemo(() => {
    if (Object.keys(pendingOps).length > 0) return true;
    return (edge?.status?.instances || []).some(
      (i) => i.phase === "Starting" || i.phase === "Stopping" || i.phase === "Restarting",
    );
  }, [edge, pendingOps]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    const intervalMs = hasActiveTransition ? 2000 : 10000;
    const timer = window.setInterval(() => {
      void load(true);
    }, intervalMs);
    return () => window.clearInterval(timer);
  }, [load, hasActiveTransition]);

  useEffect(() => {
    if (!edge || Object.keys(pendingOps).length === 0) return;
    const now = Date.now();
    const byName = new Map((edge.status?.instances || []).map((i) => [i.name, i]));
    setPendingOps((prev) => {
      let changed = false;
      const next: Record<string, PendingEdgeStateOp> = {};
      for (const [instName, op] of Object.entries(prev)) {
        const cur = byName.get(instName);
        const phase = cur?.phase || "Stopped";
        const age = now - op.startedAt;
        if (!cur || age >= PENDING_OP_TTL_MS) {
          changed = true;
          continue;
        }
        if (op.state === "Running" && (phase === "Running" || phase === "Failed")) {
          changed = true;
          continue;
        }
        if (op.state === "Stopped" && phase === "Stopped") {
          changed = true;
          continue;
        }
        if (op.state === "Restart") {
          const isMid = phase === "Restarting" || phase === "Starting" || phase === "Stopping";
          const sawTransition = op.sawTransition || isMid;
          if (
            (sawTransition && (phase === "Running" || phase === "Failed")) ||
            (!sawTransition && phase === "Running" && age >= RESTART_QUIET_SETTLE_MS)
          ) {
            changed = true;
            continue;
          }
          if (sawTransition !== op.sawTransition) {
            changed = true;
            next[instName] = { ...op, sawTransition };
            continue;
          }
        }
        next[instName] = op;
      }
      return changed ? next : prev;
    });
  }, [edge, pendingOps]);

  const relayByInstance = useMemo(() => {
    const map = new Map<string, RelayLeaseItem>();
    for (const lease of relays) {
      if (!map.has(lease.instanceName)) map.set(lease.instanceName, lease);
    }
    return map;
  }, [relays]);

  async function sendInstanceState(
    inst: EdgeInstanceStatus,
    state: "Running" | "Stopped" | "Restart",
  ) {
    if (!edge) return;
    const key = `state:${inst.name}:${state}`;
    setBusyKey(key);
    setPendingOps((prev) => ({
      ...prev,
      [inst.name]: { state, startedAt: Date.now(), sawTransition: false },
    }));
    try {
      const payload: { instanceName: string; state: string; operationId?: string } = {
        instanceName: inst.name,
        state,
      };
      if (state === "Restart") payload.operationId = `web-restart-${Date.now()}`;
      const res = await apiFetch(
        `${tenantCoreBase}/edgenodes/${encodeURIComponent(edge.metadata.name)}/state`,
        {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        },
      );
      if (!res.ok) throw new Error(await errorMessage(res, t("远程指令执行失败")));
      const label = state === "Running" ? t("启动") : state === "Stopped" ? t("停止") : t("重启");
      toast("success", tf("已向 {v0} 发送{label}指令", { v0: inst.displayName || inst.name, label }));
      void load(true);
    } catch (err) {
      setPendingOps((prev) => {
        if (!prev[inst.name]) return prev;
        const next = { ...prev };
        delete next[inst.name];
        return next;
      });
      toast("error", err instanceof Error ? err.message : t("远程指令执行失败"));
    } finally {
      setBusyKey(null);
    }
  }

  async function triggerInstanceBackup(inst: EdgeInstanceStatus) {
    if (!edge) return;
    const key = `backup:${inst.name}`;
    setBusyKey(key);
    try {
      const res = await apiFetch(
        `${tenantCoreBase}/edgenodes/${encodeURIComponent(edge.metadata.name)}/backups`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            instanceName: inst.name,
            operationId: `web-bk-${Date.now()}`,
          }),
        },
      );
      if (!res.ok) throw new Error(await errorMessage(res, t("远程备份失败")));
      const created = (await res.json()) as EdgeNodeBackupResult;
      const sizeText = created.sizeBytes ? `（${formatBytes(created.sizeBytes)}）` : "";
      const rawId = (created.backupId || "").trim();
      const backupLabel =
        rawId && !rawId.startsWith("backup:")
          ? formatBackupDisplayName(rawId, inst.name)
          : inst.displayName || inst.name;
      setBackupTarget(null);
      toast("success", tf("已创建本地备份「{backupLabel}」{sizeText}", { backupLabel, sizeText }));
    } catch (err) {
      toast("error", err instanceof Error ? err.message : t("远程备份失败"));
    } finally {
      setBusyKey(null);
    }
  }

  const formattedLogText = useMemo(
    () => (logData?.lines || []).map((line) => line.replace(/\r?\n$/, "")).join("\n"),
    [logData],
  );

  async function copyLogOutput() {
    if (!formattedLogText) return;
    try {
      await navigator.clipboard.writeText(formattedLogText);
      setLogCopied(true);
      window.setTimeout(() => setLogCopied(false), 1600);
    } catch {
      toast("error", t("复制日志失败"));
    }
  }

  const fetchLogs = useCallback(
    async (inst: EdgeInstanceStatus, silent = false) => {
      if (!edge) return;
      if (!silent) setLogLoading(true);
      try {
        const res = await apiFetch(
          `${tenantCoreBase}/edgenodes/${encodeURIComponent(edge.metadata.name)}/log?instance=${encodeURIComponent(inst.name)}&tailLines=200`,
        );
        if (!res.ok) throw new Error(await errorMessage(res, t("获取远程日志失败")));
        setLogData((await res.json()) as EdgeNodeLogResult);
      } catch (err) {
        if (!silent) toast("error", err instanceof Error ? err.message : t("获取远程日志失败"));
      } finally {
        if (!silent) setLogLoading(false);
      }
    },
    [apiFetch, edge, tenantCoreBase, toast, t],
  );

  useEffect(() => {
    if (!logInstance || !logAutoRefresh) return;
    const timer = window.setInterval(() => {
      void fetchLogs(logInstance, true);
    }, 3000);
    return () => window.clearInterval(timer);
  }, [logInstance, logAutoRefresh, fetchLogs]);

  function openLogModal(inst: EdgeInstanceStatus, effectivePhase?: string) {
    const phase = effectivePhase || inst.phase;
    setLogInstance(inst);
    setLogData(null);
    setLogFollowBottom(true);
    setLogAutoRefresh(
      phase === "Running" || phase === "Starting" || phase === "Restarting",
    );
    void fetchLogs(inst);
  }

  useLayoutEffect(() => {
    if (!logFollowBottom || !logRef.current) return;
    logRef.current.scrollTop = logRef.current.scrollHeight;
  }, [logData, logFollowBottom]);

  function scrollLogToBottom() {
    setLogFollowBottom(true);
    if (logRef.current) {
      logRef.current.scrollTop = logRef.current.scrollHeight;
    }
  }

  async function confirmUnbind() {
    if (!edge) return;
    setBusyKey("unbind");
    try {
      const res = await apiFetch(
        `${tenantCoreBase}/edgenodes/${encodeURIComponent(edge.metadata.name)}`,
        { method: "DELETE" },
      );
      if (!res.ok) throw new Error(await errorMessage(res, t("解绑设备失败")));
      toast("success", tf("已解绑设备 {v0}", { v0: edge.spec.displayName || edge.metadata.name }));
      router.push(tenantRoute(tenant, "/devices"));
    } catch (err) {
      toast("error", err instanceof Error ? err.message : t("解绑设备失败"));
    } finally {
      setBusyKey(null);
    }
  }

  if (loading) {
    return (
      <div className="space-y-6">
        <Skeleton className="h-5 w-28" />
        <div className="flex items-center justify-between gap-4">
          <div className="flex items-center gap-3.5">
            <Skeleton className="h-12 w-12 rounded-2xl" />
            <div className="space-y-2">
              <Skeleton className="h-6 w-40" />
              <Skeleton className="h-4 w-64" />
            </div>
          </div>
          <Skeleton className="h-9 w-28 rounded-full" />
        </div>
        <Card className="space-y-3 p-6">
          <Skeleton className="h-14 w-full" />
          <Skeleton className="h-14 w-full" />
        </Card>
      </div>
    );
  }

  if (notFound || !edge) {
    return (
      <div className="space-y-6">
        <Link
          href={tenantRoute(tenant, "/devices")}
          className="inline-flex items-center gap-1.5 text-sm font-medium text-[#5B6075] transition-colors hover:text-[#2B3AE8]"
        >
          <ArrowLeft className="h-4 w-4" />
          {t("返回设备列表")}
        </Link>
        <Card>
          <EmptyState
            image={null}
            title={t("未找到该设备")}
            body={t("该设备可能已被解绑，或不属于当前工作区。")}
            action={
              <LinkButton href={tenantRoute(tenant, "/devices")} variant="primary">
                {t("返回设备列表")}
              </LinkButton>
            }
          />
        </Card>
      </div>
    );
  }

  const online = isEdgeOnline(edge);
  const tunnelConnected = Boolean(edge.status?.connected);
  const caps = edgeCapabilities(edge);
  const instances = edge.status?.instances || [];
  const isLite = edge.spec.platform === "lite";
  const canRemoteOperate = tunnelConnected && caps.allowRemote && canManageTenant;
  const canReadRemoteLogs = tunnelConnected && caps.allowRemote;
  const displayName = edge.spec.displayName || edge.metadata.name;
  const showSlug = !isSameDisplayIdentifier(displayName, edge.metadata.name);

  return (
    <div className="space-y-6">
      <div>
        <Link
          href={tenantRoute(tenant, "/devices")}
          className="inline-flex items-center gap-1.5 text-sm font-medium text-[#5B6075] transition-colors hover:text-[#2B3AE8]"
        >
          <ArrowLeft className="h-4 w-4" />
          {t("返回")}
        </Link>
      </div>

      {/* Device Header */}
      <div className="flex items-start justify-between gap-3 sm:items-center sm:gap-4">
        <div className="flex min-w-0 flex-1 items-center gap-3.5">
          <div
            className={
              online
                ? "flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-[#EEF1FF] text-[#2B3AE8]"
                : "flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-[#EEF0F5] text-[#6E748C]"
            }
          >
            {isLite ? <Server className="h-6 w-6" /> : <Laptop className="h-6 w-6" />}
          </div>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-3">
              <h1 className="truncate text-[22px] font-bold tracking-tight text-[#14161F]">
                {displayName}
              </h1>
              <span
                className={`inline-flex shrink-0 items-center gap-1.5 text-xs ${
                  online ? "font-medium text-[#067647]" : "text-[#8A90A6]"
                }`}
              >
                <span className="relative inline-flex h-1.5 w-1.5 shrink-0">
                  {online && (
                    <span aria-hidden className="gp-dot-halo absolute inset-0 rounded-full bg-[#1F9D55]" />
                  )}
                  <span
                    className={`relative h-1.5 w-1.5 rounded-full ${
                      online ? "bg-[#1F9D55]" : "bg-[#B4BACB]"
                    }`}
                  />
                </span>
                <span>{online ? t("在线") : t("离线")}</span>
                {edge.status?.lastHeartbeatTime && (
                  <span className="font-normal text-[#8A90A6]">
                    · {relativeTime(edge.status.lastHeartbeatTime)}
                  </span>
                )}
              </span>
            </div>
            <div className="mt-1 flex flex-wrap items-center gap-x-3.5 gap-y-1 text-[13px]">
              <span className="inline-flex items-center gap-2 text-[#5B6075]">
                <span>{platformLabel(edge.spec.platform)}</span>
                {edge.status?.os && (
                  <span className="font-mono text-xs text-[#8A90A6]">
                    {edge.status.os}/{edge.status.arch || "unknown"}
                  </span>
                )}
                {showSlug && <Mono className="text-xs text-[#8A90A6]">{edge.metadata.name}</Mono>}
              </span>
              <span className="hidden h-3 w-px bg-[#DDE1EE] sm:inline-block" aria-hidden />
              <span className="inline-flex items-center gap-3" aria-label={t("设备权限")}>
                <CapabilityDot
                  label={t("大厅")}
                  enabled={caps.allowLobby}
                  title={caps.allowLobby ? t("已开启大厅发布") : t("未开启大厅发布")}
                />
                <CapabilityDot
                  label={t("中继")}
                  enabled={caps.allowRelay}
                  title={caps.allowRelay ? t("已开启公网中继") : t("未开启公网中继")}
                />
                <CapabilityDot
                  label={caps.allowRemote ? t("远程控制") : t("只读")}
                  enabled={caps.allowRemote}
                  title={caps.allowRemote ? t("已开启远程控制") : t("仅只读查看，可在客户端开启远程控制")}
                />
              </span>
            </div>
          </div>
        </div>

        {canManageTenant && (
          <MoreMenu
            className="h-9 w-9 border border-[#E3E6F2] bg-white"
            items={[
              {
                label: t("解绑设备"),
                icon: <Unlink className="h-4 w-4" />,
                danger: true,
                onSelect: () => setUnbindOpen(true),
              },
            ]}
          />
        )}
      </div>

      {/* Single primary Card for Rooms */}
      <Card className="overflow-hidden">
        <div className="flex items-center justify-between gap-3 border-b border-[#EEF0F7] px-4 py-4 sm:px-6">
          <div className="flex items-center gap-2">
            <h2 className="text-sm font-semibold text-[#14161F]">{t("房间")}</h2>
            <span className="rounded-md bg-[#F1F3FB] px-2 py-0.5 text-xs font-medium tabular-nums text-[#5B6075]">
              {instances.length}
            </span>
          </div>
          <IconButton label={t("刷新房间")} disabled={refreshing} onClick={() => void load(true)}>
            <RefreshIcon className={`h-4 w-4 ${refreshing ? "animate-spin" : ""}`} />
          </IconButton>
        </div>

        <ListSurface>
          {instances.length === 0 ? (
            <EmptyState image={null} title={t("暂无房间")} />
          ) : (
            <div className="divide-y divide-[#EEF0F7]">
            {instances.map((inst) => {
              const pending = pendingOps[inst.name];
              const rawPhase = inst.phase || "Stopped";
              const effectivePhase = pending
                ? pending.state === "Running"
                  ? rawPhase === "Running" || rawPhase === "Failed"
                    ? rawPhase
                    : "Starting"
                  : pending.state === "Stopped"
                    ? rawPhase === "Stopped"
                      ? "Stopped"
                      : "Stopping"
                    : "Restarting"
                : rawPhase;
              const isStarting = effectivePhase === "Starting";
              const isStopping = effectivePhase === "Stopping";
              const isRestarting = effectivePhase === "Restarting";
              const isTransitioning = isStarting || isStopping || isRestarting;
              const showRunningControls =
                effectivePhase === "Running" || isStopping || isRestarting;
              const rowBusy = Boolean(
                isTransitioning ||
                  busyKey === `state:${inst.name}:Running` ||
                  busyKey === `state:${inst.name}:Stopped` ||
                  busyKey === `state:${inst.name}:Restart`,
              );
              const primaryPort = inst.ports?.[0];
              const lease = relayByInstance.get(inst.name);
              const publicAddr =
                lease?.publicAddress ||
                (lease?.relayHost && lease?.publicPort ? `${lease.relayHost}:${lease.publicPort}` : "");
              const disabledReason = !online
                ? t("设备当前离线")
                : !caps.allowRemote
                  ? t("请先在本地客户端开启「允许云端远程控制」")
                  : !tunnelConnected
                    ? t("设备控制通道尚未连接")
                    : undefined;

              return (
                <div
                  key={inst.name}
                  className="flex flex-col gap-3 px-4 py-4 transition-colors hover:bg-[#FAFBFD] sm:flex-row sm:flex-wrap sm:items-center sm:justify-between sm:gap-4 sm:px-6"
                >
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2.5">
                      <span className="truncate font-semibold text-[#14161F]">
                        {inst.displayName || inst.name}
                      </span>
                      <StatusPill phase={effectivePhase} />
                    </div>
                    <div className="mt-1 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs text-[#5B6075]">
                      <span>{inst.appDisplayName || inst.appName}</span>
                      <span className="text-[#CBD0E0]" aria-hidden>·</span>
                      <span className="tabular-nums">
                        {inst.playersOnline}/{inst.maxPlayers || 0} {t("人")}
                      </span>
                      {primaryPort && (
                        <>
                          <span className="text-[#CBD0E0]" aria-hidden>·</span>
                          <Mono>
                            :{primaryPort.port}/{primaryPort.protocol}
                          </Mono>
                        </>
                      )}
                      {publicAddr && (
                        <>
                          <span className="text-[#CBD0E0]" aria-hidden>·</span>
                          <span className="inline-flex max-w-full items-center gap-0.5 text-[#2B3AE8]">
                            <Mono className="break-all">{publicAddr}</Mono>
                            <CopyButton text={publicAddr} label={t("复制公网地址")} />
                          </span>
                        </>
                      )}
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5">
                    {showRunningControls ? (
                      <>
                        <Button
                          size="sm"
                          variant="secondary"
                          title={disabledReason}
                          disabled={!canRemoteOperate || rowBusy}
                          loading={isRestarting || busyKey === `state:${inst.name}:Restart`}
                          icon={<RestartIcon className="h-3.5 w-3.5" />}
                          onClick={() => void sendInstanceState(inst, "Restart")}
                        >
                          {isRestarting ? t("重启中") : t("重启")}
                        </Button>
                        <Button
                          size="sm"
                          variant="danger"
                          title={disabledReason}
                          disabled={!canRemoteOperate || rowBusy}
                          loading={isStopping || busyKey === `state:${inst.name}:Stopped`}
                          icon={<StopIcon className="h-3.5 w-3.5" />}
                          onClick={() => void sendInstanceState(inst, "Stopped")}
                        >
                          {isStopping ? t("停止中") : t("停止")}
                        </Button>
                      </>
                    ) : (
                      <Button
                        size="sm"
                        variant="primary"
                        title={disabledReason}
                        disabled={!canRemoteOperate || rowBusy}
                        loading={isStarting || busyKey === `state:${inst.name}:Running`}
                        icon={<StartIcon className="h-3.5 w-3.5" />}
                        onClick={() => void sendInstanceState(inst, "Running")}
                      >
                        {isStarting ? t("启动中") : t("启动")}
                      </Button>
                    )}
                    <Button
                      size="sm"
                      variant="ghost"
                      title={disabledReason}
                      disabled={!canReadRemoteLogs}
                      icon={<LogIcon className="h-3.5 w-3.5" />}
                      onClick={() => openLogModal(inst, effectivePhase)}
                    >
                      {t("日志")}
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      title={disabledReason}
                      disabled={!canRemoteOperate || busyKey !== null}
                      loading={busyKey === `backup:${inst.name}`}
                      icon={<BackupIcon className="h-3.5 w-3.5" />}
                      onClick={() => setBackupTarget(inst)}
                    >
                      {t("备份")}
                    </Button>
                  </div>
                </div>
              );
            })}
            </div>
          )}
        </ListSurface>
      </Card>

      {/* Remote Console Log Modal */}
      <Modal
        open={Boolean(logInstance)}
        onClose={() => {
          setLogInstance(null);
          setLogCopied(false);
        }}
        title={logInstance ? tf("{v0} · 日志", { v0: logInstance.displayName || logInstance.name }) : t("日志")}
        description={edge.spec.displayName || edge.metadata.name}
        width="max-w-3xl"
        footer={
          logInstance ? (
            <div className="flex w-full flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  role="switch"
                  aria-checked={logAutoRefresh}
                  onClick={() => setLogAutoRefresh((v) => !v)}
                  className="inline-flex h-8 items-center gap-2 rounded-lg border border-[#E3E6F2] bg-white px-2.5 text-xs font-medium text-[#14161F] transition-colors hover:bg-[#F7F8FC]"
                >
                  <span
                    className={`h-2 w-2 rounded-full ${
                      logAutoRefresh ? "bg-[#0F9D6E]" : "bg-[#CBD0E0]"
                    }`}
                  />
                  <span>{t("自动刷新")}</span>
                  <span className="text-[#6E748C]">{logAutoRefresh ? t("开") : t("关")}</span>
                </button>
                <Button
                  size="sm"
                  variant="ghost"
                  disabled={!logData?.lines?.length}
                  icon={logCopied ? <Check className="h-3.5 w-3.5 text-[#0F9D6E]" /> : <Copy className="h-3.5 w-3.5" />}
                  onClick={() => void copyLogOutput()}
                >
                  {logCopied ? t("已复制") : t("复制日志")}
                </Button>
              </div>
              <div className="flex items-center gap-2">
                <Button
                  size="sm"
                  variant="secondary"
                  loading={logLoading}
                  icon={<RefreshIcon className="h-3.5 w-3.5" />}
                  onClick={() => void fetchLogs(logInstance)}
                >
                  {t("刷新")}
                </Button>
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() => {
                    setLogInstance(null);
                    setLogCopied(false);
                  }}
                >
                  {t("关闭")}
                </Button>
              </div>
            </div>
          ) : null
        }
      >
        <div className="relative h-[52vh] min-h-[340px] max-h-[540px] overflow-hidden rounded-xl bg-[#14161F]">
          {logLoading && !logData ? (
            <div className="flex h-full items-center justify-center text-xs text-[#8A90A6]">
              {t("正在加载日志…")}
            </div>
          ) : formattedLogText ? (
            <>
              <pre
                ref={logRef}
                onScroll={(e) => {
                  const el = e.currentTarget;
                  const atBottom = el.scrollHeight - el.scrollTop - el.clientHeight <= 24;
                  setLogFollowBottom(atBottom);
                }}
                className="h-full overflow-auto whitespace-pre-wrap break-all p-4 font-mono text-xs leading-5 text-[#E3E6F2] [overflow-anchor:none]"
              >
                {formattedLogText}
              </pre>
              {!logFollowBottom && (
                <button
                  type="button"
                  onClick={scrollLogToBottom}
                  className="absolute right-4 bottom-3 inline-flex items-center gap-1 rounded-full border border-white/15 bg-[#1F2433]/95 px-3 py-1.5 text-xs font-medium text-white shadow-lg backdrop-blur-sm transition-colors hover:bg-[#2B3AE8]"
                >
                  <ArrowDown className="h-3.5 w-3.5" aria-hidden />
                  {t("回到底部")}
                </button>
              )}
            </>
          ) : (
            <div className="flex h-full items-center justify-center text-xs text-[#8A90A6]">
              {logAutoRefresh ? t("暂无日志，等待输出…") : t("暂无日志")}
            </div>
          )}
        </div>
      </Modal>

      {/* Remote Backup Confirmation */}
      <ConfirmDialog
        open={Boolean(backupTarget)}
        onClose={() => {
          if (!busyKey) setBackupTarget(null);
        }}
        title={
          backupTarget
            ? tf("确认备份「{v0}」？", { v0: backupTarget.displayName || backupTarget.name })
            : t("确认创建备份？")
        }
        body={
          backupTarget
            ? backupTarget.phase === "Running" || backupTarget.phase === "Starting"
              ? tf("将在设备「{displayName}」创建本地存档备份；若房间设为停服备份，将先短暂停止。", { displayName })
              : tf("将在设备「{displayName}」创建一份本地存档备份。", { displayName })
            : ""
        }
        confirmLabel={t("开始备份")}
        loading={Boolean(backupTarget && busyKey === `backup:${backupTarget.name}`)}
        onConfirm={() => {
          if (backupTarget) void triggerInstanceBackup(backupTarget);
        }}
      />

      {/* Unbind Confirmation */}
      <ConfirmDialog
        open={unbindOpen}
        onClose={() => setUnbindOpen(false)}
        title={t("确认解绑该设备？")}
        body={tf("解绑后将立即吊销「{v0}」的设备凭证并断开云端通道，不影响本地继续离线运行游戏。", { v0: edge.spec.displayName || edge.metadata.name })}
        confirmLabel={t("解绑设备")}
        danger
        loading={busyKey === "unbind"}
        onConfirm={() => void confirmUnbind()}
      />
    </div>
  );
}
