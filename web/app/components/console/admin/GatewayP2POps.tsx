"use client";

import { useMemo, useState } from "react";
import { getWebLocale, trfWeb, trWeb, useWebI18n } from "../../../lib/i18n";
import {
  Activity,
  CheckCircle2,
  Eye,
  PauseCircle,
  PlayCircle,
  PowerOff,
  RefreshCw,
  Search,
  XCircle,
} from "lucide-react";
import { LogIcon } from "../icons";
import { formatBytes, formatRateBytes, relativeTime } from "../../../console/lib/format";
import type {
  GatewayItem,
  GatewayP2PMetricsResponse,
  GatewayProbeResult,
  P2PActiveRoomItem,
} from "../../../console/lib/types";
import {
  Badge,
  Button,
  ConfirmDialog,
  CopyButton,
  EmptyState,
  Input,
  Modal,
  Mono,
  MoreMenu,
  Segmented,
} from "../ui";

function formatHeartbeatClock(iso?: string): string | undefined {
  if (!iso) return undefined;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return undefined;
  return trfWeb("最近心跳：{time}", {
    time: d.toLocaleTimeString(getWebLocale() === "en" ? "en-US" : "zh-CN", { hour12: false, hour: "2-digit", minute: "2-digit", second: "2-digit" }),
  });
}

function formatDurationShort(sec?: number): string {
  if (!sec || sec <= 0) return "—";
  const d = Math.floor(sec / 86400);
  const h = Math.floor((sec % 86400) / 3600);
  const m = Math.floor((sec % 3600) / 60);
  if (d > 0) return `${d}d ${h}h`;
  if (h > 0) return `${h}h ${m}m`;
  return `${Math.max(1, m)}m`;
}

function formatNATLabel(nat?: string): string {
  const k = (nat || "").toLowerCase();
  if (!k) return "—";
  if (k.includes("fullcone") || k.includes("full_cone")) return trWeb("全锥");
  if (k.includes("portrestricted") || k.includes("port_restricted")) return trWeb("端口受限");
  if (k.includes("restricted")) return trWeb("受限锥");
  if (k.includes("symmetric")) return trWeb("对称 NAT");
  if (k.includes("open") || k === "nopat") return trWeb("公网");
  return nat || "—";
}

function formatLoss(v?: number): string {
  if (!v || v < 0.05) return "0%";
  return `${v.toFixed(1)}%`;
}

