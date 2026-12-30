"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { ListChecks, Loader2, RefreshCw, X, XCircle } from "lucide-react";
import { LogIcon } from "./icons";
import { useConsole } from "../../console/ConsoleProvider";
import { relativeTime } from "../../console/lib/format";
import { errorMessage } from "../../console/lib/session";
import type { CoreTask, KubeList, RegistryTask } from "../../console/lib/types";
import { subscribeResourceWatch } from "../../console/lib/ws";
import { TaskLogModal, type TaskStepItem } from "./shared/TaskLogModal";
import { Badge, IconButton, MoreMenu, Segmented, focusRing } from "./ui";
import { getWebLocale, useWebI18n, trWeb, trfWeb } from "@/app/lib/i18n";
import { localizeAsyncStatusMessage } from "@/app/lib/i18n/status_messages";

type TaskSource = "core" | "registry";
type FilterMode = "all" | "active" | "failed";

interface UnifiedTaskItem {
  key: string;
  source: TaskSource;
  id: string;
  tenant?: string;
  kindLabel: string;
  title: string;
  phase: "Pending" | "Running" | "Cancelling" | "Cancelled" | "Succeeded" | "Failed";
  progress: number;
  message?: string;
  errorDetail?: string;
  timestamp?: string;
  logPath: string;
  cancelPath: string;
  stage?: string;
}

function normalizePhase(
  phase?: string,
  state?: string,
): UnifiedTaskItem["phase"] {
  if (state === "Cancelled") {
    if (phase === "Cancelled" || phase === "Failed" || phase === "Succeeded") {
      return "Cancelled";
    }
    return "Cancelling";
  }
  switch (phase) {
    case "Running":
      return "Running";
    case "Cancelling":
      return "Cancelling";
    case "Cancelled":
      return "Cancelled";
    case "Succeeded":
      return "Succeeded";
    case "Failed":
      return "Failed";
    default:
      return "Pending";
  }
}

function coreKindLabel(kind?: string): string {
  switch (kind) {
    case "Backup":
    case "BackupCreate":
      return trWeb("创建备份");
    case "Restore":
    case "BackupRestore":
      return trWeb("恢复备份");
    case "BackupDelete":
      return trWeb("删除备份");
    case "Schedule":
    case "ScheduleRun":
      return trWeb("定时任务");
    case "Prewarm":
    case "NodePrewarm":
      return trWeb("节点预热");
    default:
      return kind || trWeb("后台任务");
  }
}

function formatCoreTaskTarget(t: CoreTask, fallbackID: string): string {
  const name = t.spec.targetRef?.name?.trim() || "";
  const sub = t.spec.targetRef?.subTarget?.trim() || "";
  if (name && sub && !sub.includes("/")) {
    return `${name} · ${sub}`;
  }
  return name || fallbackID;
}

function toUnifiedCoreTask(t: CoreTask): UnifiedTaskItem {
  const tenant = t.metadata.tenant?.trim() || "";
  const id = t.metadata.name;
  const base = tenant
    ? `/apis/core.gamepanel.io/v1/tenants/${encodeURIComponent(tenant)}/tasks/${encodeURIComponent(id)}`
    : `/apis/core.gamepanel.io/v1/tasks/${encodeURIComponent(id)}`;
  const target = formatCoreTaskTarget(t, id);
  return {
    key: `core:${tenant}:${id}`,
    source: "core",
    id,
    tenant: tenant || undefined,
    kindLabel: coreKindLabel(t.spec.kind),
    title: target,
    phase: normalizePhase(t.status?.phase, t.spec.state),
    progress: t.status?.progress ?? 0,
    message: localizeAsyncStatusMessage(t.status?.message, getWebLocale(), t.status?.errorCode),
    errorDetail: t.status?.errorDetail,
    timestamp: t.status?.finishedAt || t.status?.startedAt || t.metadata.creationTimestamp,
    logPath: `${base}/log`,
    cancelPath: `${base}/state`,
    stage: t.status?.stage,
  };
}

