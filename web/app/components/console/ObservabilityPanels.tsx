"use client";

import { useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { FileText as LogIcon, Pencil, Send, Trash2, X } from "lucide-react";
import type { AlertItem } from "../../console/lib/types";
import { tenantServerRoute } from "../../console/lib/routes";
import {
  type AlertChannelItem,
  type NotificationDeliveryRecord,
  describeChannelType,
  formatAlertDuration,
  formatChannelDeliveryStatus,
  formatDateTime,
  formatSilenceRemaining,
  maskChannelUrl,
  sanitizeObservabilityText,
} from "../../console/lib/observability";
import { openFloatingToolbox } from "./FloatingToolbox";
import { Badge, Button, EmptyState, LinkButton, MoreMenu, Skeleton } from "./ui";
import { useWebI18n, trWeb, trfWeb } from "@/app/lib/i18n";

export type AlertRangeKey = "24h" | "7d" | "30d";

const RANGE_MS: Record<AlertRangeKey, number> = {
  "24h": 24 * 60 * 60 * 1000,
  "7d": 7 * 24 * 60 * 60 * 1000,
  "30d": 30 * 24 * 60 * 60 * 1000,
};

const RANGE_BUCKETS: Record<AlertRangeKey, number> = {
  "24h": 24,
  "7d": 14,
  "30d": 15,
};

function formatBucketEdge(ms: number, range: AlertRangeKey): string {
  const d = new Date(ms);
  const mon = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  const hh = String(d.getHours()).padStart(2, "0");
  const mm = String(d.getMinutes()).padStart(2, "0");
  return range === "24h" ? `${hh}:${mm}` : `${mon}-${day}`;
}

function resolveAlertTimeGroup(iso: string, nowMs: number): "today" | "week" | "earlier" {
  const ts = Date.parse(iso);
  if (Number.isNaN(ts)) return "earlier";
  const todayStart = new Date(nowMs);
  todayStart.setHours(0, 0, 0, 0);
  if (ts >= todayStart.getTime()) return "today";
  if (nowMs - ts <= 7 * 24 * 60 * 60 * 1000) return "week";
  return "earlier";
}

function alertScopeTag(a: AlertItem): string {
  if (a.resource === "nodes") return trWeb("平台计算节点");
  if (a.resource === "gateways") return trWeb("平台网络接入");
  return a.metadata.tenant ? trfWeb("工作区 · {tenant}", { tenant: a.metadata.tenant }) : trWeb("工作区");
}

// =========================================================================
// Shared A+D Fusion Alerts Timeline Panel (Histogram + Pinned Firing + Timeline)
// =========================================================================
export function AlertsTimelinePanel({
  allAlerts,
  filteredAlerts,
  loading,
  showScopeTag = false,
  sanitize = false,
  emptyTitle,
  emptyBody,
  onSelectAlert,
  onResetFilters,
}: {
  allAlerts: AlertItem[];
  filteredAlerts: AlertItem[];
  loading: boolean;
  showScopeTag?: boolean;
  sanitize?: boolean;
  emptyTitle?: string;
  emptyBody?: string;
  onSelectAlert: (alert: AlertItem) => void;
  onResetFilters?: () => void;
}) {
  const { t, tf } = useWebI18n();
  const [range, setRange] = useState<AlertRangeKey>("24h");
  const [rangeTouched, setRangeTouched] = useState(false);
  const [selectedBucket, setSelectedBucket] = useState<number | null>(null);

  useEffect(() => {
    if (rangeTouched || allAlerts.length === 0) return;
    const now = Date.now();
    const has24h = allAlerts.some((a) => {
      const ts = Date.parse(a.startsAt);
      return !Number.isNaN(ts) && now - ts <= RANGE_MS["24h"];
    });
    if (!has24h) {
      const has7d = allAlerts.some((a) => {
        const ts = Date.parse(a.startsAt);
        return !Number.isNaN(ts) && now - ts <= RANGE_MS["7d"];
      });
      setRange(has7d ? "7d" : "30d");
    }
  }, [allAlerts, rangeTouched]);

  const histogramModel = useMemo(() => {
    const count = RANGE_BUCKETS[range];
    const spanMs = RANGE_MS[range];
    const endMs = Date.now();
    const startMs = endMs - spanMs;
    const stepMs = spanMs / count;
    const buckets = Array.from({ length: count }, (_, idx) => ({
      idx,
      startMs: startMs + idx * stepMs,
      endMs: startMs + (idx + 1) * stepMs,
      total: 0,
      crit: 0,
      ids: new Set<string>(),
    }));
    for (const a of filteredAlerts) {
      const ts = Date.parse(a.startsAt);
      if (Number.isNaN(ts) || ts < startMs || ts > endMs) continue;
      const idx = Math.min(count - 1, Math.max(0, Math.floor((ts - startMs) / stepMs)));
      buckets[idx].total += 1;
      if (a.severity === "critical" && a.state === "firing") {
        buckets[idx].crit += 1;
      }
      buckets[idx].ids.add(a.metadata.name);
    }
    const maxCount = Math.max(...buckets.map((b) => b.total), 1);
    return { buckets, maxCount, startMs, endMs };
  }, [filteredAlerts, range]);

  const visibleAlerts = useMemo(() => {
    const bucket =
      selectedBucket !== null ? histogramModel.buckets[selectedBucket] ?? null : null;
    const base = bucket
      ? filteredAlerts.filter((a) => bucket.ids.has(a.metadata.name))
      : filteredAlerts;
    return [...base].sort((a, b) => Date.parse(b.startsAt) - Date.parse(a.startsAt));
  }, [filteredAlerts, selectedBucket, histogramModel]);

  const sections = useMemo(() => {
    const nowMs = Date.now();
    const firing: AlertItem[] = [];
    const today: AlertItem[] = [];
    const week: AlertItem[] = [];
    const earlier: AlertItem[] = [];
    for (const a of visibleAlerts) {
      if (a.state === "firing") {
        firing.push(a);
      } else {
        const grp = resolveAlertTimeGroup(a.startsAt, nowMs);
        if (grp === "today") today.push(a);
        else if (grp === "week") week.push(a);
        else earlier.push(a);
      }
    }
    return { firing, today, week, earlier };
  }, [visibleAlerts]);

  if (loading) {
    return (
      <div className="space-y-3 p-6">
        <Skeleton className="h-14 rounded-xl" />
        <Skeleton className="h-14 rounded-xl" />
        <Skeleton className="h-14 rounded-xl" />
      </div>
    );
  }

  const fmt = (raw?: string) => (sanitize ? sanitizeObservabilityText(raw || "") : raw || "");

  return (
    <div className="gp-content-in flex flex-1 flex-col">
      {allAlerts.length > 0 && (
        <div className="border-b border-[#EEF0F7] bg-[#FAFBFD]/70 px-5 py-3">
          <div className="mb-2 flex flex-wrap items-center justify-between gap-2 text-xs">
            <div className="flex flex-wrap items-center gap-2.5">
              <span className="font-medium text-[#3D4258]">{t("告警趋势")}</span>
              <div className="inline-flex rounded-md bg-[#EEF0F7]/90 p-0.5 text-[11px]">
                {(
                  [
                    { key: "24h", label: t("近 24 小时") },
                    { key: "7d", label: t("近 7 天") },
                    { key: "30d", label: t("近 30 天") },
                  ] as const
                ).map((opt) => (
                  <button
                    key={opt.key}
                    type="button"
                    onClick={() => {
                      setRangeTouched(true);
                      setRange(opt.key);
                      setSelectedBucket(null);
                    }}
                    className={`rounded px-2 py-0.5 font-medium transition-colors ${
                      range === opt.key
                        ? "bg-white text-[#14161F] shadow-xs"
                        : "text-[#697089] hover:text-[#14161F]"
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>
            <div className="flex items-center gap-3 text-[11px] text-[#8A90A6]">
              {selectedBucket !== null && histogramModel.buckets[selectedBucket] ? (
                <button
                  type="button"
                  onClick={() => setSelectedBucket(null)}
                  className="font-medium text-[var(--gp-accent)] hover:underline"
                >
                  {t("时段")} {formatBucketEdge(histogramModel.buckets[selectedBucket].startMs, range)} -{" "}
                  {formatBucketEdge(histogramModel.buckets[selectedBucket].endMs, range)} {t("· 清除筛选 ×")}
                </button>
              ) : (
                <>
                  <span className="inline-flex items-center gap-1">
                    <span className="h-2 w-2 rounded-xs bg-[#D92D20]/80" />
                    {t("严重")}
                  </span>
                  <span className="inline-flex items-center gap-1">
                    <span className="h-2 w-2 rounded-xs bg-[#F59E0B]/75" />
                    {t("预警 / 已恢复")}
                  </span>
                </>
              )}
            </div>
          </div>

          <div className="flex h-8 items-end gap-1" role="group" aria-label={t("告警趋势")}>
            {histogramModel.buckets.map((b) => {
              const isSel = selectedBucket === b.idx;
              const dim = selectedBucket !== null && !isSel;
              const edgeLabel = `${formatBucketEdge(b.startMs, range)} - ${formatBucketEdge(b.endMs, range)}`;
              if (b.total === 0) {
                return (
                  <div
                    key={b.idx}
                    title={tf("{edgeLabel}：0 条", { edgeLabel })}
                    className="flex h-full flex-1 flex-col justify-end"
                  >
                    <div className="h-[2px] w-full rounded-full bg-[#E5E8F2]" />
                  </div>
                );
              }
              const pct = Math.max(22, Math.round((b.total / histogramModel.maxCount) * 100));
              const barColor =
                b.crit > 0
                  ? "bg-[#D92D20]/80 hover:bg-[#D92D20]"
                  : "bg-[#F59E0B]/75 hover:bg-[#D97706]";
              return (
                <button
                  key={b.idx}
                  type="button"
                  onClick={() => setSelectedBucket(isSel ? null : b.idx)}
                  title={tf("{edgeLabel}：{total} 条告警（点击筛选）", { edgeLabel, total: b.total })}
                  aria-pressed={isSel}
                  className={`flex h-full flex-1 flex-col justify-end transition-opacity ${
                    dim ? "opacity-25 hover:opacity-75" : "opacity-100"
                  }`}
                >
                  <div
                    className={`gp-bar-grow w-full rounded-t-[2.5px] ${barColor} ${
                      isSel ? "ring-1 ring-[#14161F]" : ""
                    }`}
                    style={{ height: `${pct}%`, animationDelay: `${b.idx * 10}ms` }}
                  />
                </button>
              );
            })}
          </div>
          <div className="mt-1 flex justify-between font-mono text-[10.5px] tabular-nums text-[#8A90A6]">
            <span>{formatBucketEdge(histogramModel.startMs, range)}</span>
            <span>{t("现在")}</span>
          </div>
        </div>
      )}

      {visibleAlerts.length === 0 ? (
        <div className="flex flex-1 min-h-[360px] items-center justify-center">
          <EmptyState
            title={
              emptyTitle ||
              (allAlerts.length === 0 ? t("当前运行健康") : t("未检索到匹配的告警"))
            }
            body={
              emptyBody ||
              (allAlerts.length === 0
                ? t("所有运行实例与节点均处于安全阈值内。")
                : t("请尝试切换状态筛选、清除时段选择或更换关键词。"))
            }
            action={
              (selectedBucket !== null || onResetFilters) && allAlerts.length > 0 ? (
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => {
                    setSelectedBucket(null);
                    onResetFilters?.();
                  }}
                >
                  {t("重置筛选")}
                </Button>
              ) : undefined
            }
          />
        </div>
      ) : (
        <div className="divide-y divide-[#EEF0F7]">
          {sections.firing.length > 0 && (
            <div className="bg-[#FEF3F2]/30 px-5 py-4">
              <div className="mb-2.5 flex items-center gap-2 text-xs font-semibold text-[#B42318]">
                <span>{t("正在触发")}</span>
                <span className="font-mono tabular-nums">{sections.firing.length}</span>
              </div>
              <ol className="relative space-y-1 border-l border-[#FECDCA] pl-5">
                {sections.firing.map((a) => {
                  const muted = Boolean(a.silenced);
                  const critical = a.severity === "critical";
                  const dotCls = muted
                    ? "bg-[#94A3B8] ring-[#E2E8F0]"
                    : critical
                      ? "bg-[#D92D20] ring-[#FEE4E2]"
                      : "bg-[#F59E0B] ring-[#FEF0C7]";
                  return (
                    <li
                      key={a.metadata.name}
                      onClick={() => onSelectAlert(a)}
                      className="group relative -ml-2 cursor-pointer rounded-xl px-3 py-2.5 transition-colors hover:bg-white/95"
                    >
                      <span
                        className={`absolute -left-[17px] top-4 h-2.5 w-2.5 rounded-full ring-4 ${dotCls}`}
                      />
                      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
                        <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5">
                          <span
                            className={`font-mono text-xs font-semibold ${
                              critical ? "text-[#B42318]" : "text-[#B54708]"
                            }`}
                          >
                            {critical ? "P1" : "P2"}
                          </span>
                          <span className="text-[13.5px] font-semibold text-[#14161F]">
                            {fmt(a.title)}
                          </span>
                          {a.targetName && (
                            <span className="font-mono text-xs text-[#5B6075]">{a.targetName}</span>
                          )}
                          {showScopeTag && (
                            <span className="text-xs text-[#8A90A6]">{alertScopeTag(a)}</span>
                          )}
                          {a.condition && (
                            <span className="font-mono text-xs text-[#8A90A6]">{a.condition}</span>
                          )}
                          {muted && (
                            <span className="rounded bg-[#EEF0F7] px-1.5 py-0.5 text-[11px] font-medium text-[#5B6075]">
                              {t("免打扰")}
                            </span>
                          )}
                        </div>
                        <div className="flex shrink-0 items-center gap-2.5 text-xs tabular-nums">
                          <span
                            className={`font-mono font-semibold ${
                              critical ? "text-[#B42318]" : "text-[#B54708]"
                            }`}
                          >
                            {fmt(a.value) || t("超阈值")}
                          </span>
                          <span className="text-[#8A90A6] group-hover:hidden">
                            {muted
                              ? formatSilenceRemaining(a.silencedUntil)
                              : formatAlertDuration(a.startsAt, a.state)}
                          </span>
                          <span className="hidden font-medium text-[var(--gp-accent)] group-hover:inline">
                            {t("诊断 →")}
                          </span>
                        </div>
                      </div>
                      {a.summary && (
                        <p className="mt-0.5 truncate text-xs text-[#5B6075]">{fmt(a.summary)}</p>
                      )}
                    </li>
                  );
                })}
              </ol>
            </div>
          )}

          {(
            [
              { key: "today", label: t("今天"), items: sections.today },
              { key: "week", label: t("近 7 天"), items: sections.week },
              { key: "earlier", label: t("更早"), items: sections.earlier },
            ] as const
          )
            .filter((g) => g.items.length > 0)
            .map((grp) => (
              <div key={grp.key} className="px-5 py-4">
                <div className="mb-2.5 text-xs font-semibold text-[#697089]">{grp.label}</div>
                <ol className="relative space-y-1 border-l border-[#E3E6F2] pl-5">
                  {grp.items.map((a) => (
                    <li
                      key={a.metadata.name}
                      onClick={() => onSelectAlert(a)}
                      className="group relative -ml-2 cursor-pointer rounded-xl px-3 py-2.5 transition-colors hover:bg-white/90"
                    >
                      <span className="absolute -left-[17px] top-4 h-2.5 w-2.5 rounded-full bg-[#1F9D55] ring-4 ring-[#DCFAE6]" />
                      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
                        <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5">
                          <span className="text-[13.5px] font-semibold text-[#3D4258] group-hover:text-[#14161F]">
                            {fmt(a.title)}
                          </span>
                          {a.targetName && (
                            <span className="font-mono text-xs text-[#5B6075]">{a.targetName}</span>
                          )}
                          {showScopeTag && (
                            <span className="text-xs text-[#8A90A6]">{alertScopeTag(a)}</span>
                          )}
                          {a.condition && (
                            <span className="font-mono text-xs text-[#8A90A6]">{a.condition}</span>
                          )}
                        </div>
                        <div className="flex shrink-0 items-center gap-2.5 text-xs tabular-nums">
                          <span className="font-medium text-[#067647]">
                            {fmt(a.value) || t("已恢复正常")}
                          </span>
                          <span className="text-[#8A90A6] group-hover:hidden">
                            {formatAlertDuration(a.startsAt, a.state)}
                          </span>
                          <span className="hidden font-medium text-[var(--gp-accent)] group-hover:inline">
                            {t("详情 →")}
                          </span>
                        </div>
                      </div>
                      {a.summary && (
                        <p className="mt-0.5 truncate text-xs text-[#697089]">{fmt(a.summary)}</p>
                      )}
                    </li>
                  ))}
                </ol>
              </div>
            ))}
        </div>
      )}
    </div>
  );
}

// =========================================================================
// Shared Right-Side Slide-In Alert Detail Drawer
// =========================================================================
export function AlertDetailDrawer({
  alert,
  tenant,
  deliveries,
  sanitize = false,
  onClose,
  onInspectDelivery,
  onNavigateServer,
}: {
  alert: AlertItem | null;
  tenant?: string;
  deliveries: NotificationDeliveryRecord[];
  sanitize?: boolean;
  onClose: () => void;
  onInspectDelivery: (rec: NotificationDeliveryRecord) => void;
  onNavigateServer?: (alertTenant: string, serverName: string) => void;
}) {
  const { t, tf } = useWebI18n();
  useEffect(() => {
    if (!alert) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [alert, onClose]);

  if (!alert || typeof document === "undefined") return null;

  const fmt = (raw?: string) => (sanitize ? sanitizeObservabilityText(raw || "") : raw || "");
  const resolved = alert.state === "resolved";
  const muted = Boolean(alert.silenced) && !resolved;
  const critical = alert.severity === "critical";
  const levelCode = critical ? "P1" : "P2";
  const targetTenant = alert.metadata.tenant || tenant || "";

  return createPortal(
    <div
      className="gp-fade-in fixed inset-0 z-50 flex justify-end bg-[#14161F]/22 backdrop-blur-[1px]"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={fmt(alert.title)}
        onClick={(e) => e.stopPropagation()}
        className="gp-drawer-in flex h-full w-[min(460px,100vw)] flex-col border-l border-[#E3E6F2] bg-[#FAFBFD] shadow-2xl"
      >
        <div className="flex h-13 shrink-0 items-center justify-between gap-3 border-b border-[#E6E8F0] bg-white px-5">
          <div className="flex min-w-0 items-center gap-2">
            <span
              className={`rounded border px-1.5 py-0.5 font-mono text-[11px] font-semibold ${
                !resolved && !muted
                  ? critical
                    ? "border-[#FECDCA] bg-[#FEF3F2] text-[#B42318]"
                    : "border-[#FEDF89] bg-[#FFFAEB] text-[#B54708]"
                  : "border-[#E3E6F2] bg-[#F5F7FD] text-[#5B6075]"
              }`}
            >
              {levelCode}
            </span>
            <h3 className="truncate text-sm font-semibold text-[#14161F]">{fmt(alert.title)}</h3>
          </div>
          <button
            type="button"
            aria-label={t("关闭详情")}
            onClick={onClose}
            className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-[#697089] transition-colors hover:bg-[#F1F3F9] hover:text-[#14161F]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex-1 space-y-4 overflow-y-auto p-5 text-xs">
          <div className="flex flex-wrap items-center gap-2">
            {alert.targetName &&
              (alert.resource === "nodes" ? (
                <LinkButton
                  href={`/console/admin/nodes?node=${encodeURIComponent(alert.targetName)}`}
                  variant="primary"
                  size="sm"
                  className="flex-1"
                >
                  {t("查看节点")}
                </LinkButton>
              ) : alert.resource === "gateways" ? (
                <LinkButton
                  href={`/console/admin/gateways?gateway=${encodeURIComponent(alert.targetName)}`}
                  variant="primary"
                  size="sm"
                  className="flex-1"
                >
                  {t("查看网络接入")}
                </LinkButton>
              ) : onNavigateServer ? (
                <Button
                  variant="primary"
                  size="sm"
                  className="flex-1"
                  onClick={() => {
                    onClose();
                    onNavigateServer(targetTenant, alert.targetName);
                  }}
                >
                  {t("查看服务器")}
                </Button>
              ) : targetTenant ? (
                <LinkButton
                  href={tenantServerRoute(targetTenant, alert.targetName)}
                  variant="primary"
                  size="sm"
                  className="flex-1"
                >
                  {t("查看服务器")}
                </LinkButton>
              ) : null)}

            {alert.targetName && (
              <Button
                variant="secondary"
                size="sm"
                icon={<LogIcon className="h-3.5 w-3.5" />}
                className="flex-1"
                onClick={() => {
                  onClose();
                  if (alert.resource === "nodes" || alert.resource === "gateways") {
                    openFloatingToolbox({ tool: "logs", q: alert.targetName });
                  } else {
                    openFloatingToolbox({ tool: "logs", server: alert.targetName });
                  }
                }}
              >
                {t("追踪实时日志")}
              </Button>
            )}
          </div>

          <div className="grid grid-cols-2 gap-3 rounded-xl border border-[#EEF0F7] bg-white p-4 tabular-nums">
            <div className="min-w-0">
              <div className="text-[#8A90A6]">{t("关联对象")}</div>
              <div className="mt-0.5 truncate font-mono font-semibold text-[#14161F]">
                {alert.targetName || "-"}
              </div>
            </div>
            <div className="min-w-0">
              <div className="text-[#8A90A6]">{t("当前状态")}</div>
              <div
                className={`mt-0.5 truncate font-medium ${
                  resolved
                    ? "text-[#067647]"
                    : muted
                      ? "text-[#5B6075]"
                      : critical
                        ? "text-[#B42318]"
                        : "text-[#B54708]"
                }`}
              >
                {resolved
                  ? fmt(alert.value) || t("已恢复正常")
                  : muted
                    ? tf("免打扰中 · {v0}", { v0: formatSilenceRemaining(alert.silencedUntil) })
                    : tf("触发中 · {v0}", { v0: fmt(alert.value) || t("超阈值") })}
              </div>
            </div>
            <div className="min-w-0">
              <div className="text-[#8A90A6]">{t("评估条件")}</div>
              <div className="mt-0.5 truncate font-mono text-[#3D4258]">
                {alert.condition || "health_check"}
              </div>
            </div>
            <div className="min-w-0">
              <div className="text-[#8A90A6]">{muted ? t("免打扰剩余") : t("持续与恢复")}</div>
              <div className="mt-0.5 truncate text-[#3D4258]">
                {muted
                  ? formatSilenceRemaining(alert.silencedUntil)
                  : formatAlertDuration(alert.startsAt, alert.state)}
              </div>
            </div>
            <div className="col-span-2 border-t border-[#F1F3F9] pt-2.5">
              <div className="text-[#8A90A6]">{t("首次触发时间")}</div>
              <div className="mt-0.5 font-mono text-[#3D4258]">
                {formatDateTime(alert.startsAt)}
              </div>
            </div>
          </div>

          <div className="rounded-xl border border-[#EEF0F7] bg-white p-4">
            <div className="mb-1.5 font-medium text-[#3D4258]">{t("告警详情摘要")}</div>
            <p className="break-words leading-relaxed text-[#4B556B]">
              {fmt(alert.summary) || t("暂无附加摘要信息。")}
            </p>
          </div>

          <div className="rounded-xl border border-[#EEF0F7] bg-white p-4">
            <div className="mb-2 flex items-center justify-between">
              <span className="font-medium text-[#3D4258]">{t("关联通知推送")}</span>
              <span className="tabular-nums text-[#8A90A6]">{deliveries.length} {t("条")}</span>
            </div>
            {deliveries.length === 0 ? (
              <div className="text-[#8A90A6]">{t("未匹配到该告警的外部渠道推送记录")}</div>
            ) : (
              <div className="divide-y divide-[#F1F3F9]">
                {deliveries.map((rec) => {
                  const dot =
                    rec.status === "delivered"
                      ? "bg-[#1F9D55]"
                      : rec.status === "retrying"
                        ? "bg-[#F59E0B]"
                        : "bg-[#D92D20]";
                  return (
                    <button
                      key={rec.id}
                      type="button"
                      onClick={() => onInspectDelivery(rec)}
                      className="flex w-full items-center justify-between gap-3 py-2 text-left transition-colors first:pt-0 last:pb-0 hover:text-[var(--gp-accent)]"
                    >
                      <div className="flex min-w-0 items-center gap-2">
                        <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${dot}`} />
                        <span className="truncate font-medium text-[#14161F]">
                          {rec.channelName}
                        </span>
                        <span className="shrink-0 text-[#697089]">
                          {rec.status === "delivered"
                            ? t("已送达")
                            : rec.status === "retrying"
                              ? t("重试中")
                              : t("失败")}
                        </span>
                      </div>
                      <span className="shrink-0 font-mono tabular-nums text-[#8A90A6]">
                        {formatDateTime(rec.timestamp)}
                      </span>
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>,
    document.body,
  );
}

// =========================================================================
// Shared Fixed-Column Aligned Notification Channels Grid
// =========================================================================
export function ChannelsGridPanel({
  channels,
  loading,
  canManage,
  testingId,
  emptyTitle,
  emptyBody,
  onAdd,
  onOpenDeliveries,
  onTest,
  onEdit,
  onDelete,
}: {
  channels: AlertChannelItem[];
  loading: boolean;
  canManage: boolean;
  testingId: string | null;
  emptyTitle: string;
  emptyBody: string;
  onAdd?: () => void;
  onOpenDeliveries: (channelId: string) => void;
  onTest: (ch: AlertChannelItem) => void;
  onEdit: (ch: AlertChannelItem) => void;
  onDelete: (ch: AlertChannelItem) => void;
}) {
  const { t, tf } = useWebI18n();
  if (loading) {
    return (
      <div className="space-y-3 p-6">
        <Skeleton className="h-14 rounded-xl" />
        <Skeleton className="h-14 rounded-xl" />
      </div>
    );
  }

  if (channels.length === 0) {
    return (
      <div className="flex flex-1 items-center justify-center sm:min-h-[380px]">
        <EmptyState
          title={emptyTitle}
          body={emptyBody}
          action={
            canManage && onAdd ? (
              <Button variant="primary" onClick={onAdd}>
                {t("添加渠道")}
              </Button>
            ) : undefined
          }
        />
      </div>
    );
  }

  return (
    <div className="gp-content-in flex-1">
      <div className="hidden grid-cols-[minmax(0,1.7fr)_120px_104px_144px_124px] items-center gap-4 border-b border-[#EEF0F7] bg-[#FAFBFD]/70 px-5 py-2.5 text-xs font-medium text-[#697089] lg:grid">
        <span>{t("通知渠道")}</span>
        <span>{t("渠道类型")}</span>
        <span>{t("订阅级别")}</span>
        <span>{t("最近通知")}</span>
        <span className="text-right">{t("操作")}</span>
      </div>
      <div className="divide-y divide-[#EEF0F7]">
        {channels.map((ch) => {
          const st = formatChannelDeliveryStatus(ch);
          const typeText = describeChannelType(ch.type, ch.url);
          const sevText = ch.severity === "critical" ? t("仅严重告警") : t("全部告警");
          return (
            <div
              key={ch.id}
              onClick={() => onOpenDeliveries(ch.id)}
              className="grid cursor-pointer grid-cols-1 items-center gap-3 px-5 py-4 transition-colors hover:bg-[#FAFBFD] lg:grid-cols-[minmax(0,1.7fr)_120px_104px_144px_124px] lg:gap-4"
            >
              <div className="flex min-w-0 items-center gap-3">
                <span className={`h-2 w-2 shrink-0 rounded-full ${st.dotColor}`} />
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="truncate text-[13.5px] font-semibold text-[#14161F]">
                      {ch.name}
                    </span>
                    <Badge tone={st.badgeTone} className="shrink-0">
                      {st.badgeLabel}
                    </Badge>
                  </div>
                  <div
                    title={maskChannelUrl(ch.url)}
                    className="mt-0.5 truncate font-mono text-xs text-[#697089]"
                  >
                    {maskChannelUrl(ch.url)}
                  </div>
                  <div className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-[#5B6075] lg:hidden">
                    <span className="rounded bg-[#F2F4FA] px-1.5 py-0.5 text-[11px]">{typeText}</span>
                    <span className="rounded bg-[#F2F4FA] px-1.5 py-0.5 text-[11px]">{sevText}</span>
                    <span className={`text-[11px] font-medium tabular-nums ${st.deliveryTextColor}`}>
                      {st.deliveryLabel}
                    </span>
                  </div>
                </div>
              </div>

              <div
                title={typeText}
                className="hidden truncate text-[13px] text-[#3D4258] lg:block"
              >
                {typeText}
              </div>

              <div className="hidden whitespace-nowrap text-[13px] text-[#3D4258] lg:block">
                {sevText}
              </div>

              <div
                title={st.deliveryLabel}
                className={`hidden truncate text-[13px] font-medium tabular-nums lg:block ${st.deliveryTextColor}`}
              >
                {st.deliveryLabel}
              </div>

              <div
                className="flex shrink-0 items-center justify-end gap-1.5"
                onClick={(e) => e.stopPropagation()}
              >
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => onOpenDeliveries(ch.id)}
                >
                  {t("通知记录")}
                </Button>
                {canManage && (
                  <MoreMenu
                    label={tf("更多操作 ({name})", { name: ch.name })}
                    className="h-8 w-8 bg-transparent"
                    items={[
                      {
                        label: testingId === ch.id ? t("发送中...") : t("发送测试"),
                        icon: <Send className="h-4 w-4" />,
                        disabled: testingId === ch.id,
                        onSelect: () => onTest(ch),
                      },
                      {
                        label: t("编辑渠道"),
                        icon: <Pencil className="h-4 w-4" />,
                        onSelect: () => onEdit(ch),
                      },
                      {
                        label: t("删除渠道"),
                        icon: <Trash2 className="h-4 w-4" />,
                        danger: true,
                        onSelect: () => onDelete(ch),
                      },
                    ]}
                  />
                )}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

// =========================================================================
// Shared Fixed-Column Aligned Notification Deliveries Grid
// =========================================================================
export function DeliveriesGridPanel({
  deliveries,
  loading,
  showScope = false,
  sanitize = false,
  onSelectDelivery,
  emptyAction,
}: {
  deliveries: NotificationDeliveryRecord[];
  loading: boolean;
  showScope?: boolean;
  sanitize?: boolean;
  onSelectDelivery: (rec: NotificationDeliveryRecord) => void;
  emptyAction?: React.ReactNode;
}) {
  const { t, tf } = useWebI18n();
  if (loading) {
    return (
      <div className="space-y-3 p-6">
        <Skeleton className="h-12 rounded-xl" />
        <Skeleton className="h-12 rounded-xl" />
      </div>
    );
  }

  if (deliveries.length === 0) {
    return (
      <div className="flex flex-1 min-h-[380px] items-center justify-center">
        <EmptyState
          title={t("暂无通知记录")}
          body={t("当触发告警推送或发送测试通知时，投递状态与响应详情都会记录在此。")}
          action={emptyAction}
        />
      </div>
    );
  }

  const fmt = (raw?: string) => (sanitize ? sanitizeObservabilityText(raw || "") : raw || "");

  return (
    <div className="gp-content-in flex-1">
      <div className="hidden grid-cols-[152px_156px_minmax(0,1fr)_92px_64px] items-center gap-4 border-b border-[#EEF0F7] bg-[#FAFBFD]/70 px-5 py-2.5 text-xs font-medium text-[#697089] lg:grid">
        <span>{t("发送时间")}</span>
        <span>{t("通知渠道")}</span>
        <span>{t("推送内容")}</span>
        <span>{t("状态")}</span>
        <span className="text-right">{t("操作")}</span>
      </div>
      <div className="divide-y divide-[#EEF0F7]">
        {deliveries.map((rec) => {
          const badgeTone =
            rec.status === "delivered"
              ? "success"
              : rec.status === "retrying"
                ? "warning"
                : "danger";
          const badgeLabel =
            rec.status === "delivered"
              ? t("已送达")
              : rec.status === "retrying"
                ? t("重试中")
                : t("发送失败");
          return (
            <div
              key={rec.id}
              onClick={() => onSelectDelivery(rec)}
              className="group grid cursor-pointer grid-cols-1 items-center gap-2 px-4 py-3.5 transition-colors hover:bg-[#FAFBFD] sm:px-5 lg:grid-cols-[152px_156px_minmax(0,1fr)_92px_64px] lg:gap-4"
            >
              <div className="flex items-center justify-between gap-2 lg:block">
                <div className="whitespace-nowrap font-mono text-xs tabular-nums text-[#697089]">
                  {formatDateTime(rec.timestamp)}
                </div>
                <div className="whitespace-nowrap lg:hidden">
                  <Badge tone={badgeTone}>{badgeLabel}</Badge>
                </div>
              </div>

              <div className="min-w-0">
                <div className="truncate text-[13px] font-medium text-[#14161F]">
                  {rec.channelName}
                </div>
                <div className="truncate text-xs text-[#8A90A6]">
                  {showScope
                    ? `${rec.scope === "platform" ? t("平台全局") : rec.tenant || "admin"} · ${describeChannelType(rec.channelType)}`
                    : describeChannelType(rec.channelType)}
                </div>
              </div>

              <div className="min-w-0">
                <div className="truncate text-[13.5px] font-medium text-[#14161F]">
                  {fmt(rec.title)}
                </div>
                <div
                  className={`mt-0.5 truncate text-xs ${
                    rec.error ? "text-[#B42318]" : "text-[#697089]"
                  }`}
                >
                  {rec.error ? tf("异常：{v0}", { v0: fmt(rec.error) }) : fmt(rec.message) || "-"}
                </div>
              </div>

              <div className="hidden whitespace-nowrap lg:block">
                <Badge tone={badgeTone}>{badgeLabel}</Badge>
              </div>

              <div className="text-right text-xs font-medium text-[#697089] transition-colors group-hover:text-[var(--gp-accent)]">
                {t("详情 →")}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