/* ---------- 1. Data-Plane Component Table Row (6 fixed cols matching sibling rows) ---------- */
export function GatewayP2PComponentRow({
  gw,
  p2pMetrics,
  drainingBusy,
  onOpenRooms,
  onOpenLogs,
  onToggleDrain,
}: {
  gw: GatewayItem;
  p2pMetrics: GatewayP2PMetricsResponse | null;
  drainingBusy?: boolean;
  onOpenRooms: () => void;
  onOpenLogs: () => void;
  onToggleDrain: () => void;
}) {
  const { t, tf } = useWebI18n();
  const port = gw.p2p?.port || p2pMetrics?.signalPort || 11010;
  const endpoint = `${gw.address}:${port}`;
  const isDraining = Boolean(gw.p2p?.draining);
  const isHealthy = Boolean(p2pMetrics?.healthy);
  const directPct = p2pMetrics && p2pMetrics.onlinePeers > 0 ? Math.round(p2pMetrics.directRatePercent) : 0;
  const relayPct = p2pMetrics && p2pMetrics.onlinePeers > 0 ? Math.max(0, 100 - directPct) : 0;

  return (
    <tr>
      <td className="px-6 py-4 whitespace-nowrap">
        <div className="truncate font-semibold text-[#14161F]">{t("智能 P2P 联机")}</div>
        <div className="mt-0.5 truncate font-mono text-[11.5px] text-[#8A90A6]">
          {p2pMetrics?.engineVersion ? `EasyTier v${p2pMetrics.engineVersion.replace(/^v/i, "")}` : "EasyTier"}
        </div>
      </td>
      <td className="px-4 py-4 whitespace-nowrap">
        <span title={formatHeartbeatClock(p2pMetrics?.lastSeenTime)}>
          <Badge tone={isDraining ? "warning" : isHealthy ? "success" : "warning"}>
            {isDraining ? t("已摘除") : isHealthy ? t("正常") : t("待连接")}
          </Badge>
        </span>
        {!isHealthy && p2pMetrics?.lastSeenTime && (
          <div className="mt-1 text-[11px] text-[#8A90A6]">{relativeTime(p2pMetrics.lastSeenTime)}</div>
        )}
      </td>
      <td className="px-4 py-4 text-xs text-[#3D4258]">
        <div className="flex min-w-0 items-center gap-0.5">
          <span className="min-w-0 truncate" title={`${endpoint} (TCP/UDP)`}>
            <Mono>{endpoint}</Mono>
          </span>
          <CopyButton text={endpoint} label={t("复制 P2P 入口")} />
        </div>
        <div className="mt-0.5 truncate font-mono text-[11.5px] text-[#8A90A6]">
          TCP/UDP{p2pMetrics?.uptimeSeconds ? ` · ${formatDurationShort(p2pMetrics.uptimeSeconds)}` : ""}
        </div>
      </td>
      <td className="px-4 py-4">
        <div className="w-36 space-y-1.5 font-mono text-xs tabular-nums">
          <div className="flex items-baseline justify-between gap-1 whitespace-nowrap">
            <span className="text-[#14161F]">{tf("{count} 房", { count: p2pMetrics?.activeRooms ?? 0 })}</span>
            <span className={p2pMetrics && p2pMetrics.onlinePeers > 0 ? "text-[#16A34A]" : "text-[#8A90A6]"}>
              {p2pMetrics && p2pMetrics.onlinePeers > 0 ? tf("直连 {percent}%", { percent: directPct }) : t("空闲")}
            </span>
          </div>
          <div className="flex h-1.5 overflow-hidden rounded-full bg-[#EEF0F7]">
            {p2pMetrics && p2pMetrics.onlinePeers > 0 && (
              <>
                <div className="h-full bg-[#16A34A]" style={{ width: `${directPct}%` }} />
                <div className="h-full bg-[#D97706]" style={{ width: `${relayPct}%` }} />
              </>
            )}
          </div>
        </div>
      </td>
      <td className="px-4 py-4 text-xs">
        {isHealthy ? (
          <div className="space-y-1 font-mono tabular-nums">
            <div className="grid grid-cols-2 gap-x-3 text-[#14161F]">
              <span className="min-w-0 truncate">{tf("在线 {count} 端", { count: p2pMetrics?.onlinePeers ?? 0 })}</span>
              <span className="min-w-0 truncate">
                {p2pMetrics?.processMemoryBytes
                  ? tf("内存 {size}", { size: formatBytes(p2pMetrics.processMemoryBytes) })
                  : t("内存 —")}
              </span>
            </div>
            <div className="grid grid-cols-2 gap-x-3 text-[#5B6075]">
              <span className="min-w-0 truncate">
                {tf("中继 {rate}", { rate: formatRateBytes(p2pMetrics?.forwardedBytesPerSec ?? 0) })}
              </span>
              <span className="min-w-0 truncate">
                {tf("今日 {size}", { size: formatBytes(p2pMetrics?.todayForwardedBytes ?? 0) })}
              </span>
            </div>
          </div>
        ) : (
          <span className="whitespace-nowrap text-[#B54708]">{t("等待引擎心跳上报")}</span>
        )}
      </td>
      <td className="px-6 py-4 text-right whitespace-nowrap">
        <MoreMenu
          label={t("智能 P2P 联机操作")}
          className="h-8 w-8 bg-transparent hover:bg-[#F1F3FB]"
          items={[
            {
              label: t("查看活跃房间"),
              icon: <Eye className="h-4 w-4" aria-hidden />,
              onSelect: onOpenRooms,
            },
            {
              label: t("查看引擎日志"),
              icon: <LogIcon className="h-4 w-4" aria-hidden />,
              onSelect: onOpenLogs,
            },
            {
              label: isDraining ? t("恢复调度") : t("维护摘除"),
              icon: isDraining ? (
                <PlayCircle className="h-4 w-4" aria-hidden />
              ) : (
                <PauseCircle className="h-4 w-4" aria-hidden />
              ),
              disabled: drainingBusy,
              onSelect: onToggleDrain,
            },
          ]}
        />
      </td>
    </tr>
  );
}

