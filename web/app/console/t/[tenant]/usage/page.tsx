"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import {
  Archive,
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  ChevronLeft,
  ChevronRight,
  Cpu,
  Globe,
  HardDrive,
  Layers,
  Plus,
  Search,
  Server,
} from "lucide-react";
import { StorageIcon } from "../../../../components/console/icons";
import { useConsole } from "../../../ConsoleProvider";
import { formatCpu, formatGB, instanceHoldsCompute, parseNumericQuantity, phaseOf, resourceOf } from "../../../lib/format";
import { DEFAULT_GAME_COVER, gameCover, resolveRichApp } from "../../../lib/presets";
import { tenantRoute, tenantServerRoute } from "../../../lib/routes";
import { patchUrlParams } from "../../../lib/urlState";
import { QuotaChangesSection } from "../../../../components/console/usage/QuotaChangesSection";
import { SubscriptionSection } from "../../../../components/console/usage/SubscriptionSection";
import type {
  AppItem,
  InstanceItem,
  InstanceMeteringItem,
  QuotaPolicyChangeItem,
  TenantMeteringItem,
} from "../../../lib/types";
import { gameOf } from "../../../../components/console/servers/shared";
import {
  Badge,
  Button,
  Card,
  EmptyState,
  Input,
  LinkButton,
  Meter,
  Mono,
  PageHeader,
  PageTabs,
  Select,
  Skeleton,
  StatusPill,
  focusRing,
} from "../../../../components/console/ui";
import { useWebI18n, trWeb, trfWeb } from "@/app/lib/i18n";

const trimNum = (n: number) => (Number.isInteger(n) ? String(n) : n.toFixed(1));
const bytesToGiB = (bytes: number | undefined) => {
  const v = Number(bytes ?? 0);
  if (!Number.isFinite(v) || v <= 0) return 0;
  return Math.round((v / (1024 * 1024 * 1024)) * 100) / 100;
};
const formatRelaySpeed = (bps: number | undefined) => {
  const v = Number(bps ?? 0);
  if (!Number.isFinite(v) || v <= 0) return trWeb("标准");
  if (v >= 1024 * 1024) {
    const mb = v / (1024 * 1024);
    return `${Number.isInteger(mb) ? mb : mb.toFixed(1)} MB/s`;
  }
  return `${Math.round(v / 1024)} KB/s`;
};
const formatMeteringNum = (n: number | undefined) => {
  const val = Number(n ?? 0);
  if (!Number.isFinite(val) || val <= 0) return "0.0";
  if (val < 1) return val.toFixed(2).replace(/0$/, "");
  return val.toFixed(1);
};

const TOP_PALETTE = [
  { bar: "bg-[#2B3AE8]", dot: "bg-[#2B3AE8]" },
  { bar: "bg-[#0EA5E9]", dot: "bg-[#0EA5E9]" },
  { bar: "bg-[#8B5CF6]", dot: "bg-[#8B5CF6]" },
];

const OTHER_PALETTE = {
  bar: "bg-[#94A3B8]",
  dot: "bg-[#94A3B8]",
};

const PAGE_SIZE = 10;

type UsageTab = "quota" | "subscription" | "instances" | "metering" | "changes";
type SortField = "name" | "cpu" | "memory" | "storage";
type SortDir = "asc" | "desc";

interface ResourceSegment {
  name: string;
  value: number;
  label: string;
  tooltip?: string;
  color: { bar: string; dot: string };
}

/**
 * Top-3 + "其他 N 台" aggregation so the stacked bar and legend stay clean
 * whether the workspace has 2 servers or 100 servers.
 */
function buildTopSegments(
  instances: InstanceItem[],
  kind: "cpu" | "memory" | "storage",
  unit: string,
): ResourceSegment[] {
  const rows = instances
    .map((inst) => ({
      name: inst.metadata.name,
      value: parseNumericQuantity(resourceOf(inst, kind)),
    }))
    .filter((r) => r.value > 0)
    .sort((a, b) => b.value - a.value || a.name.localeCompare(b.name));

  const maxIndividual = rows.length <= 4 ? rows.length : 3;
  const top = rows.slice(0, maxIndividual);
  const rest = rows.slice(maxIndividual);

  const segments: ResourceSegment[] = top.map((r, idx) => ({
    name: r.name,
    value: r.value,
    label: `${trimNum(r.value)} ${unit}`,
    color: TOP_PALETTE[idx % TOP_PALETTE.length],
  }));

  if (rest.length > 0) {
    const restSum = rest.reduce((acc, r) => acc + r.value, 0);
    segments.push({
      name: trfWeb("其他 {length} 台", { length: rest.length }),
      value: restSum,
      label: `${trimNum(restSum)} ${unit}`,
      tooltip: rest.map((r) => `${r.name}: ${trimNum(r.value)} ${unit}`).join(" · "),
      color: OTHER_PALETTE,
    });
  }

  return segments;
}

function resolveMeteringGameInfo(
  inst: InstanceMeteringItem,
  instances: InstanceItem[],
  apps: AppItem[],
): { coverSrc: string; gameTitle: string } {
  const liveInst = instances.find((i) => i.metadata.name === inst.name);
  const liveGame = liveInst ? gameOf(liveInst, apps) : null;
  const matchedApp = resolveRichApp(inst.game, apps);
  const coverSrc = liveGame
    ? liveGame.cover
    : gameCover(inst.game || "custom", matchedApp?.coverImage);
  const gameTitle = liveGame
    ? liveGame.title
    : matchedApp?.displayName || inst.game || trWeb("自定义镜像");
  return { coverSrc, gameTitle };
}

