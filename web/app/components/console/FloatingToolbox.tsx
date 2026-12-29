"use client";

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
  type SelectHTMLAttributes,
  type UIEvent,
} from "react";
import { usePathname } from "next/navigation";
import {
  ChevronRight,
  Clock,
  Download,
  Loader2,
  RefreshCw,
  RotateCw,
  Search,
  Terminal,
  Wrench,
  X,
} from "lucide-react";
import { LogIcon } from "./icons";
import { useConsole } from "../../console/ConsoleProvider";
import { isTenantServerDetailPath } from "../../console/lib/routes";
import {
  describeAuditAction,
  describeAuditMethodPath,
  describeAuditTarget,
  downloadCSV,
  formatAuditActor,
  formatDateTime,
  formatLogMessage,
  formatLogTime,
  parseLogPresentation,
  prettyAuditPayload,
  summarizeUserAgent,
} from "../../console/lib/observability";
import type { AuditEventItem, PlatformLogEntry } from "../../console/lib/types";
import {
  InteractiveTerminal,
  type InteractiveTerminalHandle,
  type TerminalConnectionStatus,
} from "./servers/InteractiveTerminal";
import { TimelineHistogram, filterByHistogramBucket, type HistogramBucket } from "./TimelineHistogram";
import {
  Badge,
  Button,
  CopyButton,
  EmptyState,
  Segmented,
  Select,
  Skeleton,
  focusRing,
} from "./ui";
import { useWebI18n, trWeb, trfWeb } from "@/app/lib/i18n";

export type ToolboxTool = "logs" | "audits" | "terminal";

export interface OpenToolboxDetail {
  tool?: ToolboxTool;
  menu?: boolean;
  server?: string;
  node?: string;
  gateway?: string;
  service?: string;
  q?: string;
}

export interface ToolboxDirectoryItem {
  key: string;
  icon: ReactNode;
  title: string;
  description?: string;
  active?: boolean;
  onSelect: () => void;
}

export interface ToolboxDirectoryGroup {
  title: string;
  badge?: ReactNode;
  items: ToolboxDirectoryItem[];
}

export function ToolboxDirectoryCard({
  subtitle,
  groups,
  onClose,
}: {
  subtitle?: string;
  groups: ToolboxDirectoryGroup[];
  onClose?: () => void;
}) {
  const { t } = useWebI18n();
  return (
    <>
      {onClose && (
        <div
          aria-hidden
          onClick={onClose}
          className="fixed inset-0 z-40 bg-[#14161F]/15 lg:bg-transparent"
        />
      )}
      <aside
        role="dialog"
        aria-label={t("工具箱目录")}
        className="gp-popover-in fixed inset-x-3 bottom-[4.5rem] z-50 flex flex-col overflow-hidden rounded-[16px] border border-[#E3E6F2] bg-white shadow-[0_20px_44px_-18px_rgba(36,46,66,0.25)] sm:inset-x-auto sm:bottom-20 sm:right-6 sm:w-[360px]"
      >
        {/* KubeSphere Dark Banner Header */}
        <div className="border-b border-[#EDF0F7] bg-[#F5F7FA] p-3">
          <div className="flex items-center gap-3 rounded-[10px] bg-[#242E42] px-3.5 py-3 text-white">
            <span className="flex h-[34px] w-[34px] shrink-0 items-center justify-center rounded-[9px] bg-white/12 text-[#C7D4FF]">
              <Wrench className="h-4 w-4" aria-hidden />
            </span>
            <div className="min-w-0 flex-1">
              <div className="text-[14px] font-bold leading-tight text-white">{t("工具箱")}</div>
              {subtitle && <div className="mt-0.5 truncate text-[11px] text-[#9AA5B8]">{subtitle}</div>}
            </div>
            {onClose && (
              <button
                type="button"
                aria-label={t("关闭工具箱")}
                onClick={onClose}
                className={cx(
                  "flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-[#9AA5B8] transition-colors hover:bg-white/10 hover:text-white",
                  focusRing,
                )}
              >
                <X className="h-4 w-4" />
              </button>
            )}
          </div>
        </div>

      {/* Grouped Utility Items */}
      <div className="max-h-[min(380px,calc(100dvh-14rem))] space-y-3 overflow-y-auto bg-white p-3">
        {groups.map((group) => (
          <div key={group.title}>
            <div className="flex items-center justify-between px-1.5 pb-1.5 text-[11px] font-semibold text-[#8C93A8]">
              <span>{group.title}</span>
              {group.badge}
            </div>
            <div className="space-y-1">
              {group.items.map((item) => (
                <button
                  key={item.key}
                  type="button"
                  onClick={item.onSelect}
                  className={cx(
                    "flex w-full items-center gap-2.5 rounded-[11px] border px-2.5 py-2 text-left transition-all active:scale-[0.99]",
                    item.active
                      ? "border-[var(--gp-accent)]/25 bg-[var(--gp-accent-soft)]"
                      : "border-transparent bg-transparent hover:border-[#EDF0F7] hover:bg-[#F6F8FC]",
                    focusRing,
                  )}
                >
                  <span
                    className={cx(
                      "flex h-8 w-8 shrink-0 items-center justify-center rounded-[9px]",
                      item.active
                        ? "bg-white text-[var(--gp-accent)] shadow-[0_2px_6px_rgba(20,22,31,0.08)]"
                        : "bg-[#F1F4FA] text-[#46506B]",
                    )}
                  >
                    {item.icon}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span
                      className={cx(
                        "block truncate text-[13px] font-semibold leading-snug",
                        item.active ? "text-[var(--gp-accent)]" : "text-[#14161F]",
                      )}
                    >
                      {item.title}
                    </span>
                  </span>
                  <ChevronRight
                    className={cx(
                      "h-3.5 w-3.5 shrink-0",
                      item.active ? "text-[var(--gp-accent)]" : "text-[#8C93A8]",
                    )}
                    aria-hidden
                  />
                </button>
              ))}
            </div>
          </div>
        ))}
      </div>
    </aside>
    </>
  );
}

export function openFloatingToolbox(detail: OpenToolboxDetail = {}): void {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new CustomEvent<OpenToolboxDetail>("gp:open-toolbox", { detail }));
}

type LogWindowOption = "15m" | "1h" | "6h" | "24h" | "7d";
type LogLevelOption = "ALL" | "INFO" | "WARN" | "ERROR";
type AuditWindowOption = "all" | "1h" | "24h" | "7d" | "30d";
type AuditResourceOption = "all" | "instances" | "backups" | "nodes" | "gateways" | "tenants" | "users" | "members";
type AuditStatusOption = "all" | "ok" | "error";