/* ---------- 2. Active P2P Rooms Table (table-fixed + colgroup, zero jitter) ---------- */
export function GatewayP2PRoomsTable({
  rooms,
  onInspectRoom,
  onDisconnectRoom,
}: {
  rooms: P2PActiveRoomItem[];
  onInspectRoom: (room: P2PActiveRoomItem) => void;
  onDisconnectRoom: (room: P2PActiveRoomItem) => Promise<void>;
}) {
  const { t, tf } = useWebI18n();
  const [query, setQuery] = useState("");
  const [pathFilter, setPathFilter] = useState<"all" | "relay">("all");
  const [kickTarget, setKickTarget] = useState<P2PActiveRoomItem | null>(null);
  const [kicking, setKicking] = useState(false);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return rooms.filter((r) => {
      const usesRelay = r.relayPeers > 0 || r.forwardedBytesPerSec > 0;
      if (pathFilter === "relay" && !usesRelay) return false;
      if (!q) return true;
      return (
        r.title.toLowerCase().includes(q) ||
        (r.ownerUser || "").toLowerCase().includes(q) ||
        (r.appDisplayName || "").toLowerCase().includes(q) ||
        r.networkName.toLowerCase().includes(q)
      );
    });
  }, [rooms, query, pathFilter]);

  return (
    <div>
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#EEF0F7] px-6 py-3">
        <Segmented<"all" | "relay">
          label={t("连接路径筛选")}
          value={pathFilter}
          onChange={setPathFilter}
          items={[
            { value: "all", label: t("全部") },
            { value: "relay", label: t("仅中继") },
          ]}
        />
        <div className="relative w-full sm:w-64">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#8A90A6]" />
          <Input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={t("搜索房间、房主或游戏")}
            className="h-8 pl-8 text-xs"
          />
        </div>
      </div>

      {filtered.length === 0 ? (
        <EmptyState image={null} title={t("暂无活跃 P2P 房间")} />
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[760px] table-fixed text-left text-xs">
            <colgroup>
              <col />
              <col className="w-[132px]" />
              <col className="w-[144px]" />
              <col className="w-[164px]" />
              <col className="w-[84px]" />
            </colgroup>
            <thead>
              <tr className="border-b border-[#EEF0F7] bg-[#FAFBFD] text-[#8A90A6]">
                <th className="px-6 py-3 font-medium">{t("房间")}</th>
                <th className="px-3 py-3 font-medium">{t("路径")}</th>
                <th className="px-3 py-3 font-medium">{t("质量")}</th>
                <th className="px-3 py-3 text-right font-medium">{t("中继流量")}</th>
                <th className="px-6 py-3 text-right font-medium">{t("操作")}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#EEF0F7]">
              {filtered.map((room) => {
                const totalPeers = room.directPeers + room.relayPeers;
                const usesRelay = room.relayPeers > 0 || room.forwardedBytesPerSec > 0;
                return (
                  <tr key={room.networkName || room.title} className="hover:bg-[#FAFBFD]">
                    <td className="px-6 py-3.5">
                      <div className="truncate font-semibold text-[#14161F]" title={room.title}>
                        {room.title}
                        {room.appDisplayName ? (
                          <span className="ml-1.5 font-normal text-[#8A90A6]">{room.appDisplayName}</span>
                        ) : null}
                      </div>
                      <div className="mt-0.5 truncate font-mono text-[11px] text-[#8A90A6]">
                        {room.ownerUser ? `@${room.ownerUser} · ` : ""}
                        {room.networkName}
                        {room.createdAt ? ` · ${relativeTime(room.createdAt)}` : ""}
                      </div>
                    </td>
                    <td className="px-3 py-3.5 whitespace-nowrap">
                      <Badge tone={usesRelay ? "warning" : "success"}>
                        {usesRelay
                          ? totalPeers > 0
                            ? tf("中继 {relay}/{total}", { relay: room.relayPeers, total: totalPeers })
                            : t("中继转发")
                          : totalPeers > 0
                            ? t("P2P 直连")
                            : t("已就绪")}
                      </Badge>
                    </td>
                    <td className="px-3 py-3.5 font-mono tabular-nums">
                      <div className="truncate text-[#14161F]">
                        {tf("{count} 端", { count: totalPeers })} ·{" "}
                        {room.avgLatencyMs ? `${Math.round(room.avgLatencyMs)}ms` : "—"}
                      </div>
                      <div className="truncate text-[11px] text-[#8A90A6]">
                        {tf("丢包 {loss}", { loss: formatLoss(room.lossRate) })}
                      </div>
                    </td>
                    <td className="px-3 py-3.5 text-right font-mono tabular-nums">
                      <div className="truncate font-medium text-[#14161F]">
                        {formatRateBytes(room.forwardedBytesPerSec)}
                      </div>
                      <div className="truncate text-[11px] text-[#8A90A6]">
                        {formatBytes(room.forwardedBytesTotal)} · {tf("拥塞 {count}", { count: room.queueFullTotal })}
                      </div>
                    </td>
                    <td className="px-6 py-3.5 text-right whitespace-nowrap">
                      <MoreMenu
                        label={tf("{title}操作", { title: room.title })}
                        className="h-8 w-8 bg-transparent hover:bg-[#F1F3FB]"
                        items={[
                          {
                            label: t("查看对端明细"),
                            icon: <Eye className="h-4 w-4" aria-hidden />,
                            onSelect: () => onInspectRoom(room),
                          },
                          ...(room.lobbyName
                            ? [
                                {
                                  label: t("强制下架"),
                                  icon: <PowerOff className="h-4 w-4" aria-hidden />,
                                  danger: true,
                                  onSelect: () => setKickTarget(room),
                                },
                              ]
                            : []),
                        ]}
                      />
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      <ConfirmDialog
        open={Boolean(kickTarget)}
        title={tf("强制下架「{title}」？", { title: kickTarget?.title ?? "" })}
        body={t("房间将立即从联机大厅移除并撤销 P2P 凭证。")}
        confirmLabel={t("强制下架")}
        danger
        loading={kicking}
        onClose={() => !kicking && setKickTarget(null)}
        onConfirm={async () => {
          if (!kickTarget) return;
          setKicking(true);
          try {
            await onDisconnectRoom(kickTarget);
            setKickTarget(null);
          } finally {
            setKicking(false);
          }
        }}
      />
    </div>
  );
}

/* ---------- 4. Peer Diagnostics Modal (visual-first, table-fixed) ---------- */
export function GatewayP2PPeersModal({
  room,
  onClose,
}: {
  room: P2PActiveRoomItem | null;
  onClose: () => void;
}) {
  const { t, tf } = useWebI18n();
  const peers = room?.peers ?? [];
  return (
    <Modal
      open={Boolean(room)}
      onClose={onClose}
      title={room ? tf("{title} · 对端明细", { title: room.title }) : t("对端明细")}
      width="max-w-2xl"
      footer={
        <Button variant="secondary" onClick={onClose}>
          {t("关闭")}
        </Button>
      }
    >
      {room && (
        <div className="space-y-4">
          <div className="grid grid-cols-4 gap-2.5 text-center font-mono text-xs tabular-nums">
            <div className="rounded-lg bg-[#F7F8FC] py-2.5">
              <div className="text-[11px] text-[#8A90A6]">{t("P2P 直连")}</div>
              <div className="mt-0.5 text-sm font-semibold text-[#16A34A]">{room.directPeers}</div>
            </div>
            <div className="rounded-lg bg-[#F7F8FC] py-2.5">
              <div className="text-[11px] text-[#8A90A6]">{t("云端中继")}</div>
              <div className="mt-0.5 text-sm font-semibold text-[#D97706]">{room.relayPeers}</div>
            </div>
            <div className="rounded-lg bg-[#F7F8FC] py-2.5">
              <div className="text-[11px] text-[#8A90A6]">{t("中继速率")}</div>
              <div className="mt-0.5 text-sm font-semibold text-[#14161F]">
                {formatRateBytes(room.forwardedBytesPerSec)}
              </div>
            </div>
            <div className="rounded-lg bg-[#F7F8FC] py-2.5">
              <div className="text-[11px] text-[#8A90A6]">{t("队列拥塞")}</div>
              <div className="mt-0.5 text-sm font-semibold text-[#14161F]">{room.queueFullTotal}</div>
            </div>
          </div>

          {peers.length === 0 ? (
            <EmptyState image={null} title={t("暂无在线对端数据")} />
          ) : (
            <div className="overflow-x-auto rounded-lg border border-[#EEF0F7]">
              <table className="w-full min-w-[540px] table-fixed text-left text-xs">
                <colgroup>
                  <col />
                  <col className="w-[120px]" />
                  <col className="w-[96px]" />
                  <col className="w-[104px]" />
                  <col className="w-[136px]" />
                </colgroup>
                <thead>
                  <tr className="border-b border-[#EEF0F7] bg-[#FAFBFD] text-[#8A90A6]">
                    <th className="px-3.5 py-2.5 font-medium">{t("对端")}</th>
                    <th className="px-3 py-2.5 font-medium">{t("路径")}</th>
                    <th className="px-3 py-2.5 font-medium">NAT</th>
                    <th className="px-3 py-2.5 text-right font-medium">{t("质量")}</th>
                    <th className="px-3.5 py-2.5 text-right font-medium">{t("速率")}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#EEF0F7] font-mono tabular-nums">
                  {peers.map((p, i) => (
                    <tr key={`${p.name || i}`}>
                      <td className="truncate px-3.5 py-2.5 font-sans font-medium text-[#14161F]">
                        {p.name || `peer-${i + 1}`}
                      </td>
                      <td className="px-3 py-2.5 whitespace-nowrap">
                        <Badge tone={p.linkMode === "p2p" ? "success" : "warning"}>
                          {p.linkMode === "p2p" ? t("直连") : t("中继")}
                          {p.tunnelProto ? ` · ${p.tunnelProto}` : ""}
                        </Badge>
                      </td>
                      <td className="truncate px-3 py-2.5 font-sans text-[#5B6075]">
                        {formatNATLabel(p.natType)}
                      </td>
                      <td className="px-3 py-2.5 text-right text-[#14161F]">
                        {p.latencyMs ? `${Math.round(p.latencyMs)}ms` : "—"} · {formatLoss(p.lossRate)}
                      </td>
                      <td className="px-3.5 py-2.5 text-right text-[#5B6075]">
                        <div className="grid grid-cols-2 gap-x-1.5">
                          <span className="truncate">↑{formatRateBytes(p.txBytesPerSec || 0)}</span>
                          <span className="truncate">↓{formatRateBytes(p.rxBytesPerSec || 0)}</span>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}
    </Modal>
  );
}

/* ---------- 5. Live Connectivity Probe Modal ---------- */
export function GatewayProbeModal({
  open,
  gatewayName,
  loading,
  result,
  onRerun,
  onClose,
}: {
  open: boolean;
  gatewayName: string;
  loading: boolean;
  result: GatewayProbeResult | null;
  onRerun: () => void;
  onClose: () => void;
}) {
  const { t, tf } = useWebI18n();
  return (
    <Modal
      open={open}
      onClose={onClose}
      title={tf("连通性检测 · {name}", { name: gatewayName })}
      width="max-w-md"
      footer={
        <>
          <Button variant="secondary" icon={<RefreshCw className="h-3.5 w-3.5" />} loading={loading} onClick={onRerun}>
            {t("重新检测")}
          </Button>
          <Button variant="primary" onClick={onClose}>
            {t("完成")}
          </Button>
        </>
      }
    >
      <div className="divide-y divide-[#EEF0F7] font-mono text-xs">
        {loading && !result ? (
          <div className="flex items-center gap-2 py-6 text-[#8A90A6]">
            <Activity className="h-4 w-4 animate-pulse text-[#2B3AE8]" />
            <span>{t("正在探测入口端口...")}</span>
          </div>
        ) : (
          (result?.checks ?? []).map((chk, idx) => (
            <div key={idx} className="flex items-center justify-between gap-3 py-2.5">
              <div className="min-w-0">
                <div className="font-sans font-medium text-[#14161F]">{chk.name}</div>
                <div className="truncate text-[11px] text-[#8A90A6]">{chk.target}</div>
              </div>
              <div className="flex shrink-0 items-center gap-1.5 whitespace-nowrap">
                {chk.ok ? (
                  <CheckCircle2 className="h-4 w-4 text-[#16A34A]" />
                ) : (
                  <XCircle className="h-4 w-4 text-[#DC2626]" />
                )}
                <span className={chk.ok ? "text-[#16A34A]" : "text-[#DC2626]"}>
                  {chk.latencyMs ? `${Math.round(chk.latencyMs)}ms` : chk.detail || (chk.ok ? t("正常") : t("异常"))}
                </span>
              </div>
            </div>
          ))
        )}
      </div>
    </Modal>
  );
}