function toUnifiedRegistryTask(t: RegistryTask): UnifiedTaskItem {
  const id = t.metadata.name;
  const base = `/apis/registry.gamepanel.io/v1/tasks/${encodeURIComponent(id)}`;
  const ref = t.spec.targetRef;
  const target = ref?.package
    ? `${ref.package}@${ref.version || "latest"}`
    : ref?.name || id;
  return {
    key: `registry::${id}`,
    source: "registry",
    id,
    kindLabel: trWeb("镜像同步"),
    title: target,
    phase: normalizePhase(t.status?.phase, t.spec.state),
    progress: t.status?.progress ?? 0,
    message: localizeAsyncStatusMessage(t.status?.message, getWebLocale(), t.status?.errorCode),
    errorDetail: t.status?.errorDetail,
    timestamp: t.status?.finishedAt || t.status?.startedAt || t.metadata.creationTimestamp,
    logPath: `${base}/log`,
    cancelPath: `${base}/state`,
    stage: t.status?.stage,
  };
}

function phaseBadge(phase: UnifiedTaskItem["phase"]): {
  tone: "success" | "warning" | "danger" | "accent" | "neutral";
  label: string;
} {
  switch (phase) {
    case "Succeeded":
      return { tone: "success", label: trWeb("已完成") };
    case "Failed":
      return { tone: "danger", label: trWeb("失败") };
    case "Cancelled":
      return { tone: "neutral", label: trWeb("已取消") };
    case "Cancelling":
      return { tone: "warning", label: trWeb("取消中") };
    case "Running":
      return { tone: "accent", label: trWeb("进行中") };
    default:
      return { tone: "neutral", label: trWeb("排队中") };
  }
}

function buildStepsForUnifiedTask(item: UnifiedTaskItem): TaskStepItem[] {
  const defs =
    item.source === "registry"
      ? [
          { id: "Queued", label: trWeb("领取同步任务") },
          { id: "Resolving", label: trWeb("解析上游发布地址") },
          { id: "Downloading", label: trWeb("下载上游文件") },
          { id: "Archiving", label: trWeb("校验与归档打包") },
          { id: "Uploading", label: trWeb("上传至镜像存储") },
        ]
      : [
          { id: "queued", label: trWeb("创建并调度任务") },
          { id: "running", label: trfWeb("执行{kindLabel}", { kindLabel: item.kindLabel }) },
          { id: "done", label: trWeb("状态校验与收尾") },
        ];

  if (item.phase === "Succeeded") {
    return defs.map((s) => ({ ...s, status: "done" }));
  }
  if (item.phase === "Pending") {
    return defs.map((s, i) => ({
      ...s,
      status: i === 0 ? "running" : "pending",
      detail: i === 0 ? item.message || trWeb("等待执行器认领") : undefined,
    }));
  }
  if (item.phase === "Running" || item.phase === "Cancelling") {
    const idx =
      item.source === "registry"
        ? Math.max(0, defs.findIndex((s) => s.id === item.stage))
        : 1;
    return defs.map((s, i) => ({
      ...s,
      status: i < idx ? "done" : i === idx ? "running" : "pending",
      detail: i === idx ? item.message || undefined : undefined,
    }));
  }
  const failIdx = item.source === "registry" ? Math.min(2, defs.length - 1) : 1;
  const term = item.phase === "Cancelled" ? "cancelled" : "failed";
  return defs.map((s, i) => ({
    ...s,
    status: i < failIdx ? "done" : i === failIdx ? term : "pending",
    detail: i === failIdx ? item.message || item.errorDetail : undefined,
  }));
}