export default function UsagePage() {
  const { t: tr, tf } = useWebI18n();
  const { quota, instances, apps, loading, tenant, tenantObj, canManageTenant, apiFetch } = useConsole();
  const showSkeleton = loading && instances.length === 0;

  const [tab, setTab] = useState<UsageTab>("quota");
  const [windowPeriod, setWindowPeriod] = useState<"30d" | "7d" | "24h">("30d");
  const [metering, setMetering] = useState<TenantMeteringItem | null>(null);
  const [meteringLoading, setMeteringLoading] = useState(false);
  const [meteringQuery, setMeteringQuery] = useState("");
  const [changes, setChanges] = useState<QuotaPolicyChangeItem[]>([]);
  const [changesTotal, setChangesTotal] = useState(0);
  const [changesLoading, setChangesLoading] = useState(false);
  const [changesPage, setChangesPage] = useState(1);

  // Table filter, sort & pagination state for high instance counts
  const [query, setQuery] = useState("");
  const [stateFilter, setStateFilter] = useState<"all" | "running" | "stopped">("all");
  const [sortField, setSortField] = useState<SortField>("cpu");
  const [sortDir, setSortDir] = useState<SortDir>("desc");
  const [page, setPage] = useState(1);

  const nameCollator = useMemo(
    () => new Intl.Collator(undefined, { numeric: true, sensitivity: "base" }),
    [],
  );

  useEffect(() => {
    if (typeof window === "undefined") return;
    const sp = new URLSearchParams(window.location.search);
    const t = sp.get("tab");
    const s = sp.get("status");
    if (t === "quota" || t === "subscription" || t === "instances" || t === "metering" || t === "changes") {
      setTab(t);
    } else if (s === "running" || s === "stopped") {
      setTab("instances");
    }
    const w = sp.get("window");
    if (w === "30d" || w === "7d" || w === "24h") setWindowPeriod(w);
    if (s === "running" || s === "stopped") setStateFilter(s);
  }, []);

  function updateUsageUrl(patch: Record<string, string | null>) {
    patchUrlParams(patch);
  }

  const loadMetering = useCallback(async () => {
    if (!tenant) return;
    setMeteringLoading(true);
    try {
      const res = await apiFetch(
        `/apis/core.gamepanel.io/v1/tenants/${encodeURIComponent(tenant)}/metering?window=${windowPeriod}`,
      );
      if (res.ok) {
        const data = await res.json();
        const item: TenantMeteringItem | null = Array.isArray(data?.items)
          ? (data.items[0] ?? null)
          : data?.metadata
            ? data
            : null;
        setMetering(item);
      }
    } catch {
      /* ignore */
    } finally {
      setMeteringLoading(false);
    }
  }, [apiFetch, tenant, windowPeriod]);

  useEffect(() => {
    if (tab === "metering") {
      void loadMetering();
    }
  }, [tab, loadMetering]);

  useEffect(() => {
    setChangesPage(1);
    setChanges([]);
    setChangesTotal(0);
  }, [tenant]);

  const loadChanges = useCallback(async () => {
    if (!tenant) return;
    setChangesLoading(true);
    try {
      const offset = (changesPage - 1) * PAGE_SIZE;
      const res = await apiFetch(
        `/apis/core.gamepanel.io/v1/tenants/${encodeURIComponent(tenant)}/quotachanges?limit=${PAGE_SIZE}&offset=${offset}`,
      );
      if (res.ok) {
        const data = await res.json();
        const items: QuotaPolicyChangeItem[] = Array.isArray(data?.items) ? data.items : [];
        setChanges(items);
        setChangesTotal(Number(data?.metadata?.totalCount ?? items.length));
      }
    } catch {
      /* ignore */
    } finally {
      setChangesLoading(false);
    }
  }, [apiFetch, tenant, changesPage]);

  useEffect(() => {
    if (tab === "changes") {
      void loadChanges();
    }
  }, [tab, loadChanges]);

  const computeInstances = useMemo(() => instances.filter(instanceHoldsCompute), [instances]);
  const cpuSegments = useMemo(() => buildTopSegments(computeInstances, "cpu", tr("核")), [computeInstances, tr]);
  const memSegments = useMemo(() => buildTopSegments(computeInstances, "memory", "GB"), [computeInstances]);
  const diskSegments = useMemo(() => buildTopSegments(instances, "storage", "GB"), [instances]);

  const runningCount = useMemo(
    () => instances.filter((inst) => phaseOf(inst) === "Running").length,
    [instances],
  );
  const stoppedCount = instances.length - runningCount;

  const filteredInstances = useMemo(() => {
    const q = query.trim().toLowerCase();
    return instances
      .filter((inst) => {
        const phase = phaseOf(inst);
        if (stateFilter === "running" && phase !== "Running") return false;
        if (stateFilter === "stopped" && phase === "Running") return false;
        if (!q) return true;
        const game = gameOf(inst, apps);
        return (
          inst.metadata.name.toLowerCase().includes(q) ||
          game.title.toLowerCase().includes(q) ||
          (inst.spec.image || "").toLowerCase().includes(q)
        );
      })
      .sort((a, b) => {
        let cmp = 0;
        if (sortField === "name") {
          cmp = nameCollator.compare(a.metadata.name, b.metadata.name);
        } else {
          const va = parseNumericQuantity(resourceOf(a, sortField));
          const vb = parseNumericQuantity(resourceOf(b, sortField));
          cmp = va - vb || nameCollator.compare(a.metadata.name, b.metadata.name);
        }
        return sortDir === "asc" ? cmp : -cmp;
      });
  }, [apps, instances, nameCollator, query, stateFilter, sortField, sortDir]);

  const filteredMeteringInstances = useMemo(() => {
    const list = metering?.instances || [];
    const q = meteringQuery.trim().toLowerCase();
    if (!q) return list;
    return list.filter((inst) => {
      const { gameTitle } = resolveMeteringGameInfo(inst, instances, apps);
      return inst.name.toLowerCase().includes(q) || gameTitle.toLowerCase().includes(q);
    });
  }, [apps, instances, metering, meteringQuery]);

  const totalPages = Math.max(1, Math.ceil(filteredInstances.length / PAGE_SIZE));
  const currentPage = Math.min(page, totalPages);
  const pagedInstances = useMemo(
    () => filteredInstances.slice((currentPage - 1) * PAGE_SIZE, currentPage * PAGE_SIZE),
    [filteredInstances, currentPage],
  );

  function toggleSort(field: SortField) {
    setPage(1);
    if (sortField === field) {
      setSortDir((d) => (d === "desc" ? "asc" : "desc"));
    } else {
      setSortField(field);
      setSortDir(field === "name" ? "asc" : "desc");
    }
  }

  const relayQuota = tenantObj?.status?.relay;

  const quotaRows = useMemo<
    Array<{
      key: string;
      icon: ReactNode;
      label: string;
      used: number;
      reserved?: number;
      max: number;
      unlimited?: boolean;
      unit: string;
      segments?: ResourceSegment[];
      breakdownText?: ReactNode;
    }>
  >(() => {
    const rows: Array<{
      key: string;
      icon: ReactNode;
      label: string;
      used: number;
      reserved?: number;
      max: number;
      unlimited?: boolean;
      unit: string;
      segments?: ResourceSegment[];
      breakdownText?: ReactNode;
    }> = [];
    if (relayQuota && (relayQuota.limitBytes > 0 || relayQuota.trafficUnlimited)) {
      const speedText =
        relayQuota.bandwidthUnlimited || relayQuota.maxBandwidthBps <= 0
          ? tr("不限速")
          : formatRelaySpeed(relayQuota.maxBandwidthBps);
      const roomText = relayQuota.roomsUnlimited
        ? tr("不限房间数")
        : tf("同时 {maxLeases} 个房间", { maxLeases: relayQuota.maxLeases });
      const p2pText = relayQuota.p2pEnabled ? tr(" · 含智能 P2P") : "";
      rows.push({
        key: "relayTraffic",
        icon: <Globe className="h-4 w-4" aria-hidden />,
        label: tr("公网中继流量"),
        used: bytesToGiB(relayQuota.usedBytes),
        max: relayQuota.trafficUnlimited ? 0 : bytesToGiB(relayQuota.limitBytes),
        unlimited: Boolean(relayQuota.trafficUnlimited),
        unit: "GB",
        breakdownText: relayQuota.exhausted ? (
          <span>
            {tr("单路限速")} {speedText} · {roomText}
            {p2pText} ·{" "}
            <button
              type="button"
              onClick={() => {
                setTab("subscription");
                patchUrlParams({ tab: "subscription" });
              }}
              className="font-medium text-[#2B3AE8] hover:underline"
            >
              {tr("前往套餐订阅扩容 →")}
            </button>
          </span>
        ) : (
          tf("单路限速 {speedText} · {roomText}{p2pText} · 每月 1 日重置", { speedText, roomText, p2pText })
        ),
      });
    }
    rows.push(
      {
        key: "cpu",
        icon: <Cpu className="h-4 w-4" aria-hidden />,
        label: tr("CPU（运行中）"),
        used: quota.cpu.used,
        reserved: quota.cpu.reserved,
        max: quota.cpu.max,
        unit: tr("核"),
        segments: cpuSegments,
      },
      {
        key: "memory",
        icon: <Layers className="h-4 w-4" aria-hidden />,
        label: tr("内存（运行中）"),
        used: quota.memory.used,
        reserved: quota.memory.reserved,
        max: quota.memory.max,
        unit: "GB",
        segments: memSegments,
      },
      {
        key: "storage",
        icon: <HardDrive className="h-4 w-4" aria-hidden />,
        label: tr("存储（已分配）"),
        used: quota.storage.used,
        reserved: quota.storage.reserved,
        max: quota.storage.max,
        unit: "GB",
        segments: diskSegments,
      },
      {
        key: "instances",
        icon: <Server className="h-4 w-4" aria-hidden />,
        label: tr("服务器数量（已创建）"),
        used: quota.instances.used,
        reserved: quota.instances.reserved,
        max: quota.instances.max,
        unit: tr("台"),
        breakdownText:
          instances.length > 0
            ? tf("运行中 {runningCount} 台 · 已停止 {stoppedCount} 台", { runningCount, stoppedCount })
            : tr("暂无服务器"),
      },
      {
        key: "backups",
        icon: <Archive className="h-4 w-4" aria-hidden />,
        label: tr("备份数量"),
        used: quota.backups.used,
        max: quota.backups.max,
        unit: tr("份"),
        breakdownText:
          quota.backups.used > 0 ? tf("已创建 {v0} 份备份", { v0: trimNum(quota.backups.used) }) : tr("暂无备份"),
      },
      {
        key: "backupStorage",
        icon: <StorageIcon className="h-4 w-4" aria-hidden />,
        label: tr("备份存储"),
        used: quota.backupStorage.used,
        max: quota.backupStorage.max,
        unit: "GB",
        breakdownText:
          quota.backupStorage.used > 0
            ? tf("已使用 {v0} GB", { v0: trimNum(quota.backupStorage.used) })
            : tr("暂无备份"),
      },
    );
    return rows;
  }, [quota, relayQuota, cpuSegments, memSegments, diskSegments, instances.length, runningCount, stoppedCount, tr, tf]);

  return (
    <div>
      <PageHeader
        title={tr("用量配额")}
        description={
          instances.length > 0 ? (
            <span className="inline-flex flex-wrap items-center gap-x-3.5 gap-y-1 tabular-nums">
              <span>
                {tr("服务器")} <strong className="font-semibold text-[#14161F]">{instances.length}</strong> {tr("台")}
              </span>
              <span className="h-3 w-px bg-[#DDE1EE]" aria-hidden />
              <span>
                {tr("运行中")} <strong className="font-semibold text-[#14161F]">{runningCount}</strong> {tr("台")}
              </span>
            </span>
          ) : (
            tr("暂无服务器")
          )
        }
        actions={
          canManageTenant ? (
            <LinkButton href={tenantRoute(tenant, "/new")} variant="primary" icon={<Plus className="h-4 w-4" />}>
              {tr("新建服务器")}
            </LinkButton>
          ) : undefined
        }
      />

      {/* Page Navigation Tabs + Contextual Filter Bar */}
      <PageTabs<UsageTab>
        className="mb-6"
        label={tr("视图")}
        value={tab}
        onChange={(v) => {
          setTab(v);
          updateUsageUrl({
            tab: v === "quota" ? null : v,
            ...(v !== "instances" ? { status: null } : {}),
            ...(v !== "metering" ? { window: null } : {}),
          });
        }}
        items={[
          { value: "quota", label: tr("配额使用") },
          { value: "subscription", label: tr("套餐订阅") },
          { value: "instances", label: tr("服务器明细") },
          { value: "metering", label: tr("用量计量") },
          { value: "changes", label: tr("变更记录") },
        ]}
        actions={
          tab === "instances" ? (
            <div className="grid w-full grid-cols-[112px_1fr] items-center gap-2 sm:flex sm:w-auto sm:flex-row sm:flex-wrap">
              <Select
                aria-label={tr("按运行状态筛选")}
                value={stateFilter}
                onChange={(e) => {
                  const next = e.target.value as "all" | "running" | "stopped";
                  setStateFilter(next);
                  setPage(1);
                  updateUsageUrl({ status: next === "all" ? null : next });
                }}
                className="w-full sm:w-32"
              >
                <option value="all">{tr("全部状态")}</option>
                <option value="running">{tr("运行中")}</option>
                <option value="stopped">{tr("已停止")}</option>
              </Select>
              <div className="relative min-w-0 sm:w-56">
                <Search
                  className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#8A90A6]"
                  aria-hidden
                />
                <Input
                  type="search"
                  aria-label={tr("搜索服务器或游戏")}
                  value={query}
                  onChange={(e) => {
                    setQuery(e.target.value);
                    setPage(1);
                  }}
                  placeholder={tr("搜索服务器或游戏...")}
                  className="pl-9"
                />
              </div>
            </div>
          ) : tab === "metering" ? (
            <div className="grid w-full grid-cols-[112px_1fr] items-center gap-2 sm:flex sm:w-auto sm:flex-row sm:flex-wrap">
              <Select
                aria-label={tr("统计周期")}
                value={windowPeriod}
                onChange={(e) => {
                  const w = e.target.value as "30d" | "7d" | "24h";
                  setWindowPeriod(w);
                  updateUsageUrl({ window: w === "30d" ? null : w });
                }}
                className="w-full sm:w-32"
              >
                <option value="30d">{tr("近 30 天")}</option>
                <option value="7d">{tr("近 7 天")}</option>
                <option value="24h">{tr("近 24 小时")}</option>
              </Select>
              <div className="relative min-w-0 sm:w-56">
                <Search
                  className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#8A90A6]"
                  aria-hidden
                />
                <Input
                  type="search"
                  aria-label={tr("搜索服务器或游戏")}
                  value={meteringQuery}
                  onChange={(e) => setMeteringQuery(e.target.value)}
                  placeholder={tr("搜索服务器或游戏...")}
                  className="pl-9"
                />
              </div>
            </div>
          ) : undefined
        }
      />

      {/* Single Primary Surface Card */}
      <Card className="overflow-hidden">
        {tab === "quota" ? (
          <>
            {showSkeleton ? (
              <div className="space-y-3 p-6">
                {Array.from({ length: 4 }).map((_, i) => (
                  <Skeleton key={i} className="h-12" />
                ))}
              </div>
            ) : (
              <>
                <div className="divide-y divide-[#EEF0F7] md:hidden">
                  {quotaRows.map((row) => {
                    const effectiveUsed = Math.max(row.used, row.reserved ?? 0);
                    const safeMax = row.max > 0 ? row.max : 0;
                    const clampedUsed = safeMax > 0 ? Math.min(safeMax, Math.max(0, effectiveUsed)) : 0;
                    const pct = safeMax > 0 ? Math.min(100, Math.round((effectiveUsed / safeMax) * 100)) : 0;
                    const remain = Math.max(0, Number(trimNum(safeMax)) - Number(trimNum(effectiveUsed)));
                    const pctToneClass =
                      pct >= 90 ? "text-[#B42318]" : pct >= 75 ? "text-[#B54708]" : "text-[#5B6075]";
                    return (
                      <div key={row.key} className="space-y-2 p-4">
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex items-center gap-2.5">
                            <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-[#EEF1FF] text-[#2B3AE8]">
                              {row.icon}
                            </span>
                            <span className="text-sm font-semibold text-[#14161F]">{row.label}</span>
                          </div>
                          <div className="text-right tabular-nums">
                            <span className="text-sm font-semibold text-[#14161F]">{trimNum(row.used)}</span>
                            <span className="ml-1 text-xs text-[#8A90A6]">
                              {row.unlimited ? tr("/ 不限") : `/ ${trimNum(row.max)} ${row.unit}`}
                            </span>
                          </div>
                        </div>
                        {!row.unlimited && <Meter label={row.label} used={clampedUsed} max={safeMax || 1} />}
                        <div className="flex items-center justify-between text-xs">
                          <span className={pctToneClass}>{row.unlimited ? tr("不限流量") : tf("已使用 {pct}%", { pct })}</span>
                          <span className="text-[#5B6075] tabular-nums">
                            {row.unlimited ? tr("剩余 不限") : tf("剩余 {v0} {unit}", { v0: trimNum(remain), unit: row.unit })}
                          </span>
                        </div>
                      </div>
                    );
                  })}
                </div>
                <div tabIndex={0} role="region" aria-label={tr("配额使用")} className="hidden overflow-x-auto md:block">
                  <table className="w-full min-w-[760px] text-sm">
                  <thead>
                    <tr className="border-b border-[#EEF0F7] text-left text-[13px] text-[#5B6075]">
                      <th scope="col" className="px-6 py-3.5 font-medium">{tr("项目")}</th>
                      <th scope="col" className="px-4 py-3.5 font-medium">{tr("已用 / 配额")}</th>
                      <th scope="col" className="px-4 py-3.5 font-medium">{tr("使用率")}</th>
                      <th scope="col" className="px-4 py-3.5 font-medium">{tr("剩余可用")}</th>
                      <th scope="col" className="px-6 py-3.5 font-medium">{tr("使用明细")}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#EEF0F7]">
                    {quotaRows.map((row) => {
                      const effectiveUsed = Math.max(row.used, row.reserved ?? 0);
                      const safeMax = row.max > 0 ? row.max : 0;
                      const clampedUsed = safeMax > 0 ? Math.min(safeMax, Math.max(0, effectiveUsed)) : 0;
                      const pct = safeMax > 0 ? Math.min(100, Math.round((effectiveUsed / safeMax) * 100)) : 0;
                      const remain = Math.max(0, Number(trimNum(safeMax)) - Number(trimNum(effectiveUsed)));
                      const terminatingHeld =
                        row.reserved !== undefined && row.reserved > row.used ? row.reserved - row.used : 0;
                      const pctToneClass =
                        pct >= 90 ? "text-[#B42318]" : pct >= 75 ? "text-[#B54708]" : "text-[#5B6075]";
                      const activeSegments = (row.segments || []).filter((s) => s.value > 0);

                      return (
                        <tr key={row.key} className="hover:bg-[#FAFBFE]">
                          <td className="px-6 py-4">
                            <div className="flex items-center gap-3">
                              <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-[#EEF1FF] text-[#2B3AE8]">
                                {row.icon}
                              </span>
                              <span className="font-semibold text-[#14161F]">{row.label}</span>
                            </div>
                          </td>
                          <td className="px-4 py-4 tabular-nums">
                            <div>
                              <span className="font-semibold text-[#14161F]">{trimNum(row.used)}</span>
                              <span className="ml-1 text-xs text-[#8A90A6]">
                                {row.unlimited ? tf("{unit} / 不限", { unit: row.unit }) : `/ ${trimNum(row.max)} ${row.unit}`}
                              </span>
                            </div>
                            {terminatingHeld > 0 && (
                              <div className="mt-0.5 text-xs text-[#B54708]">
                                {tr("释放中")} {trimNum(terminatingHeld)} {row.unit}
                              </div>
                            )}
                          </td>
                          <td className="px-4 py-4">
                            <div className="flex w-44 items-center gap-3">
                              {row.segments ? (
                                <div
                                  className="flex h-1.5 flex-1 gap-0.5 overflow-hidden rounded-full bg-[#E7EAF5]"
                                  role="meter"
                                  aria-label={row.label}
                                  aria-valuemin={0}
                                  aria-valuemax={safeMax}
                                  aria-valuenow={clampedUsed}
                                >
                                  {activeSegments.length > 0 && safeMax > 0 ? (
                                    activeSegments.map((seg) => {
                                      const segPct = Math.min(100, Math.max(2, (seg.value / safeMax) * 100));
                                      return (
                                        <div
                                          key={seg.name}
                                          title={seg.tooltip || `${seg.name}: ${seg.label}`}
                                          className={`h-full first:rounded-l-full last:rounded-r-full transition-[width] duration-500 ${seg.color.bar}`}
                                          style={{ width: `${segPct}%` }}
                                        />
                                      );
                                    })
                                  ) : pct > 0 ? (
                                    <div
                                      className="h-full rounded-full bg-[#2B3AE8] transition-[width] duration-500"
                                      style={{ width: `${pct}%` }}
                                    />
                                  ) : null}
                                </div>
                              ) : (
                                <Meter
                                  label={row.label}
                                  used={effectiveUsed}
                                  max={safeMax}
                                  hideHeader
                                  className="flex-1"
                                />
                              )}
                              <span className={`w-9 text-right font-mono text-xs font-semibold tabular-nums ${pctToneClass}`}>
                                {row.unlimited ? "—" : `${pct}%`}
                              </span>
                            </div>
                          </td>
                          <td className="px-4 py-4 tabular-nums">
                            {row.unlimited ? (
                              <span className="font-medium text-[#14161F]">{tr("不限")}</span>
                            ) : (
                              <>
                                <span className="font-medium text-[#14161F]">{trimNum(remain)}</span>
                                <span className="ml-1 text-xs text-[#8A90A6]">{row.unit}</span>
                              </>
                            )}
                          </td>
                          <td className="px-6 py-4">
                            {row.segments ? (
                              activeSegments.length > 0 ? (
                                <div className="flex flex-wrap items-center gap-x-3.5 gap-y-1 text-xs text-[#5B6075]">
                                  {activeSegments.map((seg) => (
                                    <span
                                      key={seg.name}
                                      title={seg.tooltip}
                                      className="inline-flex items-center gap-1.5"
                                    >
                                      <span className={`h-2 w-2 shrink-0 rounded-full ${seg.color.dot}`} aria-hidden />
                                      <span className="font-medium text-[#3D4258]">{seg.name}</span>
                                      <span className="tabular-nums text-[#8A90A6]">{seg.label}</span>
                                    </span>
                                  ))}
                                </div>
                              ) : (
                                <span className="text-xs text-[#8A90A6]">
                                  {instances.length > 0 && (row.key === "cpu" || row.key === "memory")
                                    ? tr("暂无运行中服务器（已停止不占算力）")
                                    : tr("暂无服务器")}
                                </span>
                              )
                            ) : (
                              <span className="text-xs text-[#5B6075]">{row.breakdownText}</span>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
              </>
            )}
          </>
        ) : tab === "instances" ? (
          <>
            {/* Mobile 3-Column KPI Strip (zero wrapping or trailing pipes) */}
            <div className="grid grid-cols-3 divide-x divide-[#EEF0F7] border-b border-[#EEF0F7] bg-[#FAFBFD] py-3 text-center tabular-nums sm:hidden">
              <div className="px-2">
                <div className="text-[11px] text-[#8A90A6]">{tr("运行中 CPU")}</div>
                <div className="mt-0.5 text-xs text-[#5B6075]">
                  <strong className="font-semibold text-[#14161F]">{trimNum(quota.cpu.used)}</strong>/{trimNum(quota.cpu.max)} {tr("核")}
                </div>
              </div>
              <div className="px-2">
                <div className="text-[11px] text-[#8A90A6]">{tr("运行中内存")}</div>
                <div className="mt-0.5 text-xs text-[#5B6075]">
                  <strong className="font-semibold text-[#14161F]">{trimNum(quota.memory.used)}</strong>/{trimNum(quota.memory.max)} GB
                </div>
              </div>
              <div className="px-2">
                <div className="text-[11px] text-[#8A90A6]">{tr("已分配存储")}</div>
                <div className="mt-0.5 text-xs text-[#5B6075]">
                  <strong className="font-semibold text-[#14161F]">{trimNum(quota.storage.used)}</strong>/{trimNum(quota.storage.max)} GB
                </div>
              </div>
            </div>

            {/* Desktop Horizontal Summary Strip */}
            <div className="hidden flex-wrap items-center gap-x-4 gap-y-1.5 border-b border-[#EEF0F7] px-6 py-3.5 text-[13px] tabular-nums sm:flex">
              <span className="text-[#8A90A6]">
                {tr("运行中 CPU")}{" "}
                <strong className="ml-0.5 font-semibold text-[#14161F]">{trimNum(quota.cpu.used)}</strong>/
                {trimNum(quota.cpu.max)} {tr("核")}
              </span>
              <span className="h-3 w-px bg-[#E6E9F4]" aria-hidden />
              <span className="text-[#8A90A6]">
                {tr("内存")}{" "}
                <strong className="ml-0.5 font-semibold text-[#14161F]">{trimNum(quota.memory.used)}</strong>/
                {trimNum(quota.memory.max)} GB
              </span>
              <span className="h-3 w-px bg-[#E6E9F4]" aria-hidden />
              <span className="text-[#8A90A6]">
                {tr("已分配存储")}{" "}
                <strong className="ml-0.5 font-semibold text-[#14161F]">{trimNum(quota.storage.used)}</strong>/
                {trimNum(quota.storage.max)} GB
              </span>
            </div>

            {showSkeleton ? (
              <div className="space-y-3 p-6">
                {Array.from({ length: 3 }).map((_, i) => (
                  <Skeleton key={i} className="h-12" />
                ))}
              </div>
            ) : instances.length === 0 ? (
              <EmptyState
                image="/landing/features/console.jpg"
                title={tr("还没有服务器")}
                body={tr("创建第一台服务器后，这里会显示它占用的 CPU、内存和存储。")}
                action={
                  canManageTenant ? (
                    <LinkButton href={tenantRoute(tenant, "/new")} variant="primary" icon={<Plus className="h-4 w-4" />}>
                      {tr("新建服务器")}
                    </LinkButton>
                  ) : undefined
                }
              />
            ) : filteredInstances.length === 0 ? (
              <div className="px-6 py-12 text-center text-sm text-[#8A90A6]">
                {tr("没有匹配的服务器，请尝试调整筛选条件或搜索关键词。")}
              </div>
            ) : (
              <>
                {/* Mobile Uniform Instance Allocation Cards */}
                <div className="divide-y divide-[#EEF0F7] md:hidden">
                  {pagedInstances.map((inst) => {
                    const game = gameOf(inst, apps);
                    const cpu = resourceOf(inst, "cpu");
                    const mem = resourceOf(inst, "memory");
                    const disk = resourceOf(inst, "storage");
                    return (
                      <div key={inst.metadata.name} className="space-y-2.5 px-4 py-3.5">
                        <div className="flex items-center justify-between gap-2.5">
                          <div className="flex min-w-0 flex-1 items-center gap-3">
                            {/* eslint-disable-next-line @next/next/no-img-element */}
                            <img
                              src={game.cover}
                              onError={(e) => {
                                if (!e.currentTarget.src.endsWith(DEFAULT_GAME_COVER)) {
                                  e.currentTarget.src = DEFAULT_GAME_COVER;
                                }
                              }}
                              alt=""
                              className="h-9 w-9 shrink-0 rounded-xl object-cover ring-1 ring-[#14161F]/10"
                            />
                            <div className="min-w-0 flex-1">
                              <Link
                                href={tenantServerRoute(tenant, inst.metadata.name)}
                                className={`block truncate rounded text-sm font-semibold text-[#14161F] hover:text-[#2B3AE8] ${focusRing}`}
                              >
                                {inst.metadata.name}
                              </Link>
                              <div className="truncate text-xs leading-5 text-[#8A90A6]">{game.title}</div>
                            </div>
                          </div>
                          <div className="shrink-0">
                            <StatusPill phase={phaseOf(inst)} />
                          </div>
                        </div>
                        <div className="grid grid-cols-3 gap-2 rounded-xl bg-[#F7F8FC] px-3 py-2 text-xs">
                          <div className="min-w-0">
                            <div className="text-[11px] text-[#8A90A6]">CPU</div>
                            <ShareMetric
                              text={cpu ? formatCpu(cpu) : "—"}
                              value={parseNumericQuantity(cpu)}
                              max={quota.cpu.max}
                            />
                          </div>
                          <div className="min-w-0">
                            <div className="text-[11px] text-[#8A90A6]">{tr("内存")}</div>
                            <ShareMetric
                              text={mem ? formatGB(mem) : "—"}
                              value={parseNumericQuantity(mem)}
                              max={quota.memory.max}
                            />
                          </div>
                          <div className="min-w-0">
                            <div className="text-[11px] text-[#8A90A6]">{tr("存储")}</div>
                            <ShareMetric
                              text={disk ? formatGB(disk) : "—"}
                              value={parseNumericQuantity(disk)}
                              max={quota.storage.max}
                            />
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>

                {/* Desktop 5-Column Instance Table */}
                <div tabIndex={0} role="region" aria-label={tr("服务器明细")} className="hidden overflow-x-auto md:block">
                  <table className="w-full min-w-[720px] text-sm">
                    <thead>
                      <tr className="border-b border-[#EEF0F7] text-left text-[13px] text-[#5B6075]">
                        <SortableTh
                          label={tr("服务器")}
                          active={sortField === "name"}
                          dir={sortDir}
                          onClick={() => toggleSort("name")}
                          className="px-6"
                        />
                        <th scope="col" className="px-4 py-3.5 text-left text-[13px] font-medium text-[#5B6075]">
                          {tr("状态")}
                        </th>
                        <SortableTh
                          label="CPU"
                          active={sortField === "cpu"}
                          dir={sortDir}
                          onClick={() => toggleSort("cpu")}
                        />
                        <SortableTh
                          label={tr("内存")}
                          active={sortField === "memory"}
                          dir={sortDir}
                          onClick={() => toggleSort("memory")}
                        />
                        <SortableTh
                          label={tr("存储")}
                          active={sortField === "storage"}
                          dir={sortDir}
                          onClick={() => toggleSort("storage")}
                          className="px-6"
                        />
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#EEF0F7]">
                      {pagedInstances.map((inst) => {
                        const game = gameOf(inst, apps);
                        const cpu = resourceOf(inst, "cpu");
                        const mem = resourceOf(inst, "memory");
                        const disk = resourceOf(inst, "storage");
                        return (
                          <tr key={inst.metadata.name} className="hover:bg-[#FAFBFE]">
                            <td className="px-6 py-4">
                              <div className="flex items-center gap-3">
                                {/* eslint-disable-next-line @next/next/no-img-element */}
                                <img
                                  src={game.cover}
                                  onError={(e) => {
                                    if (!e.currentTarget.src.endsWith(DEFAULT_GAME_COVER)) {
                                      e.currentTarget.src = DEFAULT_GAME_COVER;
                                    }
                                  }}
                                  alt=""
                                  className="h-9 w-9 shrink-0 rounded-xl object-cover ring-1 ring-[#14161F]/10"
                                />
                                <div className="min-w-0">
                                  <Link
                                    href={tenantServerRoute(tenant, inst.metadata.name)}
                                    className={`rounded font-semibold text-[#14161F] hover:text-[#2B3AE8] ${focusRing}`}
                                  >
                                    {inst.metadata.name}
                                  </Link>
                                  <div className="text-[12px] text-[#8A90A6]">{game.title}</div>
                                </div>
                              </div>
                            </td>
                            <td className="px-4 py-4">
                              <StatusPill phase={phaseOf(inst)} />
                            </td>
                            <td className="px-4 py-4">
                              <ShareMetric
                                text={cpu ? formatCpu(cpu) : "—"}
                                value={parseNumericQuantity(cpu)}
                                max={quota.cpu.max}
                              />
                            </td>
                            <td className="px-4 py-4">
                              <ShareMetric
                                text={mem ? formatGB(mem) : "—"}
                                value={parseNumericQuantity(mem)}
                                max={quota.memory.max}
                              />
                            </td>
                            <td className="px-6 py-4">
                              <ShareMetric
                                text={disk ? formatGB(disk) : "—"}
                                value={parseNumericQuantity(disk)}
                                max={quota.storage.max}
                              />
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>

                {totalPages > 1 && (
                  <div className="flex flex-col items-center justify-between gap-2 border-t border-[#EEF0F7] bg-[#F9FAFE] px-4 py-3 text-xs text-[#5B6075] sm:flex-row sm:px-6">
                    <span>
                      {tr("显示第")} {(currentPage - 1) * PAGE_SIZE + 1}–{Math.min(currentPage * PAGE_SIZE, filteredInstances.length)} {tr("台，共")} {filteredInstances.length} {tr("台")}
                    </span>
                    <div className="flex items-center gap-1.5">
                      <Button
                        size="sm"
                        variant="secondary"
                        disabled={currentPage <= 1}
                        icon={<ChevronLeft className="h-3.5 w-3.5" />}
                        onClick={() => setPage((p) => Math.max(1, p - 1))}
                      >
                        {tr("上一页")}
                      </Button>
                      <span className="px-2 font-medium tabular-nums text-[#14161F]">
                        {currentPage} / {totalPages}
                      </span>
                      <Button
                        size="sm"
                        variant="secondary"
                        disabled={currentPage >= totalPages}
                        onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                      >
                        {tr("下一页")}
                        <ChevronRight className="ml-1 h-3.5 w-3.5" />
                      </Button>
                    </div>
                  </div>
                )}
              </>
            )}
          </>
        ) : tab === "metering" ? (
          <>
            {/* Mobile 3-Column Metering KPI Strip */}
            <div className="grid grid-cols-3 divide-x divide-[#EEF0F7] border-b border-[#EEF0F7] bg-[#FAFBFD] py-3 text-center tabular-nums sm:hidden">
              <div className="px-2">
                <div className="text-[11px] text-[#8A90A6]">{tr("CPU 核时")}</div>
                <div className="mt-0.5 truncate text-xs font-semibold text-[#14161F]">
                  {formatMeteringNum(metering?.cpuCoreHours)}
                </div>
              </div>
              <div className="px-2">
                <div className="text-[11px] text-[#8A90A6]">{tr("内存 GiB·h")}</div>
                <div className="mt-0.5 truncate text-xs font-semibold text-[#14161F]">
                  {formatMeteringNum(metering?.memoryGiBHours)}
                </div>
              </div>
              <div className="px-2">
                <div className="text-[11px] text-[#8A90A6]">{tr("存储 GiB·h")}</div>
                <div className="mt-0.5 truncate text-xs font-semibold text-[#14161F]">
                  {formatMeteringNum(metering?.storageGiBHours)}
                </div>
              </div>
            </div>

            {/* Desktop Horizontal Metering Strip */}
            <div className="hidden flex-wrap items-center gap-x-4 gap-y-1.5 border-b border-[#EEF0F7] px-6 py-3.5 text-[13px] tabular-nums sm:flex">
              <span className="text-[#8A90A6]">
                CPU{" "}
                <strong className="ml-0.5 font-semibold text-[#14161F]">
                  {formatMeteringNum(metering?.cpuCoreHours)}
                </strong>{" "}
                {tr("核时")}
              </span>
              <span className="h-3 w-px bg-[#E6E9F4]" aria-hidden />
              <span className="text-[#8A90A6]">
                {tr("内存")}{" "}
                <strong className="ml-0.5 font-semibold text-[#14161F]">
                  {formatMeteringNum(metering?.memoryGiBHours)}
                </strong>{" "}
                GiB·h
              </span>
              <span className="h-3 w-px bg-[#E6E9F4]" aria-hidden />
              <span className="text-[#8A90A6]">
                {tr("存储")}{" "}
                <strong className="ml-0.5 font-semibold text-[#14161F]">
                  {formatMeteringNum(metering?.storageGiBHours)}
                </strong>{" "}
                GiB·h
              </span>
            </div>

            {meteringLoading && !metering ? (
              <div className="space-y-3 p-6">
                {[0, 1, 2].map((i) => (
                  <Skeleton key={i} className="h-12" />
                ))}
              </div>
            ) : !metering?.instances?.length ? (
              <EmptyState
                image="/landing/features/console.jpg"
                title={tr("暂无计量记录")}
                body={tr("创建并运行服务器后，这里会实时统计每台服务器的 CPU 核时、内存与存储消耗。")}
              />
            ) : filteredMeteringInstances.length === 0 ? (
              <EmptyState image={null} size="sm" title={tr("没有匹配的服务器")} body={tr("请尝试更换搜索关键词。")} />
            ) : (
              <>
                {/* Mobile Uniform Metering Cards */}
                <div className="divide-y divide-[#EEF0F7] md:hidden">
                  {filteredMeteringInstances.map((inst) => {
                    const { coverSrc, gameTitle } = resolveMeteringGameInfo(inst, instances, apps);
                    return (
                      <div key={inst.name} className="space-y-2.5 px-4 py-3.5">
                        <div className="flex items-center justify-between gap-2.5">
                          <div className="flex min-w-0 flex-1 items-center gap-3">
                            {/* eslint-disable-next-line @next/next/no-img-element */}
                            <img
                              src={coverSrc}
                              onError={(e) => {
                                if (!e.currentTarget.src.endsWith(DEFAULT_GAME_COVER)) {
                                  e.currentTarget.src = DEFAULT_GAME_COVER;
                                }
                              }}
                              alt=""
                              className="h-9 w-9 shrink-0 rounded-xl object-cover ring-1 ring-[#14161F]/10"
                            />
                            <div className="min-w-0 flex-1">
                              {inst.phase === "Deleted" ? (
                                <span className="block truncate text-sm font-semibold text-[#5B6075]">{inst.name}</span>
                              ) : (
                                <Link
                                  href={tenantServerRoute(tenant, inst.name)}
                                  className={`block truncate rounded text-sm font-semibold text-[#14161F] hover:text-[#2B3AE8] ${focusRing}`}
                                >
                                  {inst.name}
                                </Link>
                              )}
                              <div className="truncate text-xs leading-5 text-[#8A90A6]">
                                {gameTitle} · {formatCpu(inst.cpu)} / {formatGB(inst.memory)}
                              </div>
                            </div>
                          </div>
                          <Badge
                            className="shrink-0 whitespace-nowrap"
                            tone={
                              inst.phase === "Running"
                                ? "success"
                                : inst.phase === "Deleted"
                                  ? "warning"
                                  : "neutral"
                            }
                          >
                            {inst.phase === "Running"
                              ? tr("运行中")
                              : inst.phase === "Deleted"
                                ? tr("已删除")
                                : tr("已停止")}
                          </Badge>
                        </div>
                        <div className="grid grid-cols-3 gap-2 rounded-xl bg-[#F7F8FC] px-3 py-2 text-xs tabular-nums">
                          <div className="min-w-0">
                            <div className="text-[11px] text-[#8A90A6]">{tr("CPU 核时")}</div>
                            <Mono className="block truncate font-semibold text-[#14161F]">
                              {formatMeteringNum(inst.cpuCoreHours)}
                            </Mono>
                          </div>
                          <div className="min-w-0">
                            <div className="text-[11px] text-[#8A90A6]">{tr("内存 GiB·h")}</div>
                            <Mono className="block truncate font-semibold text-[#14161F]">
                              {formatMeteringNum(inst.memoryGiBHours)}
                            </Mono>
                          </div>
                          <div className="min-w-0">
                            <div className="text-[11px] text-[#8A90A6]">{tr("存储 GiB·h")}</div>
                            <Mono className="block truncate font-semibold text-[#14161F]">
                              {formatMeteringNum(inst.storageGiBHours)}
                            </Mono>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>

                {/* Desktop 5-Column Metering Table */}
                <div tabIndex={0} role="region" aria-label={tr("用量明细")} className="hidden overflow-x-auto md:block">
                  <table className="w-full min-w-[720px] text-sm">
                  <thead>
                    <tr className="border-b border-[#EEF0F7] text-left text-[13px] text-[#5B6075]">
                      <th scope="col" className="px-6 py-3.5 font-medium">{tr("服务器")}</th>
                      <th scope="col" className="px-4 py-3.5 font-medium">{tr("状态")}</th>
                      <th scope="col" className="px-4 py-3.5 font-medium">{tr("CPU 核时")}</th>
                      <th scope="col" className="px-4 py-3.5 font-medium">{tr("内存计量")}</th>
                      <th scope="col" className="px-6 py-3.5 font-medium">{tr("存储计量")}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#EEF0F7]">
                    {filteredMeteringInstances.map((inst) => {
                      const { coverSrc, gameTitle } = resolveMeteringGameInfo(inst, instances, apps);
                      return (
                        <tr key={inst.name} className="hover:bg-[#FAFBFE]">
                          <td className="px-6 py-4">
                            <div className="flex items-center gap-3">
                              {/* eslint-disable-next-line @next/next/no-img-element */}
                              <img
                                src={coverSrc}
                                onError={(e) => {
                                  if (!e.currentTarget.src.endsWith(DEFAULT_GAME_COVER)) {
                                    e.currentTarget.src = DEFAULT_GAME_COVER;
                                  }
                                }}
                                alt=""
                                className="h-9 w-9 shrink-0 rounded-xl object-cover ring-1 ring-[#14161F]/10"
                              />
                              <div className="min-w-0">
                                {inst.phase === "Deleted" ? (
                                  <span className="font-semibold text-[#5B6075]">{inst.name}</span>
                                ) : (
                                  <Link
                                    href={tenantServerRoute(tenant, inst.name)}
                                    className={`rounded font-semibold text-[#14161F] hover:text-[#2B3AE8] ${focusRing}`}
                                  >
                                    {inst.name}
                                  </Link>
                                )}
                                <div className="mt-0.5 text-[12px] text-[#8A90A6]">
                                  {gameTitle} · {formatCpu(inst.cpu)} / {formatGB(inst.memory)}
                                </div>
                              </div>
                            </div>
                          </td>
                          <td className="px-4 py-4">
                            <Badge
                              tone={
                                inst.phase === "Running"
                                  ? "success"
                                  : inst.phase === "Deleted"
                                    ? "warning"
                                    : "neutral"
                              }
                            >
                              {inst.phase === "Running"
                                ? tr("运行中")
                                : inst.phase === "Deleted"
                                  ? tr("已删除")
                                  : tr("已停止")}
                            </Badge>
                          </td>
                          <td className="px-4 py-4 tabular-nums">
                            <Mono className="font-semibold text-[#14161F]">{formatMeteringNum(inst.cpuCoreHours)}</Mono>
                            <span className="ml-1 text-[12px] text-[#8A90A6]">{tr("核时")}</span>
                          </td>
                          <td className="px-4 py-4 tabular-nums">
                            <Mono className="font-semibold text-[#14161F]">{formatMeteringNum(inst.memoryGiBHours)}</Mono>
                            <span className="ml-1 text-[12px] text-[#8A90A6]">GiB·h</span>
                          </td>
                          <td className="px-6 py-4 tabular-nums">
                            <Mono className="font-semibold text-[#14161F]">{formatMeteringNum(inst.storageGiBHours)}</Mono>
                            <span className="ml-1 text-[12px] text-[#8A90A6]">GiB·h</span>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
                </div>
              </>
            )}
          </>
        ) : tab === "subscription" ? (
          <SubscriptionSection
            tenant={tenant}
            tenantObj={tenantObj}
            canManageTenant={canManageTenant}
          />
        ) : (
          <QuotaChangesSection
            tenant={tenant}
            changes={changes}
            total={changesTotal}
            loading={changesLoading}
            page={changesPage}
            pageSize={PAGE_SIZE}
            onPageChange={setChangesPage}
          />
        )}
      </Card>
    </div>
  );
}

function SortableTh({
  label,
  active,
  dir,
  onClick,
  className = "px-4",
}: {
  label: string;
  active: boolean;
  dir: SortDir;
  onClick: () => void;
  className?: string;
}) {
  return (
    <th
      scope="col"
      aria-sort={active ? (dir === "asc" ? "ascending" : "descending") : undefined}
      className="p-0 font-medium"
    >
      <button
        type="button"
        onClick={onClick}
        className={`flex min-h-[44px] w-full items-center gap-1 ${className} py-3 text-left text-[13px] transition-colors hover:text-[#14161F] ${
          active ? "font-semibold text-[#14161F]" : "text-[#5B6075]"
        } ${focusRing}`}
      >
        <span>{label}</span>
        {active ? (
          dir === "desc" ? (
            <ArrowDown className="h-3.5 w-3.5 text-[#2B3AE8]" aria-hidden="true" />
          ) : (
            <ArrowUp className="h-3.5 w-3.5 text-[#2B3AE8]" aria-hidden="true" />
          )
        ) : (
          <ArrowUpDown className="h-3 w-3 opacity-50" aria-hidden="true" />
        )}
      </button>
    </th>
  );
}

function ShareMetric({
  text,
  value,
  max,
}: {
  text: string;
  value: number;
  max: number;
}) {
  const pct = max > 0 ? Math.min(100, (value / max) * 100) : 0;
  return (
    <div className="inline-flex items-baseline gap-1.5 tabular-nums">
      <span className="font-semibold text-[#14161F]">{text}</span>
      <span className="font-mono text-[12px] text-[#8A90A6]">{trimNum(pct)}%</span>
    </div>
  );
}