const cx = (...c: Array<string | false | null | undefined>) => c.filter(Boolean).join(" ");
const stripAnsi = (s: string) => s.replace(/\x1b\[[0-9;]*[a-zA-Z]|\[\d+(?:;\d+)*m/g, "");

function GhostSelect({
  active = false,
  className,
  style,
  children,
  ...rest
}: SelectHTMLAttributes<HTMLSelectElement> & { active?: boolean }) {
  return (
    <select
      className={cx(
        "gp-select-ghost h-7 cursor-pointer rounded-md pl-2 pr-6 text-xs font-medium transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--gp-accent)]",
        active
          ? "bg-[var(--gp-accent-soft)] text-[var(--gp-accent)] hover:opacity-90"
          : "bg-transparent text-[#3D4258] hover:bg-[#F1F3FB] hover:text-[#14161F]",
        className,
      )}
      style={style}
      {...rest}
    >
      {children}
    </select>
  );
}

function logEntryKey(l: PlatformLogEntry, idx: number): string {
  return l.metadata?.name || `${l.timestamp || ""}-${l.service || ""}-${idx}`;
}

const WINDOW_DURATION_MS: Record<string, number> = {
  "15m": 15 * 60 * 1000,
  "1h": 60 * 60 * 1000,
  "6h": 6 * 60 * 60 * 1000,
  "24h": 24 * 60 * 60 * 1000,
  "7d": 7 * 24 * 60 * 60 * 1000,
  "30d": 30 * 24 * 60 * 60 * 1000,
};

function isWithinWindow(timestamp: string | undefined, win: string): boolean {
  const ms = WINDOW_DURATION_MS[win];
  if (!ms || !timestamp) return true;
  const t = Date.parse(timestamp);
  if (Number.isNaN(t)) return true;
  return t >= Date.now() - ms;
}

function logLevelTone(level?: string): "neutral" | "warning" | "danger" {
  const upper = (level || "INFO").toUpperCase();
  if (upper.startsWith("ERR") || upper.startsWith("FAT") || upper.startsWith("PAN")) return "danger";
  if (upper.startsWith("WARN")) return "warning";
  return "neutral";
}

function isErrorLog(level?: string): boolean {
  const upper = (level || "").toUpperCase();
  return upper.startsWith("ERR") || upper.startsWith("FAT") || upper.startsWith("PAN") || upper.startsWith("WARN");
}

function matchesAuditResource(ev: AuditEventItem, resource: AuditResourceOption): boolean {
  if (resource === "all") return true;
  if (resource === "backups") return ev.resource === "instances" && ev.subresource === "files";
  if (resource === "members") {
    return ev.resource === "invites" || ev.resource === "tenantroles" || ev.resource === "tenantrolebindings";
  }
  return ev.resource === resource;
}

function resolveApiAuditResource(resource: AuditResourceOption): string | null {
  if (resource === "instances" || resource === "backups") return "instances";
  if (resource === "nodes" || resource === "gateways" || resource === "tenants" || resource === "users") return resource;
  return null;
}

function readApiError(status: number, text: string): string {
  try {
    const parsed = JSON.parse(text) as { message?: string; error?: string };
    return parsed.message || parsed.error || trfWeb("请求失败 ({status})", { status });
  } catch {
    return text.trim() || trfWeb("请求失败 ({status})", { status });
  }
}

const LOG_PAGE_SIZE = 100;
const GATEWAY_SCOPE_PREFIX = "gw:";

const GATEWAY_SERVICE_LABELS: Record<string, string> = {
  "gateway-envoy": "Envoy 转发",
  "gateway-relay": "公网中继",
  "gateway-p2p": "智能 P2P",
};

function formatLogServiceLabel(service?: string): string {
  if (!service) return "—";
  return trWeb(GATEWAY_SERVICE_LABELS[service] || service);
}

export function ToolboxLogsView({
  isPlatformMode,
  initialQuery = "",
  initialInstance = "",
  initialTenant = "all",
  initialGateway = "",
  initialService = "",
  onTraceAudit,
}: {
  isPlatformMode: boolean;
  initialQuery?: string;
  initialInstance?: string;
  initialTenant?: string;
  initialGateway?: string;
  initialService?: string;
  onTraceAudit?: (requestId: string) => void;
}) {
  const { t: tr, tf } = useWebI18n();
  const { apiFetch, gateways, instances, tenant, tenants } = useConsole();

  const [logTenant, setLogTenant] = useState(initialGateway ? "all" : initialTenant || "all");
  const [logGateway, setLogGateway] = useState(initialGateway || "");
  const [logService, setLogService] = useState(initialService || "");
  const [logInstance, setLogInstance] = useState(initialInstance || "all");
  const [platLogInstance, setPlatLogInstance] = useState(initialInstance || "");
  const [logLevel, setLogLevel] = useState<LogLevelOption>("ALL");
  const [logWindow, setLogWindow] = useState<LogWindowOption>("1h");
  const [logQ, setLogQ] = useState(initialQuery);
  const [debouncedLogQ, setDebouncedLogQ] = useState(initialQuery.trim());
  const [debouncedPlatInst, setDebouncedPlatInst] = useState(initialInstance.trim());
  const [logs, setLogs] = useState<PlatformLogEntry[]>([]);
  const [logTotalCount, setLogTotalCount] = useState(0);
  const [logNextOffset, setLogNextOffset] = useState(0);
  const [logHasMore, setLogHasMore] = useState(false);
  const [logLoading, setLogLoading] = useState(false);
  const [logLoadingMore, setLogLoadingMore] = useState(false);
  const logLoadingMoreRef = useRef(false);
  const [logError, setLogError] = useState("");
  const [logBucket, setLogBucket] = useState<number | null>(null);
  const [logHistogramBuckets, setLogHistogramBuckets] = useState<HistogramBucket[] | null>(null);
  const [onlyLogErrors, setOnlyLogErrors] = useState(false);
  const [selectedLogId, setSelectedLogId] = useState<string | null>(null);

  const selectedBucketRange = useMemo(() => {
    if (logBucket === null || !logHistogramBuckets || !logHistogramBuckets[logBucket]) {
      return null;
    }
    return {
      since: logHistogramBuckets[logBucket].startTime,
      until: logHistogramBuckets[logBucket].endTime,
    };
  }, [logBucket, logHistogramBuckets]);

  const effectiveWorkspaceInstance = useMemo(() => {
    if (logInstance === "all") return "all";
    if (instances.length > 0 && !instances.some((i) => i.metadata.name === logInstance)) {
      return "all";
    }
    return logInstance;
  }, [instances, logInstance]);

  useEffect(() => {
    const t = setTimeout(() => setDebouncedLogQ(logQ.trim()), 250);
    return () => clearTimeout(t);
  }, [logQ]);

  useEffect(() => {
    const t = setTimeout(() => setDebouncedPlatInst(platLogInstance.trim()), 250);
    return () => clearTimeout(t);
  }, [platLogInstance]);

  const buildLogQueryPath = useCallback(
    (offset = 0) => {
      const qs = new URLSearchParams({
        limit: String(LOG_PAGE_SIZE),
        window: logWindow,
      });
      if (selectedBucketRange) {
        qs.set("since", selectedBucketRange.since);
        qs.set("until", selectedBucketRange.until);
      }
      if (offset > 0) qs.set("offset", String(offset));
      if (logLevel !== "ALL") qs.set("level", logLevel);
      if (debouncedLogQ) qs.set("q", debouncedLogQ);

      if (isPlatformMode) {
        qs.set("scope", "all");
        if (logGateway) {
          qs.set("gateway", logGateway);
          if (logService) qs.set("service", logService);
        } else {
          if (logTenant !== "all") qs.set("tenant", logTenant);
          if (debouncedPlatInst) qs.set("instance", debouncedPlatInst);
        }
        return `/apis/core.gamepanel.io/v1/logs?${qs.toString()}`;
      }
      if (effectiveWorkspaceInstance !== "all") {
        qs.set("instance", effectiveWorkspaceInstance);
      }
      return `/apis/core.gamepanel.io/v1/tenants/${encodeURIComponent(tenant)}/logs?${qs.toString()}`;
    },
    [
      logWindow,
      selectedBucketRange,
      logLevel,
      debouncedLogQ,
      isPlatformMode,
      logGateway,
      logService,
      logTenant,
      debouncedPlatInst,
      effectiveWorkspaceInstance,
      tenant,
    ],
  );

  const loadLogs = useCallback(async () => {
    if (!isPlatformMode && !tenant) {
      setLogs([]);
      setLogTotalCount(0);
      setLogNextOffset(0);
      setLogHasMore(false);
      setLogHistogramBuckets(null);
      return;
    }
    logLoadingMoreRef.current = false;
    setLogLoadingMore(false);
    setLogLoading(true);
    setLogError("");
    if (!selectedBucketRange) {
      setLogHistogramBuckets(null);
    }
    try {
      const res = await apiFetch(buildLogQueryPath(0));
      if (!res.ok) {
        setLogError(readApiError(res.status, await res.text()));
        return;
      }
      const data = (await res.json()) as {
        items?: PlatformLogEntry[];
        metadata?: { totalCount?: number; buckets?: HistogramBucket[] };
      };
      const items = data.items || [];
      const total = Math.max(data.metadata?.totalCount || 0, items.length);
      setLogs(items);
      setLogTotalCount(total);
      setLogNextOffset(items.length);
      setLogHasMore(items.length > 0 && items.length < total);
      if (!selectedBucketRange) {
        setLogHistogramBuckets(data.metadata?.buckets ?? null);
      }
    } catch (err) {
      setLogError(err instanceof Error ? err.message : tr("日志加载失败"));
    } finally {
      setLogLoading(false);
    }
  }, [apiFetch, buildLogQueryPath, isPlatformMode, selectedBucketRange, tenant, tr]);

  const loadMoreLogs = useCallback(async () => {
    if ((!isPlatformMode && !tenant) || logLoading || logLoadingMoreRef.current || !logHasMore) {
      return;
    }
    logLoadingMoreRef.current = true;
    setLogLoadingMore(true);
    try {
      const res = await apiFetch(buildLogQueryPath(logNextOffset));
      if (!res.ok) {
        setLogError(readApiError(res.status, await res.text()));
        return;
      }
      const data = (await res.json()) as { items?: PlatformLogEntry[]; metadata?: { totalCount?: number } };
      const nextItems = data.items || [];
      const nextOffset = logNextOffset + nextItems.length;
      const nextTotal = Math.max(logTotalCount, data.metadata?.totalCount || 0, nextOffset);
      setLogs((prev) => {
        const keyOf = (l: PlatformLogEntry) =>
          `${l.timestamp || ""}|${l.service || ""}|${l.level || ""}|${l.message || ""}|${l.fields?.requestId || ""}`;
        const seen = new Set(prev.map(keyOf));
        return [...prev, ...nextItems.filter((l) => !seen.has(keyOf(l)))];
      });
      setLogTotalCount(nextTotal);
      setLogNextOffset(nextOffset);
      setLogHasMore(nextItems.length > 0 && nextOffset < nextTotal);
    } catch (err) {
      setLogError(err instanceof Error ? err.message : tr("加载更多日志失败"));
    } finally {
      logLoadingMoreRef.current = false;
      setLogLoadingMore(false);
    }
  }, [
    apiFetch,
    buildLogQueryPath,
    isPlatformMode,
    tenant,
    logLoading,
    logHasMore,
    logNextOffset,
    logTotalCount,
   tr]);

  const handleLogScroll = useCallback(
    (event: UIEvent<HTMLDivElement>) => {
      const el = event.currentTarget;
      if (el.scrollHeight - el.scrollTop - el.clientHeight <= 160) {
        void loadMoreLogs();
      }
    },
    [loadMoreLogs],
  );

  useEffect(() => {
    void loadLogs();
  }, [loadLogs]);

  const filteredLogs = logs;

  const logHistogramItems = useMemo(
    () =>
      filteredLogs.map((l) => ({
        timestamp: l.timestamp || l.metadata.creationTimestamp,
        isError: isErrorLog(l.level),
      })),
    [filteredLogs],
  );

  const visibleLogs = useMemo(() => {
    const inBucket = selectedBucketRange
      ? filteredLogs
      : filterByHistogramBucket(
          filteredLogs,
          (l) => l.timestamp || l.metadata.creationTimestamp,
          logWindow,
          logBucket,
        );
    return onlyLogErrors ? inBucket.filter((l) => isErrorLog(l.level)) : inBucket;
  }, [filteredLogs, logWindow, logBucket, onlyLogErrors, selectedBucketRange]);

  const selectedLog = useMemo(() => {
    if (!selectedLogId) return null;
    return visibleLogs.find((l, idx) => logEntryKey(l, idx) === selectedLogId) || null;
  }, [visibleLogs, selectedLogId]);

  const handleExportLogs = () => {
    if (visibleLogs.length === 0) return;
    downloadCSV(
      `${isPlatformMode ? "platform" : tenant}-logs.csv`,
      [tr("时间"), tr("级别"), tr("工作区"), tr("服务"), tr("服务器"), tr("容器 ID"), tr("节点"), tr("日志内容"), tr("请求 ID")],
      visibleLogs.map((l) => [
        l.timestamp || "",
        (l.level || "INFO").toUpperCase(),
        l.fields?.tenant || tr("平台系统"),
        l.service || "",
        l.fields?.instance || l.fields?.container || "",
        l.fields?.containerId || "",
        l.fields?.node || "",
        stripAnsi(formatLogMessage(l)),
        parseLogPresentation(l).requestId || "",
      ]),
    );
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col bg-white">
      {/* Scheme 1: Borderless Unified Query Bar */}
      <div className="flex shrink-0 flex-wrap items-center gap-2 border-b border-[#EEF0F7] bg-white px-4 py-2">
        <div className="flex min-w-[180px] flex-1 items-center gap-2">
          <Search className="h-4 w-4 shrink-0 text-[#8A90A6]" aria-hidden />
          <input
            type="search"
            aria-label={tr("搜索日志关键词")}
            value={logQ}
            onChange={(e) => {
              setLogQ(e.target.value);
              setLogBucket(null);
            }}
            placeholder={tr("搜索日志关键词、服务名或请求 ID…")}
            className="h-7 w-full bg-transparent text-[13px] text-[#14161F] placeholder:text-[#8A90A6] focus:outline-none [&::-webkit-search-cancel-button]:hidden"
          />
        </div>

        <div className="flex flex-wrap items-center gap-1">
          {isPlatformMode ? (
            <>
              <GhostSelect
                aria-label={tr("按工作区、网关或系统筛选日志")}
                active={Boolean(logGateway) || logTenant !== "all"}
                value={logGateway ? `${GATEWAY_SCOPE_PREFIX}${logGateway}` : logTenant}
                onChange={(e) => {
                  const val = e.target.value;
                  if (val.startsWith(GATEWAY_SCOPE_PREFIX)) {
                    setLogGateway(val.slice(GATEWAY_SCOPE_PREFIX.length));
                    setLogTenant("all");
                  } else {
                    setLogGateway("");
                    setLogService("");
                    setLogTenant(val);
                  }
                  setLogBucket(null);
                }}
              >
                <option value="all">{tr("全部范围")}</option>
                <option value="_platform">{tr("平台系统服务")}</option>
                {(gateways.length > 0 || logGateway) && (
                  <optgroup label={tr("网络接入")}>
                    {logGateway && !gateways.some((g) => g.metadata.name === logGateway) && (
                      <option value={`${GATEWAY_SCOPE_PREFIX}${logGateway}`}>{tr("网关 ·")} {logGateway}</option>
                    )}
                    {gateways.map((gw) => (
                      <option key={gw.metadata.name} value={`${GATEWAY_SCOPE_PREFIX}${gw.metadata.name}`}>
                        {tr("网关 ·")} {gw.metadata.name}
                      </option>
                    ))}
                  </optgroup>
                )}
                {tenants.length > 0 && (
                  <optgroup label={tr("工作区")}>
                    {tenants.map((t) => (
                      <option key={t.metadata.name} value={t.metadata.name}>
                        {t.spec?.displayName || t.metadata.name}
                      </option>
                    ))}
                  </optgroup>
                )}
              </GhostSelect>
              <span className="h-3.5 w-px bg-[#E6E9F4]" aria-hidden />
              {logGateway ? (
                <GhostSelect
                  aria-label={tr("按网关组件筛选日志")}
                  active={Boolean(logService)}
                  value={logService}
                  onChange={(e) => {
                    setLogService(e.target.value);
                    setLogBucket(null);
                  }}
                >
                  <option value="">{tr("全部组件")}</option>
                  <option value="gateway-envoy">{tr("Envoy 转发")}</option>
                  <option value="gateway-relay">{tr("公网中继")}</option>
                  <option value="gateway-p2p">{tr("智能 P2P")}</option>
                </GhostSelect>
              ) : (
                <input
                  type="search"
                  aria-label={tr("服务器或服务名称筛选")}
                  value={platLogInstance}
                  onChange={(e) => {
                    setPlatLogInstance(e.target.value);
                    setLogBucket(null);
                  }}
                  placeholder={tr("服务/实例…")}
                  className={cx(
                    "h-7 w-28 rounded-md px-2 text-xs transition-colors placeholder:text-[#8A90A6] focus:bg-[#F5F7FD] focus:outline-none [&::-webkit-search-cancel-button]:hidden",
                    platLogInstance.trim()
                      ? "bg-[var(--gp-accent-soft)] font-medium text-[var(--gp-accent)]"
                      : "bg-transparent text-[#3D4258] hover:bg-[#F1F3FB]",
                  )}
                />
              )}
            </>
          ) : (
            <GhostSelect
              aria-label={tr("按服务器筛选日志")}
              active={effectiveWorkspaceInstance !== "all"}
              value={effectiveWorkspaceInstance}
              onChange={(e) => {
                setLogInstance(e.target.value);
                setLogBucket(null);
              }}
            >
              <option value="all">{tr("全部服务器")}</option>
              {instances.map((inst) => (
                <option key={inst.metadata.name} value={inst.metadata.name}>
                  {inst.metadata.name}
                </option>
              ))}
            </GhostSelect>
          )}

          <span className="h-3.5 w-px bg-[#E6E9F4]" aria-hidden />
          <GhostSelect
            aria-label={tr("日志级别")}
            active={logLevel !== "ALL"}
            value={logLevel}
            onChange={(e) => {
              setLogLevel(e.target.value as LogLevelOption);
              setLogBucket(null);
              setOnlyLogErrors(false);
            }}
          >
            <option value="ALL">{tr("全部级别")}</option>
            <option value="INFO">INFO</option>
            <option value="WARN">WARN</option>
            <option value="ERROR">ERROR</option>
          </GhostSelect>

          <span className="h-3.5 w-px bg-[#E6E9F4]" aria-hidden />
          <GhostSelect
            aria-label={tr("时间范围")}
            active={logWindow !== "1h"}
            value={logWindow}
            onChange={(e) => {
              setLogWindow(e.target.value as LogWindowOption);
              setLogBucket(null);
            }}
          >
            <option value="15m">{tr("近 15 分钟")}</option>
            <option value="1h">{tr("近 1 小时")}</option>
            <option value="6h">{tr("近 6 小时")}</option>
            <option value="24h">{tr("近 24 小时")}</option>
            <option value="7d">{tr("近 7 天")}</option>
          </GhostSelect>

          <span className="h-3.5 w-px bg-[#E6E9F4]" aria-hidden />
          <button
            type="button"
            aria-label={tr("刷新日志")}
            title={tr("刷新日志")}
            onClick={() => void loadLogs()}
            className={cx(
              "inline-flex h-7 w-7 items-center justify-center rounded-md text-[#5B6075] transition-colors hover:bg-[#F1F3FB] hover:text-[#14161F] active:scale-[0.95]",
              focusRing,
            )}
          >
            <RefreshCw className={cx("h-3.5 w-3.5", logLoading && "animate-spin")} />
          </button>
        </div>
      </div>

      {/* Full-Bleed Unified Logs Workspace + Slide-In Detail Drawer */}
      <div className="relative flex min-h-0 flex-1 flex-col overflow-hidden bg-white">
        {logError ? (
          <div className="p-4">
            <div className="rounded-[12px] border border-[#F5C2C7] bg-[#FFF5F5] px-4 py-3 text-xs text-[#C62828]">
              {logError}
            </div>
          </div>
        ) : logLoading ? (
          <div className="space-y-3 p-4">
            <Skeleton className="h-20 rounded-[12px]" />
            <Skeleton className="h-48 rounded-[12px]" />
          </div>
        ) : filteredLogs.length === 0 && logBucket === null ? (
          <div className="gp-fade-in flex min-h-0 flex-1 items-center justify-center">
            <EmptyState
              image={null}
              icon={<LogIcon className="h-5 w-5" />}
              title={tr("未检索到匹配的日志")}
              body={tr("请尝试放宽时间范围、清除关键词或确认对应服务器正在运行。")}
            />
          </div>
        ) : (
          <div className="gp-content-in flex h-full min-h-0 flex-col bg-white">
            <TimelineHistogram
              title={tr("日志时间分布")}
              windowKey={logWindow}
              items={logHistogramItems}
              buckets={logHistogramBuckets ?? undefined}
              selectedBucket={logBucket}
              onSelectBucket={setLogBucket}
              onlyErrors={onlyLogErrors}
              onToggleOnlyErrors={() => setOnlyLogErrors((v) => !v)}
              className="shrink-0 rounded-none border-b border-[#EEF0F7]"
            />

            {visibleLogs.length === 0 ? (
              <div className="flex flex-1 flex-col items-center justify-center gap-2 px-4 py-8 text-center">
                <p className="text-xs text-[#5B6075]">{tr("当前筛选条件下暂无日志条目")}</p>
                <div className="flex items-center gap-3">
                  {logBucket !== null && (
                    <button
                      type="button"
                      onClick={() => setLogBucket(null)}
                      className="text-xs font-medium text-[var(--gp-accent)] hover:underline"
                    >
                      {tr("清除时段筛选")}
                    </button>
                  )}
                  {onlyLogErrors && (
                    <button
                      type="button"
                      onClick={() => setOnlyLogErrors(false)}
                      className="text-xs font-medium text-[var(--gp-accent)] hover:underline"
                    >
                      {tr("显示全部日志")}
                    </button>
                  )}
                </div>
              </div>
            ) : (
              <>
                <div className="hidden shrink-0 grid-cols-[90px_58px_164px_minmax(0,1fr)] gap-3 border-b border-[#E6E8F0] bg-[#FAFBFD] px-4 py-2 text-[11px] font-semibold text-[#697089] sm:grid">
                  <span>{tr("时间")}</span>
                  <span>{tr("级别")}</span>
                  <span>{tr("来源")}</span>
                  <span>{tr("日志内容")}</span>
                </div>
                <div className="min-h-0 flex-1 divide-y divide-[#EEF0F7] overflow-y-auto" onScroll={handleLogScroll}>
                  {visibleLogs.map((l, idx) => {
                    const id = logEntryKey(l, idx);
                    const isSelected = selectedLogId === id;
                    const fields = l.fields || {};
                    const levelText = (l.level || "INFO").toUpperCase();
                    const ts = l.timestamp || l.metadata?.creationTimestamp;
                    const workspaceLabel = fields.tenant || (fields.gateway ? tf("网关 · {gateway}", { gateway: fields.gateway }) : tr("平台系统"));
                    const serviceLabel = formatLogServiceLabel(l.service);
                    const serverLabel = fields.instance || fields.container || serviceLabel;
                    const subMeta = [
                      isPlatformMode ? workspaceLabel : "",
                      fields.node || "",
                      fields.containerId ? fields.containerId.slice(0, 12) : "",
                    ]
                      .filter(Boolean)
                      .join(" · ");
                    const parsed = parseLogPresentation(l);
                    const summary = stripAnsi(parsed.summary);
                    return (
                      <button
                        key={id}
                        type="button"
                        aria-pressed={isSelected}
                        onClick={() => setSelectedLogId((prev) => (prev === id ? null : id))}
                        className={cx(
                          "grid w-full cursor-pointer grid-cols-[84px_56px_minmax(0,1fr)] items-center gap-2.5 border-l-2 px-4 py-2.5 text-left text-xs transition-colors sm:grid-cols-[90px_58px_164px_minmax(0,1fr)] sm:gap-3",
                          isSelected
                            ? "border-l-[var(--gp-accent)] bg-[var(--gp-accent-soft)]/70"
                            : "border-l-transparent hover:bg-[#F7F8FC]",
                          focusRing,
                        )}
                      >
                        <span
                          className="font-mono text-[11px] tabular-nums text-[#697089]"
                          title={formatDateTime(ts)}
                        >
                          {formatLogTime(ts)}
                        </span>
                        <span>
                          <Badge tone={logLevelTone(levelText)}>{levelText}</Badge>
                        </span>
                        <div className="hidden min-w-0 sm:block">
                          <div
                            className={cx(
                              "truncate font-mono text-[11px] font-medium",
                              fields.instance ? "text-[var(--gp-accent)]" : "text-[#43495E]",
                            )}
                            title={`${serviceLabel} / ${serverLabel}`}
                          >
                            {serverLabel}
                          </div>
                          {subMeta && (
                            <div className="mt-0.5 truncate font-mono text-[10px] text-[#8A90A6]" title={subMeta}>
                              {subMeta}
                            </div>
                          )}
                        </div>
                        <div className="flex min-w-0 items-center justify-between gap-2.5">
                          <span className="truncate font-mono text-[11.5px] text-[#14161F]" title={summary}>
                            {summary}
                          </span>
                          {parsed.chips.length > 0 && (
                            <span className="hidden shrink-0 items-center gap-1.5 font-mono text-[10.5px] text-[#8A90A6] lg:inline-flex">
                              {parsed.chips.map((c, ci) => (
                                <span key={ci} className="inline-flex items-center gap-1.5">
                                  {ci > 0 && <span aria-hidden>·</span>}
                                  <span>{c}</span>
                                </span>
                              ))}
                            </span>
                          )}
                        </div>
                      </button>
                    );
                  })}
                  {logLoadingMore && (
                    <div className="flex items-center justify-center gap-1.5 py-3 text-xs text-[#5B6075]">
                      <Loader2 className="h-3.5 w-3.5 animate-spin text-[var(--gp-accent)]" />
                      <span>{tr("正在加载更多日志…")}</span>
                    </div>
                  )}
                </div>
              </>
            )}
          </div>
        )}

        {selectedLog && (
          <div
            className="gp-fade-in absolute inset-0 z-20 flex justify-end bg-[#14161F]/18"
            onClick={(e) => {
              if (e.target === e.currentTarget) setSelectedLogId(null);
            }}
          >
            <div
              role="dialog"
              aria-label={tr("日志详情")}
              className="gp-drawer-in flex h-full w-[min(500px,100%)] flex-col border-l border-[#E3E6F2] bg-[#FAFBFD] shadow-[-18px_0_44px_-16px_rgba(20,22,31,0.22)]"
            >
              <div className="flex h-11 shrink-0 items-center justify-between border-b border-[#E6E8F0] bg-white px-4">
                <span className="truncate text-[13px] font-semibold text-[#14161F]">
                  {selectedLog.fields?.instance || selectedLog.fields?.container || selectedLog.service || tr("日志详情")}
                </span>
                <button
                  type="button"
                  aria-label={tr("关闭日志详情")}
                  onClick={() => setSelectedLogId(null)}
                  className={cx(
                    "inline-flex h-7 w-7 items-center justify-center rounded-md text-[#697089] transition-colors hover:bg-[#F1F3F9] hover:text-[#14161F]",
                    focusRing,
                  )}
                >
                  <X className="h-4 w-4" aria-hidden />
                </button>
              </div>
              <div className="min-h-0 flex-1 overflow-y-auto p-4">
                <LogEntryInspector
                  entry={selectedLog}
                  isPlatformMode={isPlatformMode}
                  onTraceAudit={onTraceAudit}
                />
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Concise Status Footer */}
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-t border-[#EEF0F7] bg-white px-4 py-2 text-xs text-[#5B6075]">
        <span className="tabular-nums">
          {logBucket !== null || onlyLogErrors
            ? tf("筛选 {length} / 已加载 {length2} 条{v2}", { length: visibleLogs.length, length2: filteredLogs.length, v2: logTotalCount > filteredLogs.length ? tf("（总计 {toLocaleString} 条）", { toLocaleString: logTotalCount.toLocaleString() }) : "" })
            : logTotalCount > visibleLogs.length
              ? tf("已加载 {length} / 共 {toLocaleString} 条日志", { length: visibleLogs.length, toLocaleString: logTotalCount.toLocaleString() })
              : tf("共 {length} 条日志", { length: visibleLogs.length })}
          {onlyLogErrors ? tr(" · 仅看异常") : ""}
        </span>
        <button
          type="button"
          disabled={visibleLogs.length === 0}
          onClick={handleExportLogs}
          className={cx(
            "inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 font-medium transition-colors",
            visibleLogs.length === 0
              ? "cursor-not-allowed text-[#A0A6BA]"
              : "text-[var(--gp-accent)] hover:bg-[var(--gp-accent-soft)]",
            focusRing,
          )}
        >
          <Download className="h-3.5 w-3.5" />
          <span>{tr("导出 CSV")}</span>
        </button>
      </div>
    </div>
  );
}

function LogEntryInspector({
  entry,
  isPlatformMode,
  onTraceAudit,
}: {
  entry: PlatformLogEntry;
  isPlatformMode: boolean;
  onTraceAudit?: (requestId: string) => void;
}) {
  const { t } = useWebI18n();
  const fields = entry.fields || {};
  const ts = entry.timestamp || entry.metadata?.creationTimestamp;
  const levelText = (entry.level || "INFO").toUpperCase();
  const parsed = parseLogPresentation(entry);
  const rawPayload = stripAnsi(parsed.payloadText || entry.message || "");

  return (
    <div className="space-y-3">
      <dl className="grid grid-cols-1 gap-x-4 gap-y-2.5 rounded-[12px] border border-[#EEF0F7] bg-white px-3.5 py-3 text-[11px] sm:grid-cols-2">
        <div>
          <dt className="text-[#8A90A6]">{t("发生时间")}</dt>
          <dd className="mt-0.5 truncate font-mono font-medium text-[#14161F]">{formatDateTime(ts)}</dd>
        </div>
        <div>
          <dt className="text-[#8A90A6]">{t("日志级别")}</dt>
          <dd className="mt-0.5">
            <Badge tone={logLevelTone(levelText)}>{levelText}</Badge>
          </dd>
        </div>
        <div>
          <dt className="text-[#8A90A6]">{t("来源服务")}</dt>
          <dd className="mt-0.5 truncate font-mono font-medium text-[#14161F]">
            {entry.service || "—"}
          </dd>
        </div>
        <div>
          <dt className="text-[#8A90A6]">{t("工作区")}</dt>
          <dd className="mt-0.5 truncate font-mono font-medium text-[#14161F]">
            {fields.tenant || t("平台系统")}
          </dd>
        </div>
        {fields.instance && (
          <div>
            <dt className="text-[#8A90A6]">{t("服务器实例")}</dt>
            <dd className="mt-0.5 truncate font-mono font-medium text-[#14161F]">{fields.instance}</dd>
          </div>
        )}
        {fields.node && (
          <div>
            <dt className="text-[#8A90A6]">{t("所在节点")}</dt>
            <dd className="mt-0.5 truncate font-mono text-[#14161F]">{fields.node}</dd>
          </div>
        )}
        {fields.containerId && (
          <div className="col-span-2">
            <dt className="text-[#8A90A6]">{t("容器 ID")}</dt>
            <dd className="mt-0.5 break-all font-mono text-[#14161F]">{fields.containerId}</dd>
          </div>
        )}
        {parsed.requestId && (
          <div className="col-span-2">
            <dt className="flex items-center justify-between gap-1 text-[#8A90A6]">
              <span>{t("请求 ID")}</span>
              {isPlatformMode && onTraceAudit && (
                <button
                  type="button"
                  onClick={() => onTraceAudit(parsed.requestId!)}
                  className="font-sans text-[11px] font-medium text-[var(--gp-accent)] hover:underline"
                >
                  {t("关联审计")}
                </button>
              )}
            </dt>
            <dd className="mt-0.5 break-all font-mono text-[#14161F]">{parsed.requestId}</dd>
          </div>
        )}
      </dl>

      <div>
        <div className="mb-1 flex items-center justify-between text-[11px] font-medium text-[#5B6075]">
          <span>{parsed.isJson ? t("结构化内容") : t("完整日志")}</span>
          <CopyButton text={rawPayload} label={t("复制日志内容")} />
        </div>
        <pre className="max-h-80 overflow-auto whitespace-pre-wrap break-all rounded-[10px] bg-[#14161F] p-3 font-mono text-[11px] leading-relaxed text-[#E6E8F0]">
          {rawPayload}
        </pre>
      </div>
    </div>
  );
}

function auditEventKey(ev: AuditEventItem, idx: number): string {
  return ev.metadata?.name || `${ev.requestID || idx}-${idx}`;
}

function resolveAuditMethod(ev: AuditEventItem): string {
  return (
    ev.attributes?.method ||
    (ev.verb === "create"
      ? "POST"
      : ev.verb === "patch"
        ? "PATCH"
        : ev.verb === "update"
          ? "PUT"
          : ev.verb === "delete"
            ? "DELETE"
            : ev.verb.toUpperCase())
  ).toUpperCase();
}

export function ToolboxAuditsView({
  isPlatformMode,
  initialQuery = "",
  onTraceLogs,
}: {
  isPlatformMode: boolean;
  initialQuery?: string;
  onTraceLogs?: (requestId: string) => void;
}) {
  const { t: tr, tf } = useWebI18n();
  const { apiFetch, tenant, tenants } = useConsole();

  const [auditTenant, setAuditTenant] = useState("all");
  const [auditWindow, setAuditWindow] = useState<AuditWindowOption>("24h");
  const [auditResource, setAuditResource] = useState<AuditResourceOption>("all");
  const [auditStatus, setAuditStatus] = useState<AuditStatusOption>("all");
  const [auditQ, setAuditQ] = useState(initialQuery);
  const [audits, setAudits] = useState<AuditEventItem[]>([]);
  const [auditLoading, setAuditLoading] = useState(false);
  const [auditError, setAuditError] = useState("");
  const [auditBucket, setAuditBucket] = useState<number | null>(null);
  const [onlyAuditErrors, setOnlyAuditErrors] = useState(false);
  const [selectedAuditId, setSelectedAuditId] = useState<string | null>(null);

  const loadAudits = useCallback(async () => {
    if (!isPlatformMode && !tenant) {
      setAudits([]);
      return;
    }
    setAuditLoading(true);
    setAuditError("");
    try {
      const qs = new URLSearchParams({ limit: "200" });
      if (auditWindow !== "all") qs.set("window", auditWindow);
      const apiRes = resolveApiAuditResource(auditResource);
      if (apiRes) qs.set("resource", apiRes);

      let path: string;
      if (isPlatformMode) {
        qs.set("tenant", auditTenant);
        path = `/apis/core.gamepanel.io/v1/events?${qs.toString()}`;
      } else {
        path = `/apis/core.gamepanel.io/v1/tenants/${encodeURIComponent(tenant)}/events?${qs.toString()}`;
      }

      const res = await apiFetch(path);
      if (!res.ok) {
        setAuditError(readApiError(res.status, await res.text()));
        return;
      }
      const data = (await res.json()) as { items?: AuditEventItem[] };
      setAudits(data.items || []);
    } catch (err) {
      setAuditError(err instanceof Error ? err.message : tr("审计事件加载失败"));
    } finally {
      setAuditLoading(false);
    }
  }, [apiFetch, isPlatformMode, tenant, auditWindow, auditResource, auditTenant, tr]);

  useEffect(() => {
    void loadAudits();
  }, [loadAudits]);

  const filteredAudits = useMemo(() => {
    const q = auditQ.trim().toLowerCase();
    return audits.filter((ev) => {
      if (
        ev.resource === "metering" ||
        (ev.resource === "alerts" && (ev.subresource === "webhook" || ev.subresource === "state"))
      ) {
        return false;
      }
      if (auditStatus === "error" && ev.statusCode < 400) return false;
      if (auditStatus === "ok" && ev.statusCode >= 400) return false;
      if (!matchesAuditResource(ev, auditResource)) return false;
      if (auditWindow !== "all" && !isWithinWindow(ev.timestamp || ev.metadata.creationTimestamp, auditWindow)) {
        return false;
      }
      if (!q) return true;
      return (
        ev.actor.toLowerCase().includes(q) ||
        describeAuditAction(ev).toLowerCase().includes(q) ||
        describeAuditTarget(ev).toLowerCase().includes(q) ||
        (ev.clientIP || "").toLowerCase().includes(q) ||
        (ev.requestID || "").toLowerCase().includes(q)
      );
    });
  }, [audits, auditStatus, auditResource, auditWindow, auditQ]);

  const auditHistogramWindow = auditWindow === "all" ? "30d" : auditWindow;

  const auditHistogramItems = useMemo(
    () =>
      filteredAudits.map((ev) => ({
        timestamp: ev.timestamp || ev.metadata.creationTimestamp,
        isError: ev.statusCode >= 400,
      })),
    [filteredAudits],
  );

  const visibleAudits = useMemo(() => {
    const inBucket = filterByHistogramBucket(
      filteredAudits,
      (ev) => ev.timestamp || ev.metadata.creationTimestamp,
      auditHistogramWindow,
      auditBucket,
    );
    return onlyAuditErrors ? inBucket.filter((ev) => ev.statusCode >= 400) : inBucket;
  }, [filteredAudits, auditHistogramWindow, auditBucket, onlyAuditErrors]);

  const selectedAudit = useMemo(() => {
    if (!selectedAuditId) return null;
    return visibleAudits.find((ev, idx) => auditEventKey(ev, idx) === selectedAuditId) || null;
  }, [visibleAudits, selectedAuditId]);

  const handleExportAudits = () => {
    if (visibleAudits.length === 0) return;
    downloadCSV(
      `${isPlatformMode ? "platform" : tenant}-audits.csv`,
      [tr("时间"), tr("操作动作"), tr("请求方法"), tr("目标对象"), tr("操作人"), tr("工作区"), tr("客户端 IP"), tr("耗时"), tr("状态码"), tr("请求 ID")],
      visibleAudits.map((ev) => [
        ev.timestamp || ev.metadata.creationTimestamp || "",
        describeAuditAction(ev),
        resolveAuditMethod(ev),
        describeAuditTarget(ev),
        formatAuditActor(ev.actor),
        ev.attributes?.tenant || ev.metadata.tenant || tr("平台"),
        ev.clientIP || "",
        ev.attributes?.duration || "",
        String(ev.statusCode),
        ev.requestID || "",
      ]),
    );
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col bg-white">
      {/* Scheme 1: Borderless Unified Audit Query Bar */}
      <div className="flex shrink-0 flex-wrap items-center gap-2 border-b border-[#EEF0F7] bg-white px-4 py-2">
        <div className="flex min-w-[180px] flex-1 items-center gap-2">
          <Search className="h-4 w-4 shrink-0 text-[#8A90A6]" aria-hidden />
          <input
            type="search"
            aria-label={tr("搜索审计事件")}
            value={auditQ}
            onChange={(e) => {
              setAuditQ(e.target.value);
              setAuditBucket(null);
            }}
            placeholder={tr("搜索操作人、目标或请求 ID…")}
            className="h-7 w-full bg-transparent text-[13px] text-[#14161F] placeholder:text-[#8A90A6] focus:outline-none [&::-webkit-search-cancel-button]:hidden"
          />
        </div>

        <div className="flex flex-wrap items-center gap-1">
          {isPlatformMode && (
            <>
              <GhostSelect
                aria-label={tr("按工作区筛选审计")}
                active={auditTenant !== "all"}
                value={auditTenant}
                onChange={(e) => {
                  setAuditTenant(e.target.value);
                  setAuditBucket(null);
                }}
              >
                <option value="all">{tr("全部工作区")}</option>
                {tenants.map((t) => (
                  <option key={t.metadata.name} value={t.metadata.name}>
                    {t.spec?.displayName || t.metadata.name}
                  </option>
                ))}
              </GhostSelect>
              <span className="h-3.5 w-px bg-[#E6E9F4]" aria-hidden />
            </>
          )}

          <GhostSelect
            aria-label={tr("审计资源类型")}
            active={auditResource !== "all"}
            value={auditResource}
            onChange={(e) => {
              setAuditResource(e.target.value as AuditResourceOption);
              setAuditBucket(null);
            }}
          >
            <option value="all">{tr("全部资源")}</option>
            <option value="instances">{tr("游戏实例")}</option>
            <option value="backups">{tr("备份与文件")}</option>
            <option value="nodes">{tr("节点")}</option>
            <option value="gateways">{tr("网络接入")}</option>
            <option value="tenants">{tr("工作区")}</option>
            <option value="users">{tr("用户")}</option>
            <option value="members">{tr("成员与角色")}</option>
          </GhostSelect>

          <span className="h-3.5 w-px bg-[#E6E9F4]" aria-hidden />
          <GhostSelect
            aria-label={tr("审计状态")}
            active={auditStatus !== "all"}
            value={auditStatus}
            onChange={(e) => {
              setAuditStatus(e.target.value as AuditStatusOption);
              setAuditBucket(null);
              setOnlyAuditErrors(false);
            }}
          >
            <option value="all">{tr("全部状态")}</option>
            <option value="ok">{tr("正常 (&lt;400)")}</option>
            <option value="error">{tr("异常 (≥400)")}</option>
          </GhostSelect>

          <span className="h-3.5 w-px bg-[#E6E9F4]" aria-hidden />
          <GhostSelect
            aria-label={tr("审计时间范围")}
            active={auditWindow !== "24h"}
            value={auditWindow}
            onChange={(e) => {
              setAuditWindow(e.target.value as AuditWindowOption);
              setAuditBucket(null);
            }}
          >
            <option value="1h">{tr("近 1 小时")}</option>
            <option value="24h">{tr("近 24 小时")}</option>
            <option value="7d">{tr("近 7 天")}</option>
            <option value="30d">{tr("近 30 天")}</option>
            <option value="all">{tr("全部时间")}</option>
          </GhostSelect>

          <span className="h-3.5 w-px bg-[#E6E9F4]" aria-hidden />
          <button
            type="button"
            aria-label={tr("刷新审计事件")}
            title={tr("刷新审计事件")}
            onClick={() => void loadAudits()}
            className={cx(
              "inline-flex h-7 w-7 items-center justify-center rounded-md text-[#5B6075] transition-colors hover:bg-[#F1F3FB] hover:text-[#14161F] active:scale-[0.95]",
              focusRing,
            )}
          >
            <RefreshCw className={cx("h-3.5 w-3.5", auditLoading && "animate-spin")} />
          </button>
        </div>
      </div>

      {/* Full-Width Audit Workspace + On-Demand Slide-In Detail Drawer */}
      <div className="relative flex min-h-0 flex-1 flex-col overflow-hidden bg-white">
        {auditError ? (
          <div className="p-4">
            <div className="rounded-[12px] border border-[#F5C2C7] bg-[#FFF5F5] px-4 py-3 text-xs text-[#C62828]">
              {auditError}
            </div>
          </div>
        ) : auditLoading ? (
          <div className="space-y-3 p-4">
            <Skeleton className="h-20 rounded-[12px]" />
            <Skeleton className="h-48 rounded-[12px]" />
          </div>
        ) : filteredAudits.length === 0 ? (
          <div className="gp-fade-in flex min-h-0 flex-1 items-center justify-center">
            <EmptyState
              image={null}
              icon={<Clock className="h-5 w-5" />}
              title={tr("未检索到匹配的操作审计记录")}
              body={tr("当工作区或平台发生实例控制、文件修改、成员权限或配额变更时，审计记录会自动聚合至此。")}
            />
          </div>
        ) : (
          <div className="gp-content-in flex h-full min-h-0 flex-col bg-white">
            <TimelineHistogram
              title={isPlatformMode ? tr("平台审计事件时间线") : tr("工作区审计事件时间线")}
              windowKey={auditHistogramWindow}
              items={auditHistogramItems}
              selectedBucket={auditBucket}
              onSelectBucket={setAuditBucket}
              onlyErrors={onlyAuditErrors}
              onToggleOnlyErrors={() => setOnlyAuditErrors((v) => !v)}
              className="shrink-0 rounded-none border-b border-[#EEF0F7]"
            />

            {visibleAudits.length === 0 ? (
              <div className="flex flex-1 flex-col items-center justify-center gap-2 px-4 py-8 text-center">
                <p className="text-xs text-[#5B6075]">{tr("当前筛选条件下暂无审计事件")}</p>
                <div className="flex items-center gap-3">
                  {auditBucket !== null && (
                    <button
                      type="button"
                      onClick={() => setAuditBucket(null)}
                      className="text-xs font-medium text-[var(--gp-accent)] hover:underline"
                    >
                      {tr("清除筛选")}
                    </button>
                  )}
                  {onlyAuditErrors && (
                    <button
                      type="button"
                      onClick={() => setOnlyAuditErrors(false)}
                      className="text-xs font-medium text-[var(--gp-accent)] hover:underline"
                    >
                      {tr("显示全部事件")}
                    </button>
                  )}
                </div>
              </div>
            ) : (
              <>
                <div className="hidden shrink-0 items-center gap-2.5 border-b border-[#E6E8F0] bg-[#FAFBFD] px-4 py-2 text-[11px] font-semibold text-[#697089] sm:grid sm:grid-cols-[88px_minmax(0,1fr)_minmax(0,1.2fr)_96px_58px]">
                  <span>{tr("时间")}</span>
                  <span>{tr("操作动作")}</span>
                  <span>{tr("目标对象")}</span>
                  <span>{tr("操作人")}</span>
                  <span className="text-right">{tr("状态码")}</span>
                </div>
                <div className="min-h-0 flex-1 divide-y divide-[#EEF0F7] overflow-y-auto">
                  {visibleAudits.map((ev, idx) => {
                    const id = auditEventKey(ev, idx);
                    const isSelected = selectedAuditId === id;
                    const ts = ev.timestamp || ev.metadata?.creationTimestamp;
                    const methodText = resolveAuditMethod(ev);
                    const actorLabel = formatAuditActor(ev.actor);
                    return (
                      <button
                        key={id}
                        type="button"
                        aria-pressed={isSelected}
                        onClick={() => setSelectedAuditId((prev) => (prev === id ? null : id))}
                        className={cx(
                          "grid w-full cursor-pointer grid-cols-[88px_minmax(0,1fr)_58px] items-center gap-2 border-l-2 px-4 py-2.5 text-left text-xs transition-colors sm:grid-cols-[88px_minmax(0,1fr)_minmax(0,1.2fr)_96px_58px] sm:gap-2.5",
                          isSelected
                            ? "border-l-[var(--gp-accent)] bg-[var(--gp-accent-soft)]/70"
                            : "border-l-transparent hover:bg-[#F7F8FC]",
                          focusRing,
                        )}
                      >
                        <span
                          className="font-mono text-[11px] tabular-nums text-[#697089]"
                          title={formatDateTime(ts)}
                        >
                          {formatLogTime(ts)}
                        </span>
                        <span className="flex min-w-0 items-center gap-1.5">
                          <span className="hidden shrink-0 font-mono text-[11px] text-[#8A90A6] sm:inline">
                            {methodText}
                          </span>
                          <span className="truncate font-medium text-[#14161F]">
                            {describeAuditAction(ev)}
                          </span>
                        </span>
                        <span
                          className="hidden truncate font-mono text-[11px] text-[#5B6075] sm:block"
                          title={describeAuditTarget(ev)}
                        >
                          {describeAuditTarget(ev)}
                        </span>
                        <span
                          className="hidden truncate text-[11px] text-[#5B6075] sm:block"
                          title={[actorLabel, ev.clientIP, ev.attributes?.duration].filter(Boolean).join(" · ")}
                        >
                          {actorLabel}
                        </span>
                        <span className="flex justify-end">
                          <Badge tone={ev.statusCode >= 400 ? "danger" : "success"}>
                            {ev.statusCode}
                          </Badge>
                        </span>
                      </button>
                    );
                  })}
                </div>
              </>
            )}
          </div>
        )}

        {selectedAudit && (
          <div
            className="gp-fade-in absolute inset-0 z-20 flex justify-end bg-[#14161F]/18"
            onClick={(e) => {
              if (e.target === e.currentTarget) setSelectedAuditId(null);
            }}
          >
            <div
              role="dialog"
              aria-label={tr("审计详情")}
              className="gp-drawer-in flex h-full w-[min(500px,100%)] flex-col border-l border-[#E3E6F2] bg-[#FAFBFD] shadow-[-18px_0_44px_-16px_rgba(20,22,31,0.22)]"
            >
              <div className="flex h-11 shrink-0 items-center justify-between border-b border-[#E6E8F0] bg-white px-4">
                <span className="truncate text-[13px] font-semibold text-[#14161F]">
                  {describeAuditAction(selectedAudit)}
                </span>
                <button
                  type="button"
                  aria-label={tr("关闭审计详情")}
                  onClick={() => setSelectedAuditId(null)}
                  className={cx(
                    "inline-flex h-7 w-7 items-center justify-center rounded-md text-[#697089] transition-colors hover:bg-[#F1F3F9] hover:text-[#14161F]",
                    focusRing,
                  )}
                >
                  <X className="h-4 w-4" aria-hidden />
                </button>
              </div>
              <div className="min-h-0 flex-1 overflow-y-auto p-4">
                <AuditEventInspector
                  ev={selectedAudit}
                  isPlatformMode={isPlatformMode}
                  onTraceLogs={onTraceLogs}
                />
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Footer */}
      <div className="flex shrink-0 items-center justify-between border-t border-[#EEF0F7] bg-white px-4 py-2 text-xs text-[#5B6075]">
        <span className="tabular-nums">
          {auditBucket !== null || onlyAuditErrors
            ? tf("共 {length} / {length2} 条审计记录", { length: visibleAudits.length, length2: filteredAudits.length })
            : tf("共 {length} 条审计记录", { length: visibleAudits.length })}
          {onlyAuditErrors ? tr(" · 仅看异常") : ""}
        </span>
        <button
          type="button"
          disabled={visibleAudits.length === 0}
          onClick={handleExportAudits}
          className={cx(
            "inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 font-medium transition-colors",
            visibleAudits.length === 0
              ? "cursor-not-allowed text-[#A0A6BA]"
              : "text-[var(--gp-accent)] hover:bg-[var(--gp-accent-soft)]",
            focusRing,
          )}
        >
          <Download className="h-3.5 w-3.5" />
          <span>{tr("导出 CSV")}</span>
        </button>
      </div>
    </div>
  );
}

function AuditEventInspector({
  ev,
  isPlatformMode,
  onTraceLogs,
}: {
  ev: AuditEventItem;
  isPlatformMode: boolean;
  onTraceLogs?: (requestId: string) => void;
}) {
  const { t } = useWebI18n();
  const ts = ev.timestamp || ev.metadata?.creationTimestamp;
  const evTenant = ev.attributes?.tenant || ev.metadata?.tenant || t("平台");
  const durationText = ev.attributes?.duration || "—";
  const methodText = resolveAuditMethod(ev);
  const reqPayload = prettyAuditPayload(ev.attributes?.requestBody);
  const respPayload = prettyAuditPayload(ev.attributes?.responseBody);

  return (
    <div className="space-y-3">
      <dl className="grid grid-cols-2 gap-x-4 gap-y-2.5 rounded-[12px] bg-[#F7F8FC] px-3.5 py-3 text-[11px]">
        <div>
          <dt className="text-[#8A90A6]">{t("发生时间")}</dt>
          <dd className="mt-0.5 truncate font-mono font-medium text-[#14161F]">
            {formatDateTime(ts)}
          </dd>
        </div>
        <div>
          <dt className="text-[#8A90A6]">{t("状态码")}</dt>
          <dd className="mt-0.5">
            <Badge tone={ev.statusCode >= 400 ? "danger" : "success"}>{ev.statusCode}</Badge>
          </dd>
        </div>
        <div>
          <dt className="text-[#8A90A6]">{t("操作人")}</dt>
          <dd className="mt-0.5 truncate font-mono font-medium text-[#14161F]" title={ev.actor}>
            {formatAuditActor(ev.actor)}
          </dd>
        </div>
        <div>
          <dt className="text-[#8A90A6]">{t("工作区")}</dt>
          <dd className="mt-0.5 truncate font-mono font-medium text-[#14161F]">{evTenant}</dd>
        </div>
        <div>
          <dt className="text-[#8A90A6]">{t("请求方法")}</dt>
          <dd className="mt-0.5 font-mono font-medium text-[#14161F]">{methodText}</dd>
        </div>
        <div>
          <dt className="text-[#8A90A6]">{t("请求耗时")}</dt>
          <dd className="mt-0.5 truncate font-mono font-medium text-[#14161F]">{durationText}</dd>
        </div>
        <div>
          <dt className="text-[#8A90A6]">{t("客户端 IP")}</dt>
          <dd className="mt-0.5 truncate font-mono text-[#14161F]">{ev.clientIP || "—"}</dd>
        </div>
        <div>
          <dt className="text-[#8A90A6]">{t("客户端环境")}</dt>
          <dd
            className="mt-0.5 truncate font-mono text-[#14161F]"
            title={ev.attributes?.userAgent || ""}
          >
            {summarizeUserAgent(ev.attributes?.userAgent) || "—"}
          </dd>
        </div>
        <div className="col-span-2">
          <dt className="flex items-center justify-between gap-1 text-[#8A90A6]">
            <span>{t("请求 ID")}</span>
            {isPlatformMode && ev.requestID && onTraceLogs && (
              <button
                type="button"
                onClick={() => onTraceLogs(ev.requestID!)}
                className="font-sans text-[11px] font-medium text-[#2B3AE8] hover:underline"
              >
                {t("追踪日志")}
              </button>
            )}
          </dt>
          <dd className="mt-0.5 break-all font-mono text-[#14161F]">{ev.requestID || "—"}</dd>
        </div>
        <div className="col-span-2">
          <dt className="text-[#8A90A6]">{t("请求路径")}</dt>
          <dd className="mt-0.5 break-all font-mono text-[#14161F]">
            {describeAuditMethodPath(ev).replace(/^[A-Z]+\s+/, "")}
          </dd>
        </div>
      </dl>

      <div>
        <div className="mb-1 flex items-center justify-between text-[11px] font-medium text-[#5B6075]">
          <span>{t("请求载荷")}</span>
          {reqPayload.text && (
            <span className="font-mono text-[10px] text-[#8A90A6]">
              {reqPayload.isJson ? t("JSON · 已脱敏") : t("文本")}
            </span>
          )}
        </div>
        {reqPayload.text ? (
          <pre className="max-h-44 overflow-auto whitespace-pre-wrap break-all rounded-[10px] bg-[#14161F] p-3 font-mono text-[11px] leading-relaxed text-[#E6E8F0]">
            {reqPayload.text}
          </pre>
        ) : (
          <div className="rounded-[10px] border border-dashed border-[#DDE1EE] bg-white/70 px-3 py-2.5 text-[11px] text-[#8A90A6]">
            {t("暂无请求载荷")}
          </div>
        )}
      </div>

      <div>
        <div className="mb-1 flex items-center justify-between text-[11px] font-medium text-[#5B6075]">
          <span>{t("响应载荷")}</span>
          {respPayload.text && (
            <span className="font-mono text-[10px] text-[#8A90A6]">
              {respPayload.isJson ? t("JSON · 已脱敏") : t("文本")}
            </span>
          )}
        </div>
        {respPayload.text ? (
          <pre className="max-h-52 overflow-auto whitespace-pre-wrap break-all rounded-[10px] bg-[#14161F] p-3 font-mono text-[11px] leading-relaxed text-[#D8E8FF]">
            {respPayload.text}
          </pre>
        ) : (
          <div className="rounded-[10px] border border-dashed border-[#DDE1EE] bg-white/70 px-3 py-2.5 text-[11px] text-[#8A90A6]">
            {t("暂无响应载荷")}
          </div>
        )}
      </div>
    </div>
  );
}

export default function FloatingToolbox() {
  const { t } = useWebI18n();
  const pathname = usePathname();
  const { isAdmin, tenant, nodes } = useConsole();

  const isPlatformMode = Boolean(pathname?.startsWith("/console/admin")) && isAdmin;
  const hideDock = isTenantServerDetailPath(pathname);

  const [open, setOpen] = useState(false);
  const [stage, setStage] = useState<"menu" | "panel">("menu");
  const [activeTool, setActiveTool] = useState<ToolboxTool>("logs");
  const [logSeed, setLogSeed] = useState<{
    key: number;
    q?: string;
    instance?: string;
    tenant?: string;
    gateway?: string;
    service?: string;
  }>({ key: 0 });
  const [auditSeed, setAuditSeed] = useState<{ key: number; q?: string }>({ key: 0 });
  const [selectedNode, setSelectedNode] = useState("");
  const [terminalActivated, setTerminalActivated] = useState(false);
  const [termStatus, setTermStatus] = useState<TerminalConnectionStatus>("idle");
  const terminalRef = useRef<InteractiveTerminalHandle>(null);

  const resolvedNodeName = useMemo(() => {
    if (selectedNode && nodes.some((n) => n.metadata.name === selectedNode)) {
      return selectedNode;
    }
    const readyNode = nodes.find((n) => (n.status?.phase || "") === "Ready");
    return readyNode?.metadata.name || nodes[0]?.metadata.name || selectedNode || "";
  }, [nodes, selectedNode]);

  const selectedNodeObj = useMemo(
    () => nodes.find((n) => n.metadata.name === resolvedNodeName),
    [nodes, resolvedNodeName],
  );
  const selectedNodeReady = (selectedNodeObj?.status?.phase || "") === "Ready";

  useEffect(() => {
    const onCustomOpen = (ev: Event) => {
      const detail = (ev as CustomEvent<OpenToolboxDetail>).detail || {};
      if (detail.menu) {
        setStage("menu");
        setOpen((prev) => !prev);
        return;
      }
      if (detail.tool === "terminal" && isAdmin) {
        if (detail.node) setSelectedNode(detail.node);
        setActiveTool("terminal");
        setTerminalActivated(true);
      } else if (detail.tool === "audits") {
        setAuditSeed((prev) => ({ key: prev.key + 1, q: detail.q }));
        setActiveTool("audits");
      } else if (detail.gateway) {
        setLogSeed((prev) => ({
          key: prev.key + 1,
          q: detail.q,
          gateway: detail.gateway,
          service: detail.service,
        }));
        setActiveTool("logs");
      } else {
        setLogSeed((prev) => ({ key: prev.key + 1, q: detail.q, instance: detail.server }));
        setActiveTool("logs");
      }
      setStage("panel");
      setOpen(true);
    };
    window.addEventListener("gp:open-toolbox", onCustomOpen);
    return () => window.removeEventListener("gp:open-toolbox", onCustomOpen);
  }, [isAdmin]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && (stage === "menu" || activeTool !== "terminal")) {
        setOpen(false);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, stage, activeTool]);

  useEffect(() => {
    if (!isAdmin || !open || stage !== "panel" || activeTool !== "terminal") return;
    setTerminalActivated(true);
    const id = setTimeout(() => {
      terminalRef.current?.fit();
      terminalRef.current?.focus();
    }, 20);
    return () => clearTimeout(id);
  }, [isAdmin, open, stage, activeTool, resolvedNodeName]);

  const directoryGroups: ToolboxDirectoryGroup[] = useMemo(() => {
    const groups: ToolboxDirectoryGroup[] = [
      {
        title: t("日志与审计"),
        items: [
          {
            key: "logs",
            icon: <LogIcon className="h-4 w-4" />,
            title: t("日志查询"),
            active: stage === "panel" && activeTool === "logs",
            onSelect: () => {
              setActiveTool("logs");
              setStage("panel");
            },
          },
          {
            key: "audits",
            icon: <Clock className="h-4 w-4" />,
            title: t("操作审计"),
            active: stage === "panel" && activeTool === "audits",
            onSelect: () => {
              setActiveTool("audits");
              setStage("panel");
            },
          },
        ],
      },
    ];
    if (isAdmin) {
      groups.push({
        title: t("节点运维"),
        badge: nodes.length > 0 ? <span className="font-mono">{nodes.length} {t("台")}</span> : undefined,
        items: [
          {
            key: "terminal",
            icon: <Terminal className="h-4 w-4" />,
            title: t("节点终端"),
            active: stage === "panel" && activeTool === "terminal",
            onSelect: () => {
              setActiveTool("terminal");
              setStage("panel");
              setTerminalActivated(true);
            },
          },
        ],
      });
    }
    return groups;
  }, [stage, activeTool, isAdmin, nodes.length, t]);

  if (hideDock) {
    return null;
  }

  const scopeLabel = isPlatformMode ? t("全平台") : tenant || t("当前工作区");
  const isTerminalTool = activeTool === "terminal" && isAdmin;
  const isWideModal = !isTerminalTool;
  const activeTitle = isTerminalTool ? t("节点终端") : activeTool === "logs" ? t("日志查询") : t("操作审计");
  const showPanel = open && stage === "panel";

  return (
    <>
      {open && stage === "menu" && (
        <ToolboxDirectoryCard
          subtitle={scopeLabel}
          groups={directoryGroups}
          onClose={() => setOpen(false)}
        />
      )}

      {(showPanel || (isAdmin && terminalActivated)) && (
        <>
          {showPanel && isWideModal && (
            <div
              aria-hidden
              onClick={() => setOpen(false)}
              className="gp-fade-in fixed inset-0 z-40 bg-[#14161F]/35 backdrop-blur-[2px]"
            />
          )}
          <div
            className={cx(
              isTerminalTool
                ? "fixed inset-x-3 bottom-[4.5rem] z-50 sm:inset-x-auto sm:bottom-20 sm:right-6"
                : "pointer-events-none fixed inset-0 z-50 flex items-center justify-center p-2.5 sm:p-4",
              !showPanel && "hidden",
            )}
          >
            <aside
              role="dialog"
              aria-modal={isWideModal ? true : undefined}
              aria-hidden={!showPanel}
              aria-label={activeTitle}
              className={cx(
                "pointer-events-auto flex flex-col overflow-hidden border border-[#E3E6F2] bg-white",
                isTerminalTool
                  ? "gp-popover-in h-[min(480px,calc(100dvh-9rem))] w-full rounded-[16px] shadow-[0_20px_50px_-16px_rgba(20,22,31,0.22)] sm:w-[min(620px,calc(100vw-3rem))]"
                  : "gp-modal-in h-[min(86dvh,820px)] w-full max-w-[1120px] rounded-[18px] shadow-[0_28px_70px_-20px_rgba(20,22,31,0.32)]",
              )}
            >
            {/* Unified Modal Header with Spring Segmented Switcher */}
            <div className="flex min-h-[48px] shrink-0 flex-wrap items-center justify-between gap-2 border-b border-[#E3E6F2] bg-[#F8F9FC] px-3 py-1.5 sm:px-3.5">
              <div className="flex min-w-0 items-center gap-2.5">
                <Segmented<ToolboxTool>
                  size="sm"
                  label={t("切换工具")}
                  value={activeTool}
                  onChange={(next) => {
                    setActiveTool(next);
                    if (next === "terminal") setTerminalActivated(true);
                  }}
                  items={[
                    { value: "logs", label: t("日志查询") },
                    { value: "audits", label: t("操作审计") },
                    ...(isAdmin ? [{ value: "terminal" as const, label: t("节点终端") }] : []),
                  ]}
                />
                <span className="hidden h-3.5 w-px shrink-0 bg-[#DDE1EE] sm:inline-block" aria-hidden />
                {isTerminalTool ? (
                  <div className="flex min-w-0 items-center gap-2">
                    <span
                      className={cx(
                        "h-2 w-2 shrink-0 rounded-full",
                        !selectedNodeReady
                          ? "bg-[#8A90A6]"
                          : termStatus === "connected"
                            ? "bg-[#1F9D55]"
                            : termStatus === "connecting"
                              ? "animate-pulse bg-[#D97706]"
                              : termStatus === "error"
                                ? "bg-[#C83A2B]"
                                : "bg-[#8A90A6]",
                      )}
                      aria-hidden
                    />
                    <Select
                      aria-label={t("切换管理节点")}
                      value={resolvedNodeName}
                      onChange={(e) => setSelectedNode(e.target.value)}
                      disabled={nodes.length === 0}
                      className="!h-[26px] w-auto min-w-[124px] max-w-[180px] shrink-0 rounded-[7px] border-[#E3E6F2] bg-white !py-0 !pl-2.5 !pr-7 font-mono text-[11.5px] font-medium leading-normal text-[#14161F]"
                    >
                      {nodes.length === 0 ? (
                        <option value="">{t("暂无节点")}</option>
                      ) : (
                        nodes.map((n) => (
                          <option key={n.metadata.name} value={n.metadata.name}>
                            {n.metadata.name}
                            {(n.status?.phase || "") === "Ready" ? "" : t(" (离线)")}
                          </option>
                        ))
                      )}
                    </Select>
                    {terminalActivated &&
                      selectedNodeReady &&
                      termStatus !== "connected" &&
                      termStatus !== "idle" && (
                        <span
                          className={cx(
                            "shrink-0 text-[11px] font-medium",
                            termStatus === "connecting"
                              ? "text-[#B45309]"
                              : termStatus === "error"
                                ? "text-[#C83A2B]"
                                : "text-[#5B6075]",
                          )}
                        >
                          {termStatus === "connecting" ? t("连接中") : termStatus === "error" ? t("连接异常") : t("已断开")}
                        </span>
                      )}
                  </div>
                ) : (
                  <span className="hidden truncate text-xs text-[#8A90A6] sm:inline">
                    {t("范围")} <strong className="ml-0.5 font-medium text-[#3D4258]">{scopeLabel}</strong>
                  </span>
                )}
              </div>

              <div className="flex shrink-0 items-center gap-1.5">
                {isTerminalTool && (
                  <>
                    {selectedNodeReady && (termStatus === "disconnected" || termStatus === "error") && (
                      <Button
                        variant="secondary"
                        size="sm"
                        icon={<RotateCw className="h-3 w-3" />}
                        onClick={() => terminalRef.current?.reconnect()}
                        className="!h-[26px] !gap-1 !rounded-[7px] !border-[#C6D4FF] !bg-[#EEF1FF] !px-2 !text-[11px] !font-semibold !text-[#2B3AE8] hover:!bg-[#2B3AE8] hover:!text-white"
                      >
                        {t("重新连接")}
                      </Button>
                    )}
                    <button
                      type="button"
                      title={t("清空屏幕 (Ctrl+L)")}
                      onClick={() => terminalRef.current?.clear()}
                      className={cx(
                        "inline-flex h-[26px] items-center rounded-[7px] border border-[#E3E6F2] bg-white px-2.5 text-[11px] font-medium text-[#14161F] transition-colors hover:bg-[#F2F4FA]",
                        focusRing,
                      )}
                    >
                      {t("清屏")}
                    </button>
                  </>
                )}
                <button
                  type="button"
                  title={t("收起工具箱")}
                  aria-label={t("收起工具箱")}
                  onClick={() => setOpen(false)}
                  className={cx(
                    "inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-[7px] text-[#5B6075] transition-colors hover:bg-[#E8ECF5] hover:text-[#14161F]",
                    focusRing,
                  )}
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>

            {activeTool === "logs" && (
              <ToolboxLogsView
                key={`logs-${logSeed.key}`}
                isPlatformMode={isPlatformMode}
                initialQuery={logSeed.q}
                initialInstance={logSeed.instance}
                initialTenant={logSeed.tenant}
                initialGateway={logSeed.gateway}
                initialService={logSeed.service}
                onTraceAudit={(reqId) => {
                  setAuditSeed((prev) => ({ key: prev.key + 1, q: reqId }));
                  setActiveTool("audits");
                }}
              />
            )}
            {activeTool === "audits" && (
              <ToolboxAuditsView
                key={`audits-${auditSeed.key}`}
                isPlatformMode={isPlatformMode}
                initialQuery={auditSeed.q}
                onTraceLogs={(reqId) => {
                  setLogSeed((prev) => ({ key: prev.key + 1, q: reqId }));
                  setActiveTool("logs");
                }}
              />
            )}
            {isAdmin && terminalActivated && (
              <div className={cx("min-h-0 flex-1 overflow-hidden bg-[#F7F8FC]", activeTool !== "terminal" && "hidden")}>
                {nodes.length === 0 ? (
                  <div className="flex h-full items-center justify-center p-6 text-xs text-[#8A90A6]">
                    {t("暂无已注册的计算节点")}
                  </div>
                ) : (
                  <InteractiveTerminal
                    ref={terminalRef}
                    targetScope="node"
                    name={resolvedNodeName}
                    running={selectedNodeReady && Boolean(resolvedNodeName)}
                    activated={terminalActivated}
                    visible={showPanel && isTerminalTool}
                    onStatusChange={setTermStatus}
                  />
                )}
              </div>
            )}
            </aside>
          </div>
        </>
      )}

      {/* KubeSphere-Style Single Bottom-Right Icon Trigger Button (Desktop only; mobile trigger lives in TopBar) */}
      <div className="fixed bottom-6 right-6 z-40 hidden lg:block">
        <button
          type="button"
          title={open ? t("收起工具箱") : t("打开工具箱")}
          aria-label={open ? t("收起工具箱") : t("打开工具箱")}
          aria-expanded={open}
          onClick={() => {
            if (open) {
              setOpen(false);
            } else {
              setStage("menu");
              setOpen(true);
            }
          }}
          className={cx(
            "inline-flex h-11 w-11 items-center justify-center rounded-full border shadow-[0_16px_38px_-12px_rgba(20,22,31,0.18)] backdrop-blur-md transition-[background-color,border-color,transform,box-shadow] active:scale-[0.94]",
            open
              ? "border-[var(--gp-accent)] bg-[var(--gp-accent)] text-white hover:bg-[var(--gp-accent-hover)]"
              : "border-[#E3E6F2] bg-white/95 text-[#14161F] hover:-translate-y-0.5 hover:bg-[#F2F4FB]",
            focusRing,
          )}
        >
          <Wrench className={cx("h-4.5 w-4.5 transition-transform duration-200", open ? "rotate-12 text-white" : "text-[var(--gp-accent)]")} />
        </button>
      </div>
    </>
  );
}