export function TaskActivityMenu() {
  const { t: tr, tf } = useWebI18n();
  const { isAdmin, tenant, token, apiFetch, toast } = useConsole();
  const [open, setOpen] = useState(false);
  const [filter, setFilter] = useState<FilterMode>("all");
  const [coreTasks, setCoreTasks] = useState<CoreTask[]>([]);
  const [registryTasks, setRegistryTasks] = useState<RegistryTask[]>([]);
  const [loading, setLoading] = useState(false);
  const [cancellingKey, setCancellingKey] = useState<string | null>(null);
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const [anchorPos, setAnchorPos] = useState<{ top: number; right: number }>({ top: 60, right: 16 });
  const ref = useRef<HTMLDivElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);

  const updateAnchorPos = useCallback(() => {
    const rect = ref.current?.getBoundingClientRect();
    if (!rect || typeof window === "undefined") return;
    setAnchorPos({
      top: Math.round(rect.bottom + 8),
      right: Math.max(12, Math.round(window.innerWidth - rect.right)),
    });
  }, []);

  useEffect(() => {
    if (!open) return;
    updateAnchorPos();
    const onDown = (e: MouseEvent) => {
      const target = e.target as Node | null;
      if (!target) return;
      if (ref.current?.contains(target) || panelRef.current?.contains(target)) return;
      if (target instanceof Element && target.closest('[role="menu"]')) return;
      setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    window.addEventListener("resize", updateAnchorPos);
    window.addEventListener("scroll", updateAnchorPos, true);
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("resize", updateAnchorPos);
      window.removeEventListener("scroll", updateAnchorPos, true);
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open, updateAnchorPos]);

  const coreListPath = isAdmin
    ? "/apis/core.gamepanel.io/v1/tasks"
    : tenant
      ? `/apis/core.gamepanel.io/v1/tenants/${encodeURIComponent(tenant)}/tasks`
      : "";

  const loadTasks = useCallback(async () => {
    if (!coreListPath && !isAdmin) return;
    setLoading(true);
    try {
      const reqs: Promise<Response | null>[] = [
        coreListPath ? apiFetch(`${coreListPath}?limit=40`) : Promise.resolve(null),
        isAdmin ? apiFetch("/apis/registry.gamepanel.io/v1/tasks?limit=40") : Promise.resolve(null),
      ];
      const [cRes, rRes] = await Promise.all(reqs);
      if (cRes?.ok) {
        const json = (await cRes.json()) as KubeList<CoreTask>;
        setCoreTasks((json.items || []).filter((t) => !t.metadata.deletionTimestamp));
      }
      if (rRes?.ok) {
        const json = (await rRes.json()) as KubeList<RegistryTask>;
        setRegistryTasks((json.items || []).filter((t) => !t.metadata.deletionTimestamp));
      }
    } catch {
      /* ignore transient errors */
    } finally {
      setLoading(false);
    }
  }, [apiFetch, coreListPath, isAdmin]);

  useEffect(() => {
    void loadTasks();
  }, [loadTasks]);

  useEffect(() => {
    if (open) void loadTasks();
  }, [open, loadTasks]);

  useEffect(() => {
    if (!token) return;
    const unsubs: Array<() => void> = [];
    if (coreListPath) {
      unsubs.push(
        subscribeResourceWatch<CoreTask>({
          path: coreListPath,
          token,
          onEvent: (ev) => {
            const obj = ev.object;
            const name = obj?.metadata?.name;
            if (!name) return;
            const key = `${obj.metadata.tenant || ""}/${name}`;
            setCoreTasks((prev) => {
              if (ev.type === "DELETED") {
                return prev.filter((x) => `${x.metadata.tenant || ""}/${x.metadata.name}` !== key);
              }
              const idx = prev.findIndex((x) => `${x.metadata.tenant || ""}/${x.metadata.name}` === key);
              if (idx === -1) return [obj, ...prev].slice(0, 60);
              const next = [...prev];
              next[idx] = obj;
              return next;
            });
          },
        }),
      );
    }
    if (isAdmin) {
      unsubs.push(
        subscribeResourceWatch<RegistryTask>({
          path: "/apis/registry.gamepanel.io/v1/tasks",
          token,
          onEvent: (ev) => {
            const obj = ev.object;
            const name = obj?.metadata?.name;
            if (!name) return;
            setRegistryTasks((prev) => {
              if (ev.type === "DELETED") return prev.filter((x) => x.metadata.name !== name);
              const idx = prev.findIndex((x) => x.metadata.name === name);
              if (idx === -1) return [obj, ...prev].slice(0, 60);
              const next = [...prev];
              next[idx] = obj;
              return next;
            });
          },
        }),
      );
    }
    return () => {
      for (const stop of unsubs) stop();
    };
  }, [token, coreListPath, isAdmin]);

  const unifiedTasks = useMemo(() => {
    const merged: UnifiedTaskItem[] = [
      ...coreTasks.map(toUnifiedCoreTask),
      ...registryTasks.map(toUnifiedRegistryTask),
    ];
    merged.sort((a, b) => {
      const aActive = a.phase === "Pending" || a.phase === "Running" || a.phase === "Cancelling" ? 1 : 0;
      const bActive = b.phase === "Pending" || b.phase === "Running" || b.phase === "Cancelling" ? 1 : 0;
      if (aActive !== bActive) return bActive - aActive;
      const ta = a.timestamp ? new Date(a.timestamp).getTime() : 0;
      const tb = b.timestamp ? new Date(b.timestamp).getTime() : 0;
      return tb - ta;
    });
    return merged.slice(0, 40);
  }, [coreTasks, registryTasks]);

  const activeCount = useMemo(
    () =>
      unifiedTasks.filter(
        (t) => t.phase === "Pending" || t.phase === "Running" || t.phase === "Cancelling",
      ).length,
    [unifiedTasks],
  );

  const failedCount = useMemo(
    () => unifiedTasks.filter((t) => t.phase === "Failed").length,
    [unifiedTasks],
  );

  const visibleTasks = useMemo(() => {
    if (filter === "active") {
      return unifiedTasks.filter(
        (t) => t.phase === "Pending" || t.phase === "Running" || t.phase === "Cancelling",
      );
    }
    if (filter === "failed") {
      return unifiedTasks.filter((t) => t.phase === "Failed");
    }
    return unifiedTasks;
  }, [unifiedTasks, filter]);

  const selectedTask = useMemo(
    () => (selectedKey ? unifiedTasks.find((t) => t.key === selectedKey) || null : null),
    [selectedKey, unifiedTasks],
  );

  const handleCancel = useCallback(
    async (item: UnifiedTaskItem) => {
      setCancellingKey(item.key);
      try {
        const res = await apiFetch(item.cancelPath, {
          method: "PUT",
          body: JSON.stringify({ state: "Cancelled", cancelReason: tr("用户主动取消任务") }),
        });
        if (!res.ok) throw new Error(await errorMessage(res, tr("取消任务失败")));
        toast("success", tr("已发送取消指令"));
        await loadTasks();
      } catch (err) {
        toast("error", err instanceof Error ? err.message : tr("取消任务失败"));
      } finally {
        setCancellingKey(null);
      }
    },
    [apiFetch, loadTasks, toast, tr],
  );

  return (
    <>
      <div className="relative" ref={ref}>
        <button
          type="button"
          onClick={() => setOpen((v) => !v)}
          aria-expanded={open}
          aria-haspopup="dialog"
          aria-label={activeCount > 0 ? tf("后台任务（{activeCount} 项进行中）", { activeCount }) : tr("后台任务")}
          title={activeCount > 0 ? tf("后台任务（{activeCount} 项进行中）", { activeCount }) : tr("后台任务")}
          className={`relative inline-flex h-8.5 w-8.5 items-center justify-center rounded-lg text-[#5B6075] transition-[background-color,color,transform] active:scale-[0.96] hover:bg-[#F1F3FB] hover:text-[#14161F] ${
            open ? "bg-[#F1F3FB] text-[#14161F]" : ""
          } ${focusRing}`}
        >
          {activeCount > 0 ? (
            <Loader2 className="h-4 w-4 animate-spin text-[#2B3AE8]" aria-hidden />
          ) : (
            <ListChecks className="h-4 w-4" aria-hidden />
          )}
          {activeCount > 0 ? (
            <span className="absolute -right-0.5 -top-0.5 inline-flex h-4 min-w-4 items-center justify-center rounded-full bg-[#2B3AE8] px-1 text-[10px] font-semibold tabular-nums text-white">
              {activeCount > 9 ? "9+" : activeCount}
            </span>
          ) : failedCount > 0 ? (
            <span
              className="absolute right-1.5 top-1.5 h-1.5 w-1.5 rounded-full bg-[#D92D20]"
              aria-hidden
            />
          ) : null}
        </button>

        {open &&
          typeof document !== "undefined" &&
          createPortal(
            <>
              <div
                aria-hidden="true"
                onClick={() => setOpen(false)}
                className="fixed inset-0 top-14 z-[65] bg-[#14161F]/20 backdrop-blur-[1px] sm:hidden"
              />
              <div
                ref={panelRef}
                role="dialog"
                aria-label={tr("后台任务中心")}
                style={
                  {
                    "--gp-task-top": `${anchorPos.top}px`,
                    "--gp-task-right": `${anchorPos.right}px`,
                  } as React.CSSProperties
                }
                className="gp-popover-in fixed inset-x-3 top-[60px] z-[70] flex max-h-[calc(100dvh-5rem)] flex-col overflow-hidden rounded-2xl border border-[#E3E6F2] bg-white shadow-[0_20px_50px_rgba(20,22,31,0.16)] sm:inset-x-auto sm:top-[var(--gp-task-top)] sm:right-[var(--gp-task-right)] sm:max-h-[calc(100dvh-5rem)] sm:w-[420px] sm:shadow-[0_20px_50px_rgba(20,22,31,0.12)]"
              >
                <div className="flex shrink-0 items-center justify-between border-b border-[#EEF0F7] px-4 py-3">
                  <div className="flex items-center gap-2">
                    <span className="text-sm font-semibold text-[#14161F]">{tr("后台任务")}</span>
                    {activeCount > 0 && (
                      <Badge tone="accent">{activeCount} {tr("项进行中")}</Badge>
                    )}
                  </div>
                  <div className="flex items-center gap-1">
                    <IconButton
                      label={tr("刷新任务列表")}
                      className="h-7 w-7 bg-transparent"
                      onClick={() => void loadTasks()}
                      disabled={loading}
                    >
                      <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} aria-hidden />
                    </IconButton>
                    <IconButton
                      label={tr("关闭任务列表")}
                      className="h-7 w-7 bg-transparent sm:hidden"
                      onClick={() => setOpen(false)}
                    >
                      <X className="h-3.5 w-3.5" aria-hidden />
                    </IconButton>
                  </div>
                </div>

                <div className="shrink-0 border-b border-[#EEF0F7] bg-[#FAFBFD] px-4 py-2">
                  <Segmented<FilterMode>
                    size="sm"
                    label={tr("任务状态筛选")}
                    value={filter}
                    onChange={setFilter}
                    items={[
                      { value: "all", label: tr("全部") },
                      { value: "active", label: tr("进行中") },
                      { value: "failed", label: tr("异常") },
                    ]}
                  />
                </div>

                <div className="min-h-0 flex-1 overflow-y-auto divide-y divide-[#EEF0F7] sm:max-h-[380px]">
                  {visibleTasks.length === 0 ? (
                    <div className="px-4 py-10 text-center text-xs text-[#8A90A6]">
                      {filter === "active"
                        ? tr("当前没有正在执行的后台任务")
                        : filter === "failed"
                          ? tr("最近没有异常任务")
                          : tr("暂无后台任务记录")}
                    </div>
                  ) : (
                    visibleTasks.map((item) => {
                      const badge = phaseBadge(item.phase);
                      const isActive =
                        item.phase === "Pending" ||
                        item.phase === "Running" ||
                        item.phase === "Cancelling";
                      const canCancel = item.phase === "Pending" || item.phase === "Running";
                      const rowBusy = cancellingKey === item.key;

                      const summaryText =
                        item.phase === "Failed"
                          ? item.message || item.errorDetail || tr("任务执行失败")
                          : item.phase === "Cancelled"
                            ? item.message || tr("任务已取消")
                            : item.message || tr("任务已完成");

                      return (
                        <div
                          key={item.key}
                          className="flex min-h-[64px] items-center justify-between gap-2.5 px-3.5 py-2.5 transition-colors hover:bg-[#FAFBFD] sm:gap-3 sm:px-4"
                        >
                          <button
                            type="button"
                            onClick={() => {
                              setSelectedKey(item.key);
                              setOpen(false);
                            }}
                            className={`min-w-0 flex-1 space-y-1 text-left ${focusRing} rounded`}
                          >
                            <div className="flex items-center gap-1.5">
                              <span className="shrink-0 rounded bg-[#F1F3FB] px-1.5 py-0.5 text-[11px] font-medium text-[#5B6075]">
                                {item.kindLabel}
                              </span>
                              <span className="truncate text-[13px] font-medium text-[#14161F]">
                                {item.title}
                              </span>
                            </div>
                            <div className="flex h-4 items-center gap-1.5 text-[11px]">
                              {isActive ? (
                                <>
                                  <progress
                                    className="gp-progress w-16 shrink-0 sm:w-24"
                                    max={100}
                                    {...(item.progress > 0 ? { value: Math.min(100, item.progress) } : {})}
                                  />
                                  {item.progress > 0 ? (
                                    <span className="shrink-0 tabular-nums text-[#5B6075]">
                                      {item.progress}%
                                    </span>
                                  ) : (
                                    <span className="truncate text-[#5B6075]">
                                      {item.message || tr("执行中")}
                                    </span>
                                  )}
                                </>
                              ) : (
                                <span
                                  className={`truncate ${
                                    item.phase === "Failed" ? "text-[#B42318]" : "text-[#8A90A6]"
                                  }`}
                                  title={summaryText}
                                >
                                  {summaryText}
                                </span>
                              )}
                              {item.timestamp && (
                                <span className="shrink-0 text-[#8A90A6]">
                                  · {relativeTime(item.timestamp)}
                                </span>
                              )}
                            </div>
                          </button>

                          <div className="flex shrink-0 items-center gap-1">
                            <Badge tone={badge.tone}>{badge.label}</Badge>
                            <IconButton
                              label={tr("查看任务日志")}
                              className="hidden h-7 w-7 bg-transparent sm:inline-flex"
                              onClick={() => {
                                setSelectedKey(item.key);
                                setOpen(false);
                              }}
                            >
                              <LogIcon className="h-3.5 w-3.5" aria-hidden />
                            </IconButton>
                            {canCancel && (
                              <MoreMenu
                                label={tf("任务 {id} 更多操作", { id: item.id })}
                                disabled={rowBusy}
                                items={[
                                  {
                                    label: tr("取消任务"),
                                    icon: <XCircle className="h-3.5 w-3.5" aria-hidden />,
                                    danger: true,
                                    disabled: rowBusy,
                                    onSelect: () => void handleCancel(item),
                                  },
                                ]}
                              />
                            )}
                          </div>
                        </div>
                      );
                    })
                  )}
                </div>
              </div>
            </>,
            document.body,
          )}
      </div>

      {selectedTask && (
        <TaskLogModal
          open={Boolean(selectedTask)}
          onClose={() => setSelectedKey(null)}
          wsPath={selectedTask.logPath}
          token={token}
          title={`${selectedTask.kindLabel} · ${selectedTask.title}`}
          taskId={selectedTask.id}
          badgeTone={phaseBadge(selectedTask.phase).tone}
          badgeLabel={phaseBadge(selectedTask.phase).label}
          message={selectedTask.message}
          errorDetail={selectedTask.phase === "Failed" ? selectedTask.errorDetail : undefined}
          steps={buildStepsForUnifiedTask(selectedTask)}
          progress={selectedTask.progress}
          isIndeterminate={
            (selectedTask.phase === "Pending" ||
              selectedTask.phase === "Running" ||
              selectedTask.phase === "Cancelling") &&
            selectedTask.progress <= 0
          }
          isActive={
            selectedTask.phase === "Pending" ||
            selectedTask.phase === "Running" ||
            selectedTask.phase === "Cancelling"
          }
          canCancel={selectedTask.phase === "Pending" || selectedTask.phase === "Running"}
          cancelling={cancellingKey === selectedTask.key}
          onCancel={() => void handleCancel(selectedTask)}
          backLabel={tr("关闭")}
        />
      )}
    </>
  );
}
