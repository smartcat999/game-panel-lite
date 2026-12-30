"use client";

import { useId, useMemo, useRef, useState, type ReactNode } from "react";
import { getWebLocale, trfWeb, trWeb, useWebI18n } from "../../../lib/i18n";
import { formatRateBytes } from "../../../console/lib/format";
import type {
  GatewayItem,
  GatewayMetricSample,
  GatewayP2PMetricsResponse,
  P2PSignalSample,
} from "../../../console/lib/types";
import { Badge, CardHeader, Modal, Segmented } from "../ui";

export const GATEWAY_METRIC_WINDOWS: Array<{ value: "15m" | "1h" | "6h"; label: string }> = [
  { value: "15m", label: "15 分钟" },
  { value: "1h", label: "1 小时" },
  { value: "6h", label: "6 小时" },
];

export function resolveGatewayStatusMeta(gw: GatewayItem): {
  label: string;
  tone: "neutral" | "success" | "warning" | "danger";
  title?: string;
} {
  if (gw.disabled) {
    return { label: trWeb("已停用"), tone: "neutral" };
  }
  const rt = gw.runtime;
  if (rt?.state === "Degraded" || Boolean(rt?.lastSyncError)) {
    return {
      label: gw.provider === "envoy" ? trWeb("同步异常") : trWeb("映射异常"),
      tone: "danger",
      title: rt?.lastSyncError || undefined,
    };
  }
  if (gw.provider === "envoy") {
    if (rt?.state === "Connected" || (rt?.connectedReplicas ?? 0) > 0) {
      return {
        label: trWeb("正常"),
        tone: "success",
        title: rt?.connectedPeers?.length
          ? trfWeb("在线副本：{peers}", { peers: rt.connectedPeers.join(", ") })
          : undefined,
      };
    }
    return { label: trWeb("待连接"), tone: "warning", title: trWeb("等待转发节点建立 xDS 长连接") };
  }
  return { label: trWeb("正常"), tone: "success" };
}

export function GatewayStatusBadge({ gw }: { gw: GatewayItem }) {
  useWebI18n();
  const meta = resolveGatewayStatusMeta(gw);
  return (
    <span title={meta.title}>
      <Badge tone={meta.tone}>{meta.label}</Badge>
    </span>
  );
}

export function GatewayInfoList({ rows }: { rows: Array<[string, ReactNode]> }) {
  return (
    <dl className="divide-y divide-[#EEF0F7]">
      {rows.map(([k, v]) => (
        <div key={k} className="flex flex-col gap-1 px-6 py-4 sm:flex-row sm:items-center sm:gap-6">
          <dt className="w-32 shrink-0 text-[13px] text-[#8A90A6]">{k}</dt>
          <dd className="min-w-0 flex-1 break-words text-sm text-[#14161F]">{v}</dd>
        </div>
      ))}
    </dl>
  );
}

function formatSampleClock(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleTimeString(getWebLocale() === "en" ? "en-US" : "zh-CN", {
    hour12: false,
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
}

export const readGwRxRate = (s: GatewayMetricSample) => s.networkRxBytesPerSec || 0;
export const readGwTxRate = (s: GatewayMetricSample) => s.networkTxBytesPerSec || 0;
export const readGwSessions = (s: GatewayMetricSample) =>
  (s.activeTcpConnections || 0) + (s.activeUdpSessions || 0);
export const readGwAnomalies = (s: GatewayMetricSample) =>
  (s.udpDroppedDatagrams || 0) + (s.upstreamConnectFailures || 0);
export const formatGwSessionSample = (s: GatewayMetricSample) =>
  `TCP ${s.activeTcpConnections || 0} · UDP ${s.activeUdpSessions || 0}`;
export const formatGwAnomalySample = (s: GatewayMetricSample) =>
  trfWeb("丢包 {drops} · 失败 {fails}", {
    drops: s.udpDroppedDatagrams || 0,
    fails: s.upstreamConnectFailures || 0,
  });

export function MetricSparkline<T extends { timestamp: string }>({
  samples,
  maxVal,
  color,
  valueOf,
  formatValue,
  formatSample,
  warnRatio,
  className = "",
}: {
  samples: T[];
  maxVal: number;
  color: string;
  valueOf: (s: T) => number;
  formatValue: (v: number) => string;
  formatSample?: (s: T) => string;
  warnRatio?: number;
  className?: string;
}) {
  const { t } = useWebI18n();
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);
  const gradId = useId().replace(/:/g, "");
  const valueOfRef = useRef(valueOf);
  valueOfRef.current = valueOf;

  const w = 360;
  const h = 72;
  const topY = 6;
  const bottomY = 68;
  const plotH = bottomY - topY;

  const points = useMemo(() => {
    if (!samples.length) return [];
    const maxRenderPoints = 120;
    let displaySamples = samples;
    if (samples.length > maxRenderPoints) {
      const step = (samples.length - 1) / (maxRenderPoints - 1);
      displaySamples = [];
      for (let i = 0; i < maxRenderPoints - 1; i++) {
        displaySamples.push(samples[Math.round(i * step)]);
      }
      displaySamples.push(samples[samples.length - 1]);
    }
    const readVal = valueOfRef.current;
    const values = displaySamples.map((s) => Math.max(0, readVal(s)));
    const safeMax = Math.max(maxVal > 0 ? maxVal : 0, ...values, 1);
    return displaySamples.map((s, idx) => {
      const ratioX = displaySamples.length === 1 ? 0.5 : idx / (displaySamples.length - 1);
      const x = ratioX * w;
      const v = Math.max(0, readVal(s));
      const ratioY = Math.min(1, Math.max(0, v / safeMax));
      const y = bottomY - ratioY * plotH;
      return { x, y, ratioX, sample: s, value: v };
    });
  }, [samples, maxVal, plotH]);

  if (points.length === 0) {
    return (
      <div
        className={`flex h-[72px] w-full items-center justify-center rounded-lg bg-[#F7F8FC] text-xs text-[#8A90A6] ${className}`}
      >
        {t("暂无采样数据")}
      </div>
    );
  }

  const linePath =
    points.length === 1
      ? `M 0 ${points[0].y.toFixed(1)} L ${w} ${points[0].y.toFixed(1)}`
      : points.map((p, idx) => `${idx === 0 ? "M" : "L"} ${p.x.toFixed(1)} ${p.y.toFixed(1)}`).join(" ");
  const areaPath = `${linePath} L ${w} ${bottomY} L 0 ${bottomY} Z`;
  const active = hoverIdx !== null && points[hoverIdx] ? points[hoverIdx] : null;
  const warnY = warnRatio && warnRatio > 0 && warnRatio < 1 ? bottomY - warnRatio * plotH : null;

  return (
    <div
      className={`relative h-[72px] w-full select-none ${className}`}
      onMouseLeave={() => setHoverIdx(null)}
      onMouseMove={(e) => {
        const rect = e.currentTarget.getBoundingClientRect();
        if (rect.width <= 0) return;
        const relX = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
        setHoverIdx(Math.round(relX * (points.length - 1)));
      }}
    >
      <svg viewBox={`0 0 ${w} ${h}`} preserveAspectRatio="none" className="block h-[72px] w-full overflow-visible">
        <defs>
          <linearGradient id={`gw-spark-${gradId}`} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor={color} stopOpacity={0.22} />
            <stop offset="100%" stopColor={color} stopOpacity={0.02} />
          </linearGradient>
        </defs>
        <line
          x1={0}
          y1={topY}
          x2={w}
          y2={topY}
          stroke="#DFE3F2"
          strokeWidth={1}
          strokeDasharray="3 3"
          vectorEffect="non-scaling-stroke"
        />
        <line
          x1={0}
          y1={bottomY - plotH * 0.5}
          x2={w}
          y2={bottomY - plotH * 0.5}
          stroke="#E6E9F4"
          strokeWidth={1}
          strokeDasharray="3 3"
          vectorEffect="non-scaling-stroke"
        />
        <line
          x1={0}
          y1={bottomY}
          x2={w}
          y2={bottomY}
          stroke="#DFE3F2"
          strokeWidth={1}
          vectorEffect="non-scaling-stroke"
        />
        {warnY !== null && (
          <line
            x1={0}
            y1={warnY}
            x2={w}
            y2={warnY}
            stroke="#D97706"
            strokeWidth={1.2}
            strokeDasharray="4 4"
            vectorEffect="non-scaling-stroke"
          />
        )}
        <path d={areaPath} fill={`url(#gw-spark-${gradId})`} />
        <path
          d={linePath}
          fill="none"
          stroke={color}
          strokeWidth={2}
          vectorEffect="non-scaling-stroke"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
      {active && (
        <>
          <div
            className="pointer-events-none absolute border-l border-dashed border-[#B8C0E6]"
            style={{ left: `${(active.ratioX * 100).toFixed(2)}%`, top: `${topY}px`, height: `${plotH}px` }}
          />
          <div
            className="pointer-events-none absolute h-2.5 w-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 bg-white shadow-xs"
            style={{ left: `${(active.ratioX * 100).toFixed(2)}%`, top: `${active.y.toFixed(1)}px`, borderColor: color }}
          />
          <div
            className={`pointer-events-none absolute -top-0.5 z-10 flex items-center gap-1.5 rounded-md border border-[#E3E6F2] bg-white/95 px-2 py-0.5 text-[11px] font-medium text-[#14161F] shadow-sm ${
              active.ratioX > 0.55 ? "left-0" : "right-0"
            }`}
          >
            <span className="font-mono text-[#8A90A6]">{formatSampleClock(active.sample.timestamp)}</span>
            <span className="font-mono tabular-nums text-[#14161F]">
              {formatSample ? formatSample(active.sample) : formatValue(active.value)}
            </span>
          </div>
        </>
      )}
    </div>
  );
}

export function GatewaySparkline(props: {
  samples: GatewayMetricSample[];
  maxVal: number;
  color: string;
  valueOf: (s: GatewayMetricSample) => number;
  formatValue: (v: number) => string;
  formatSample?: (s: GatewayMetricSample) => string;
  className?: string;
}) {
  return <MetricSparkline<GatewayMetricSample> {...props} />;
}

export function GatewaySparklineGrid({
  gw,
  samples,
  compact = false,
  paddingClass = "p-6",
}: {
  gw: GatewayItem;
  samples: GatewayMetricSample[];
  compact?: boolean;
  paddingClass?: string;
}) {
  const { t, tf } = useWebI18n();
  const latest = samples[samples.length - 1];
  const rt = gw.runtime;
  const rx = rt?.networkRxBytesPerSec ?? latest?.networkRxBytesPerSec ?? 0;
  const tx = rt?.networkTxBytesPerSec ?? latest?.networkTxBytesPerSec ?? 0;
  const activeTcp = rt?.activeTcpConnections ?? latest?.activeTcpConnections ?? 0;
  const activeUdp = rt?.activeUdpSessions ?? latest?.activeUdpSessions ?? 0;
  const drops = rt?.udpDroppedDatagrams ?? latest?.udpDroppedDatagrams ?? 0;
  const fails = rt?.upstreamConnectFailures ?? latest?.upstreamConnectFailures ?? 0;

  const rxMax = Math.max(1024, rx, ...samples.map(readGwRxRate));
  const txMax = Math.max(1024, tx, ...samples.map(readGwTxRate));
  const sessMax = Math.max(4, activeTcp + activeUdp, ...samples.map(readGwSessions));
  const errMax = Math.max(4, drops + fails, ...samples.map(readGwAnomalies));

  return (
    <div className={compact ? "space-y-4" : `grid grid-cols-1 gap-6 ${paddingClass} sm:grid-cols-2 lg:grid-cols-4`}>
      <div className={compact ? "" : "flex flex-col"}>
        <div className="mb-1.5 flex items-center justify-between gap-2 text-xs">
          <span className="font-medium text-[#14161F]">{t("入向吞吐")}</span>
          <span className="font-mono text-[#5B6075] tabular-nums">{formatRateBytes(rx)}</span>
        </div>
        <GatewaySparkline
          className={compact ? "" : "mt-auto"}
          samples={samples}
          maxVal={rxMax}
          color="#2B3AE8"
          valueOf={readGwRxRate}
          formatValue={formatRateBytes}
        />
      </div>

      <div className={compact ? "border-t border-[#E6E9F4] pt-3" : "flex flex-col"}>
        <div className="mb-1.5 flex items-center justify-between gap-2 text-xs">
          <span className="font-medium text-[#14161F]">{t("出向吞吐")}</span>
          <span className="font-mono text-[#5B6075] tabular-nums">{formatRateBytes(tx)}</span>
        </div>
        <GatewaySparkline
          className={compact ? "" : "mt-auto"}
          samples={samples}
          maxVal={txMax}
          color="#0E9384"
          valueOf={readGwTxRate}
          formatValue={formatRateBytes}
        />
      </div>

      <div className={compact ? "border-t border-[#E6E9F4] pt-3" : "flex flex-col"}>
        <div className="mb-1.5 flex items-center justify-between gap-2 text-xs">
          <span className="font-medium text-[#14161F]">{t("活跃连接")}</span>
          <span className="font-mono text-[#5B6075] tabular-nums">
            TCP {activeTcp} · UDP {activeUdp}
          </span>
        </div>
        <GatewaySparkline
          className={compact ? "" : "mt-auto"}
          samples={samples}
          maxVal={sessMax}
          color="#0EA5E9"
          valueOf={readGwSessions}
          formatValue={(v) => tf("{count} 个", { count: Math.round(v) })}
          formatSample={formatGwSessionSample}
        />
      </div>

      <div className={compact ? "border-t border-[#E6E9F4] pt-3" : "flex flex-col"}>
        <div className="mb-1.5 flex items-center justify-between gap-2 text-xs">
          <span className="font-medium text-[#14161F]">{t("转发异常")}</span>
          <span
            className={`font-mono tabular-nums ${drops + fails > 0 ? "font-medium text-[#B42318]" : "text-[#5B6075]"}`}
          >
            {tf("丢包 {drops} · 失败 {fails}", { drops, fails })}
          </span>
        </div>
        <GatewaySparkline
          className={compact ? "" : "mt-auto"}
          samples={samples}
          maxVal={errMax}
          color={drops + fails > 0 ? "#D92D20" : "#D97706"}
          valueOf={readGwAnomalies}
          formatValue={(v) => tf("{count} 次", { count: Math.round(v) })}
          formatSample={formatGwAnomalySample}
        />
      </div>
    </div>
  );
}

const readP2PBw = (s: P2PSignalSample) => s.forwardedBytesPerSec || 0;
const readP2PRate = (s: P2PSignalSample) => s.directRatePercent || 0;
const readP2PRooms = (s: P2PSignalSample) => s.activeRooms || 0;

export function GatewayP2PSparklineGrid({
  gw,
  p2pMetrics,
  paddingClass = "p-6",
}: {
  gw: GatewayItem;
  p2pMetrics: GatewayP2PMetricsResponse | null;
  paddingClass?: string;
}) {
  const { t, tf } = useWebI18n();
  const samples = p2pMetrics?.samples ?? [];
  const bw = p2pMetrics?.forwardedBytesPerSec ?? 0;
  const limitBps =
    p2pMetrics?.bandwidthLimitBytesPerSec || (gw.p2p?.bandwidthLimitMB || 10) * 1024 * 1024;
  const bwMax = Math.max(limitBps, bw, ...samples.map(readP2PBw), 1024 * 1024);
  const rooms = p2pMetrics?.activeRooms ?? 0;
  const roomsMax = Math.max(4, rooms, ...samples.map(readP2PRooms));
  const onlinePeers = p2pMetrics?.onlinePeers ?? 0;
  const directRate = p2pMetrics?.directRatePercent ?? 0;
  const queueFull = p2pMetrics?.queueFullTotal ?? 0;
  const warnRatio = bwMax > 0 ? Math.min(0.95, (limitBps * 0.8) / bwMax) : undefined;
  const readQueue = () => queueFull;

  return (
    <div className={`grid grid-cols-1 gap-6 ${paddingClass} sm:grid-cols-2 lg:grid-cols-4`}>
      <div className="flex flex-col">
        <div className="mb-1.5 flex items-center justify-between gap-2 text-xs">
          <span className="font-medium text-[#14161F]">{t("中继带宽")}</span>
          <span className="font-mono text-[#5B6075] tabular-nums">
            {formatRateBytes(bw)} / {formatRateBytes(limitBps)}
          </span>
        </div>
        <MetricSparkline<P2PSignalSample>
          className="mt-auto"
          samples={samples}
          maxVal={bwMax}
          color="#2B3AE8"
          warnRatio={warnRatio}
          valueOf={readP2PBw}
          formatValue={formatRateBytes}
        />
      </div>

      <div className="flex flex-col">
        <div className="mb-1.5 flex items-center justify-between gap-2 text-xs">
          <span className="font-medium text-[#14161F]">{t("直连率")}</span>
          <span className="font-mono text-[#5B6075] tabular-nums">
            {onlinePeers > 0 ? `${directRate.toFixed(1)}%` : t("空闲")}
          </span>
        </div>
        <MetricSparkline<P2PSignalSample>
          className="mt-auto"
          samples={samples}
          maxVal={100}
          color="#16A34A"
          valueOf={readP2PRate}
          formatValue={(v) => `${v.toFixed(1)}%`}
        />
      </div>

      <div className="flex flex-col">
        <div className="mb-1.5 flex items-center justify-between gap-2 text-xs">
          <span className="font-medium text-[#14161F]">{t("活跃房间")}</span>
          <span className="font-mono text-[#5B6075] tabular-nums">{tf("{count} 房", { count: rooms })}</span>
        </div>
        <MetricSparkline<P2PSignalSample>
          className="mt-auto"
          samples={samples}
          maxVal={roomsMax}
          color="#0EA5E9"
          valueOf={readP2PRooms}
          formatValue={(v) => tf("{count} 房", { count: Math.round(v) })}
        />
      </div>

      <div className="flex flex-col">
        <div className="mb-1.5 flex items-center justify-between gap-2 text-xs">
          <span className="font-medium text-[#14161F]">{t("队列拥塞")}</span>
          <span
            className={`font-mono tabular-nums ${queueFull > 0 ? "font-medium text-[#B42318]" : "text-[#5B6075]"}`}
          >
            {tf("{count} 次", { count: queueFull })}
          </span>
        </div>
        <MetricSparkline<P2PSignalSample>
          className="mt-auto"
          samples={samples}
          maxVal={Math.max(4, queueFull)}
          color={queueFull > 0 ? "#D92D20" : "#D97706"}
          valueOf={readQueue}
          formatValue={(v) => tf("{count} 次", { count: Math.round(v) })}
        />
      </div>
    </div>
  );
}

export function GatewayMetricsCard({
  gw,
  samples,
  loading,
  windowValue,
  onWindowChange,
  showForwarding = true,
  showP2P = false,
  p2pMetrics = null,
}: {
  gw: GatewayItem;
  samples: GatewayMetricSample[];
  loading: boolean;
  windowValue: "15m" | "1h" | "6h";
  onWindowChange: (w: "15m" | "1h" | "6h") => void;
  showForwarding?: boolean;
  showP2P?: boolean;
  p2pMetrics?: GatewayP2PMetricsResponse | null;
}) {
  const { t, tf } = useWebI18n();
  const metricWindowItems = useMemo(
    () => GATEWAY_METRIC_WINDOWS.map((item) => ({ ...item, label: t(item.label) })),
    [t],
  );
  const sampleCount = showForwarding ? samples.length : (p2pMetrics?.samples?.length ?? 0);
  const dualRows = showForwarding && showP2P;

  return (
    <>
      <CardHeader
        title={t("实时监控")}
        description={`${tf("共 {count} 个采样点", { count: sampleCount })}${loading ? ` · ${t("刷新中…")}` : ""}`}
        actions={
          <Segmented
            label={t("监控时间范围")}
            value={windowValue}
            onChange={onWindowChange}
            items={metricWindowItems}
          />
        }
      />
      {showForwarding && (
        <div>
          {dualRows && (
            <div className="px-6 pt-4 text-xs font-medium text-[#8A90A6]">{t("转发")}</div>
          )}
          <GatewaySparklineGrid
            gw={gw}
            samples={samples}
            paddingClass={dualRows ? "px-6 pb-5 pt-2" : "p-6"}
          />
        </div>
      )}
      {showP2P && (
        <div className={dualRows ? "border-t border-[#EEF0F7]" : ""}>
          {dualRows && (
            <div className="px-6 pt-4 text-xs font-medium text-[#8A90A6]">P2P</div>
          )}
          <GatewayP2PSparklineGrid
            gw={gw}
            p2pMetrics={p2pMetrics}
            paddingClass={dualRows ? "px-6 pb-5 pt-2" : "p-6"}
          />
        </div>
      )}
    </>
  );
}

export function GatewayMetricsModal({
  gw,
  samples,
  loading,
  windowValue,
  onWindowChange,
  onClose,
}: {
  gw: GatewayItem | null;
  samples: GatewayMetricSample[];
  loading: boolean;
  windowValue: "15m" | "1h" | "6h";
  onWindowChange: (w: "15m" | "1h" | "6h") => void;
  onClose: () => void;
}) {
  const { t, tf } = useWebI18n();
  const metricWindowItems = useMemo(
    () => GATEWAY_METRIC_WINDOWS.map((item) => ({ ...item, label: t(item.label) })),
    [t],
  );
  return (
    <Modal
      open={Boolean(gw)}
      onClose={onClose}
      title={tf("接入监控 · {name}", { name: gw?.metadata.name ?? "" })}
      width="max-w-2xl"
    >
      {gw && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[#5B6075]">
            <Segmented
              label={t("监控时间范围")}
              value={windowValue}
              onChange={onWindowChange}
              items={metricWindowItems}
            />
            <span className="tabular-nums">
              {loading ? t("加载中…") : tf("共 {count} 个采样点", { count: samples.length })}
            </span>
          </div>
          <div className="rounded-xl bg-[#F7F8FC] p-4">
            <GatewaySparklineGrid gw={gw} samples={samples} compact />
          </div>
        </div>
      )}
    </Modal>
  );
}
