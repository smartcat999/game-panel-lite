"use client";

import { useMemo, useState } from "react";
import { FileText as LogIcon, RefreshCw, Trash2, XCircle } from "lucide-react";
import { trWeb, useWebI18n } from "../../../lib/i18n";
import { relativeTime } from "../../../console/lib/format";
import type {
  AppItem,
  CoreTask,
  PrewarmJobItem,
  PrewarmNodeStatus,
  RegistryArtifact,
} from "../../../console/lib/types";
import { TaskLogModal, type TaskStepItem } from "../shared/TaskLogModal";
import {
  Badge,
  CopyButton,
  EmptyState,
  IconButton,
  Mono,
  MoreMenu,
  focusRing,
  type MenuItem,
} from "../ui";

export type NodeCacheSubTab = "jobs" | "artifacts" | "images";

export interface NodePrewarmRow {
  job: PrewarmJobItem;
  entry: PrewarmNodeStatus;
  task?: CoreTask;
}

function humanizePrewarmMessage(raw?: string): string {
  const s = (raw || "").trim();
  const low = s.toLowerCase();
  if (!low) return trWeb("节点预热缓存失败，请检查镜像站配置与节点网络");
  if (low.includes("已取消") || low.includes("cancelled") || low.includes("canceled")) {
    return trWeb("任务已取消");
  }
  if (low.includes("blocked loopback resolution")) {
    return trWeb("上游域名解析被拦截（DNS 污染），请在「镜像设置 → 网络代理」配置可用代理后重试");
  }
  if (low.includes("timeout") || low.includes("deadline")) {
    return trWeb("节点下载超时，请检查节点网络或镜像站代理后重试");
  }
  if (low.includes("404") || low.includes("not found")) {
    return trWeb("镜像站中尚未缓存该资源，请先在镜像站完成同步");
  }
  if (low.includes("pull image") || low.includes("docker")) {
    return trWeb("基础运行环境镜像拉取失败，请检查节点容器引擎与网络连通性");
  }
  if (low.includes("steamcmd")) {
    return trWeb("游戏安装包或模组拉取失败，请检查镜像站代理设置");
  }
  if (low.includes("proxy") || low.includes("connection refused")) {
    return trWeb("节点暂时无法连接镜像站，请检查节点网络状态");
  }
  return s.length > 72 ? `${s.slice(0, 72)}...` : s;
}

function resolveCachedRepoInfo(
  apps: AppItem[],
  repo: string,
): { appName: string; kindLabel: string } | null {
  const cleanRepo = repo.trim();
  if (!cleanRepo) return null;
  for (const app of apps) {
    if (app.serverBinding?.repository === cleanRepo) {
      return { appName: app.displayName ? trWeb(app.displayName) : app.metadata.name, kindLabel: trWeb("游戏") };
    }
    if (
      app.addonBinding?.repository === cleanRepo ||
      (app.addonBinding?.additional || []).some((sub) => sub.repository === cleanRepo)
    ) {
      return { appName: app.displayName ? trWeb(app.displayName) : app.metadata.name, kindLabel: trWeb("模组") };
    }
  }
  return null;
}

function resolvePrewarmTargetSummary(job: PrewarmJobItem, apps: AppItem[]): string {
  const parts = [
    ...(job.spec.artifacts || []).map((a) => {
      const resolved = resolveCachedRepoInfo(apps, a.repository);
      const ver = `${a.package}@${a.version || "latest"}`;
      return resolved ? `${resolved.appName} · ${ver}` : ver;
    }),
    ...(job.spec.images || []),
  ];
  return parts.join(" · ") || job.metadata.name;
}

function resolvePrewarmKindLabel(job: PrewarmJobItem): string {
  const hasArt = (job.spec.artifacts?.length ?? 0) > 0;
  const hasImg = (job.spec.images?.length ?? 0) > 0;
  if (hasArt && hasImg) return trWeb("游戏与环境");
  if (hasArt) return trWeb("游戏制品");
  return trWeb("运行环境");
}

function effectivePhaseOf(row: NodePrewarmRow): "Pending" | "Running" | "Cancelling" | "Cancelled" | "Succeeded" | "Failed" {
  const tPhase = row.task?.status?.phase;
  if (row.task?.spec.state === "Cancelled") {
    if (tPhase === "Cancelled" || row.entry.phase === "Failed" || row.entry.phase === "Succeeded") {
      return "Cancelled";
    }
    return "Cancelling";
  }
  if (tPhase === "Cancelled" || tPhase === "Cancelling") return tPhase;
  if (row.entry.phase === "Failed" && /取消|cancel/i.test(row.entry.message || "")) {
    return "Cancelled";
  }
  if (row.entry.phase === "Succeeded" || tPhase === "Succeeded") return "Succeeded";
  if (row.entry.phase === "Failed" || tPhase === "Failed") return "Failed";
  if (row.entry.phase === "Running" || tPhase === "Running") return "Running";
  return "Pending";
}

function phaseBadgeMeta(phase: ReturnType<typeof effectivePhaseOf>): {
  tone: "success" | "warning" | "danger" | "accent" | "neutral";
  label: string;
} {
  switch (phase) {
    case "Succeeded":
      return { tone: "success", label: trWeb("已就绪") };
    case "Failed":
      return { tone: "danger", label: trWeb("预热失败") };
    case "Cancelled":
      return { tone: "neutral", label: trWeb("已取消") };
    case "Cancelling":
      return { tone: "warning", label: trWeb("取消中") };
    case "Running":
      return { tone: "accent", label: trWeb("预热中") };
    default:
      return { tone: "neutral", label: trWeb("等待执行") };
  }
}

function buildPrewarmSteps(
  row: NodePrewarmRow,
  nodeOnline: boolean,
  matchedArt?: RegistryArtifact,
): TaskStepItem[] {
  const phase = effectivePhaseOf(row);
  const hasArt = (row.job.spec.artifacts?.length ?? 0) > 0;
  const defs = hasArt
    ? [
        { id: "dispatch", label: trWeb("下发预热任务") },
        { id: "registry", label: trWeb("检查并同步镜像站制品") },
        { id: "node-pull", label: trWeb("节点拉取并校验缓存") },
        { id: "done", label: trWeb("写入本地缓存索引") },
      ]
    : [
        { id: "dispatch", label: trWeb("下发预热任务") },
        { id: "pull-image", label: trWeb("节点拉取运行环境镜像") },
        { id: "done", label: trWeb("完成本地镜像就绪校验") },
      ];

  const errDetail = humanizePrewarmMessage(row.task?.status?.errorDetail || row.entry.message);
  if (phase === "Succeeded") {
    return defs.map((s) => ({ ...s, status: "done" }));
  }
  if (phase === "Pending") {
    return defs.map((s, i) => ({
      ...s,
      status: i === 0 ? "running" : "pending",
      detail:
        i === 0
          ? nodeOnline
            ? trWeb("等待节点认领执行")
            : trWeb("节点当前离线，上线后自动开始执行")
          : undefined,
    }));
  }

  const regSyncing =
    hasArt &&
    Boolean(
      matchedArt &&
        (matchedArt.status?.phase === "Pending" || matchedArt.status?.phase === "Syncing"),
    );

  if (phase === "Running" || phase === "Cancelling") {
    const activeIdx = hasArt ? (regSyncing ? 1 : 2) : 1;
    const liveMsg =
      phase === "Cancelling"
        ? trWeb("正在通知节点中断预热任务...")
        : regSyncing
          ? matchedArt?.status?.message || trWeb("镜像站同步中...")
          : row.task?.status?.message || row.entry.message || trWeb("正在拉取资源...");
    return defs.map((s, i) => ({
      ...s,
      status: i < activeIdx ? "done" : i === activeIdx ? "running" : "pending",
      detail: i === activeIdx ? liveMsg : undefined,
    }));
  }

  // Failed or Cancelled
  const rawErr = `${row.task?.status?.errorDetail || ""} ${row.entry.message || ""}`.toLowerCase();
  const failIdx = hasArt
    ? /mirror|registry|404|not found|upstream|steamcmd|loopback/i.test(rawErr)
      ? 1
      : 2
    : 1;
  const termStatus = phase === "Cancelled" ? "cancelled" : "failed";
  return defs.map((s, i) => ({
    ...s,
    status: i < failIdx ? "done" : i === failIdx ? termStatus : "pending",
    detail: i === failIdx ? (phase === "Cancelled" ? trWeb("任务已取消") : errDetail) : undefined,
  }));
}

function splitImageRef(img: string): { repo: string; tag: string; registry: string } {
  const trimmed = img.trim();
  const lastColon = trimmed.lastIndexOf(":");
  const lastSlash = trimmed.lastIndexOf("/");
  const hasTag = lastColon > lastSlash;
  const withoutTag = hasTag ? trimmed.slice(0, lastColon) : trimmed;
  const tag = hasTag ? trimmed.slice(lastColon + 1) : "latest";
  const firstSlash = withoutTag.indexOf("/");
  const firstPart = firstSlash > 0 ? withoutTag.slice(0, firstSlash) : "";
  const isRegistry = firstPart.includes(".") || firstPart.includes(":") || firstPart === "localhost";
  return {
    registry: isRegistry ? firstPart : trWeb("本地 / 默认仓库"),
    repo: isRegistry ? withoutTag.slice(firstSlash + 1) : withoutTag,
    tag,
  };
}

function matchAppsByImage(apps: AppItem[], img: string): AppItem[] {
  const target = img.trim();
  if (!target) return [];
  const targetTail = target.split("/").slice(-1)[0];
  return apps.filter((a) => {
    const appImg = (a.image || "").trim();
    if (!appImg) return false;
    return appImg === target || appImg.split("/").slice(-1)[0] === targetTail;
  });
}

export function NodePrewarmSection({
  nodeName,
  nodeOnline,
  cacheSubTab,
  prewarmRows,
  cachedList,
  warmImages,
  apps,
  artifactMap,
  token,
  busyJobName,
  onCancelJob,
  onRetryJob,
  onDeleteJob,
  onPullImage,
  onOpenArtifactLog,
}: {
  nodeName: string;
  nodeOnline: boolean;
  cacheSubTab: NodeCacheSubTab;
  prewarmRows: NodePrewarmRow[];
  cachedList: string[];
  warmImages: string[];
  apps: AppItem[];
  artifactMap: Map<string, RegistryArtifact>;
  token?: string | null;
  busyJobName: string | null;
  onCancelJob: (row: NodePrewarmRow) => Promise<void>;
  onRetryJob: (row: NodePrewarmRow) => Promise<void>;
  onDeleteJob: (job: PrewarmJobItem) => Promise<void>;
  onPullImage: (img: string) => Promise<void>;
  onOpenArtifactLog: (coord: string, title: string, repo: string, pkg: string, ver: string) => void;
}) {
  const { t, tf } = useWebI18n();
  const [logJobName, setLogJobName] = useState<string | null>(null);

  const activeLogRow = useMemo(
    () => (logJobName ? prewarmRows.find((r) => r.job.metadata.name === logJobName) || null : null),
    [logJobName, prewarmRows],
  );

  const hasAny = prewarmRows.length > 0 || cachedList.length > 0 || warmImages.length > 0;

  const logModalProps = useMemo(() => {
    if (!activeLogRow) return null;
    const { job, entry, task } = activeLogRow;
    const firstArt = job.spec.artifacts?.[0];
    const primaryCoord = firstArt
      ? `${firstArt.repository}.${firstArt.package}.${firstArt.version || "latest"}`
      : "";
    const matchedArt = primaryCoord ? artifactMap.get(primaryCoord) : undefined;
    const phase = effectivePhaseOf(activeLogRow);
    const meta = phaseBadgeMeta(phase);
    const isActive = phase === "Pending" || phase === "Running" || phase === "Cancelling";
    const taskId = task?.metadata.name || `pw-${job.metadata.name}-${nodeName}`.slice(0, 120);

    const wsPath = task?.metadata.name
      ? `/apis/core.gamepanel.io/v1/tasks/${encodeURIComponent(task.metadata.name)}/log`
      : matchedArt?.status?.latestTaskID
        ? `/apis/registry.gamepanel.io/v1/tasks/${encodeURIComponent(matchedArt.status.latestTaskID)}/log`
        : primaryCoord
          ? `/apis/registry.gamepanel.io/v1/artifacts/${encodeURIComponent(primaryCoord)}/log`
          : "";

    const rawErr =
      phase === "Failed"
        ? (task?.status?.errorDetail || entry.message || "").trim() || undefined
        : undefined;
    const summaryMsg =
      phase === "Pending"
        ? nodeOnline
          ? t("等待节点认领执行")
          : t("节点当前离线，上线后自动开始执行（可点击下方「取消任务」终止排队）")
        : phase === "Failed"
          ? humanizePrewarmMessage(rawErr)
          : phase === "Cancelled"
            ? t("预热任务已取消")
            : task?.status?.message || entry.message || undefined;

    const regSyncing = Boolean(
      matchedArt &&
        (matchedArt.status?.phase === "Pending" || matchedArt.status?.phase === "Syncing"),
    );
    const progress =
      phase === "Succeeded"
        ? 100
        : task?.status?.progress && task.status.progress > 0
          ? task.status.progress
          : regSyncing
            ? matchedArt?.status?.progress ?? 0
            : 0;

    return {
      title: resolvePrewarmTargetSummary(job, apps),
      description: tf("{kind} · 节点 {node}", { kind: resolvePrewarmKindLabel(job), node: nodeName }),
      taskId: task?.metadata.name || job.metadata.name,
      wsPath,
      badgeTone: meta.tone,
      badgeLabel: meta.label,
      message: summaryMsg,
      errorDetail: rawErr,
      steps: buildPrewarmSteps(activeLogRow, nodeOnline, matchedArt),
      progress,
      isIndeterminate: isActive && progress <= 0,
      isActive,
      canCancel: phase === "Pending" || phase === "Running",
      canRetry: phase === "Failed" || phase === "Cancelled",
      fallbackTaskId: taskId,
    };
  }, [activeLogRow, apps, artifactMap, nodeName, nodeOnline, t, tf]);

  if (!hasAny) {
    return (
      <EmptyState
        image={null}
        title={t("暂无预热资源")}
        body={t("点击右上角「节点预热」可提前同步常用游戏或运行环境。")}
      />
    );
  }

  return (
    <>
      {cacheSubTab === "jobs" ? (
        prewarmRows.length === 0 ? (
          <EmptyState
            image={null}
            title={t("暂无预热任务")}
            body={t("点击右上角「节点预热」下发任务后，可在此查看执行进度、日志与取消任务。")}
          />
        ) : (
          <>
            {/* Mobile: Prewarm Jobs Key-Value Cards (Plan A) */}
            <div className="divide-y divide-[#EEF0F7] md:hidden">
              {prewarmRows.map((row) => {
                const { job, entry, task } = row;
                const firstArt = job.spec.artifacts?.[0];
                const primaryCoord = firstArt
                  ? `${firstArt.repository}.${firstArt.package}.${firstArt.version || "latest"}`
                  : "";
                const matchedArt = primaryCoord ? artifactMap.get(primaryCoord) : undefined;
                const phase = effectivePhaseOf(row);
                const badge = phaseBadgeMeta(phase);
                const targetSummary = resolvePrewarmTargetSummary(job, apps);
                const kindLabel = resolvePrewarmKindLabel(job);
                const displayTaskId = task?.metadata.name || job.metadata.name;
                const isActive = phase === "Pending" || phase === "Running" || phase === "Cancelling";
                const regSyncing = Boolean(
                  matchedArt &&
                    (matchedArt.status?.phase === "Pending" || matchedArt.status?.phase === "Syncing"),
                );
                const syncProgress =
                  task?.status?.progress && task.status.progress > 0
                    ? task.status.progress
                    : regSyncing
                      ? matchedArt?.status?.progress ?? 0
                      : 0;
                const rowBusy = busyJobName === job.metadata.name;
                const updatedAt =
                  entry.completedAt ||
                  task?.status?.finishedAt ||
                  task?.status?.startedAt ||
                  job.metadata.creationTimestamp;
                const toneCls =
                  badge.tone === "success"
                    ? { text: "text-[#067647]", dot: "bg-[#1F9D55]" }
                    : badge.tone === "accent"
                      ? { text: "text-[#2B3AE8]", dot: "bg-[#2B3AE8]" }
                      : badge.tone === "danger"
                        ? { text: "text-[#B42318]", dot: "bg-[#D92D20]" }
                        : badge.tone === "warning"
                          ? { text: "text-[#B54708]", dot: "bg-[#F59E0B]" }
                          : { text: "text-[#5B6075]", dot: "bg-[#9CA3AF]" };
                const menuItems: MenuItem[] = [];
                if (phase === "Pending" || phase === "Running") {
                  menuItems.push({
                    label: t("取消任务"),
                    icon: <XCircle className="h-3.5 w-3.5" aria-hidden />,
                    danger: true,
                    disabled: rowBusy,
                    onSelect: () => void onCancelJob(row),
                  });
                } else {
                  menuItems.push({
                    label: t("重新预热"),
                    icon: <RefreshCw className="h-3.5 w-3.5" aria-hidden />,
                    disabled: rowBusy,
                    onSelect: () => void onRetryJob(row),
                  });
                  menuItems.push({
                    label: t("删除记录"),
                    icon: <Trash2 className="h-3.5 w-3.5" aria-hidden />,
                    danger: true,
                    disabled: rowBusy,
                    onSelect: () => void onDeleteJob(job),
                  });
                }
                const progressText =
                  phase === "Running" || phase === "Cancelling"
                    ? `${
                        phase === "Cancelling"
                          ? t("正在取消...")
                          : regSyncing
                            ? matchedArt?.status?.message || t("镜像站同步中...")
                            : task?.status?.message || entry.message || t("节点拉取中...")
                      }${syncProgress > 0 ? ` · ${syncProgress}%` : ""}`
                    : phase === "Pending"
                      ? nodeOnline
                        ? t("等待节点认领")
                        : t("节点离线，等待上线执行")
                      : phase === "Failed"
                        ? humanizePrewarmMessage(task?.status?.errorDetail || entry.message)
                        : phase === "Cancelled"
                          ? t("任务已取消")
                          : entry.message || t("预热完成");
                return (
                  <div key={`${job.metadata.name}-m`} className="space-y-2 p-4">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <button
                          type="button"
                          onClick={() => setLogJobName(job.metadata.name)}
                          className={`block max-w-full truncate rounded text-left text-[14px] font-semibold text-[#14161F] hover:text-[#2B3AE8] ${focusRing}`}
                        >
                          {targetSummary}
                        </button>
                        <div className="mt-0.5 flex items-center gap-2 text-[11px] text-[#8A90A6]">
                          <span className="shrink-0">{kindLabel}</span>
                          <span aria-hidden>·</span>
                          <span className={`inline-flex shrink-0 items-center gap-1 font-medium ${toneCls.text}`}>
                            <span className={`h-1.5 w-1.5 rounded-full ${toneCls.dot}`} aria-hidden />
                            {badge.label}
                          </span>
                        </div>
                      </div>
                      <div className="flex shrink-0 items-center gap-1">
                        <IconButton
                          label={t("查看任务日志")}
                          className="h-7 w-7 bg-transparent"
                          onClick={() => setLogJobName(job.metadata.name)}
                        >
                          <LogIcon className="h-3.5 w-3.5" aria-hidden />
                        </IconButton>
                        <MoreMenu
                          label={tf("预热任务 {id} 更多操作", { id: displayTaskId })}
                          items={menuItems}
                          disabled={rowBusy || (isActive && phase === "Cancelling")}
                        />
                      </div>
                    </div>
                    {(phase === "Running" || phase === "Cancelling") && (
                      <progress
                        className="gp-progress w-full"
                        max={100}
                        {...(syncProgress > 0 ? { value: Math.min(100, syncProgress) } : {})}
                      />
                    )}
                    <dl className="divide-y divide-[#EEF0F7]/80 border-t border-[#EEF0F7] text-xs">
                      <div className="flex items-center justify-between gap-3 py-2">
                        <dt className="shrink-0 text-[#8A90A6]">{t("进度说明")}</dt>
                        <dd
                          className={`min-w-0 truncate text-right ${
                            phase === "Failed"
                              ? "text-[#B42318]"
                              : phase === "Pending" && !nodeOnline
                                ? "text-[#B54708]"
                                : "text-[#5B6075]"
                          }`}
                        >
                          {progressText}
                        </dd>
                      </div>
                      <div className="flex items-center justify-between gap-3 pt-2 pb-0.5">
                        <dt className="shrink-0 text-[#8A90A6]">{t("更新时间")}</dt>
                        <dd className="tabular-nums text-[#8A90A6]">
                          {updatedAt ? relativeTime(updatedAt) : "—"}
                        </dd>
                      </div>
                    </dl>
                  </div>
                );
              })}
            </div>

            <div className="hidden overflow-x-auto md:block">
              <table className="w-full min-w-[720px] text-left text-sm">
              <thead>
                <tr className="border-b border-[#EEF0F7] text-[13px] text-[#8A90A6]">
                  <th scope="col" className="px-6 py-3 font-medium">{t("预热目标")}</th>
                  <th scope="col" className="px-4 py-3 font-medium">{t("进度 / 说明")}</th>
                  <th scope="col" className="px-4 py-3 font-medium">{t("更新时间")}</th>
                  <th scope="col" className="px-4 py-3 font-medium">{t("状态")}</th>
                  <th scope="col" className="px-6 py-3 text-right font-medium">{t("操作")}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#EEF0F7]">
                {prewarmRows.map((row) => {
                  const { job, entry, task } = row;
                  const firstArt = job.spec.artifacts?.[0];
                  const primaryCoord = firstArt
                    ? `${firstArt.repository}.${firstArt.package}.${firstArt.version || "latest"}`
                    : "";
                  const matchedArt = primaryCoord ? artifactMap.get(primaryCoord) : undefined;
                  const phase = effectivePhaseOf(row);
                  const badge = phaseBadgeMeta(phase);
                  const targetSummary = resolvePrewarmTargetSummary(job, apps);
                  const kindLabel = resolvePrewarmKindLabel(job);
                  const displayTaskId = task?.metadata.name || job.metadata.name;
                  const isActive = phase === "Pending" || phase === "Running" || phase === "Cancelling";
                  const regSyncing = Boolean(
                    matchedArt &&
                      (matchedArt.status?.phase === "Pending" ||
                        matchedArt.status?.phase === "Syncing"),
                  );
                  const syncProgress =
                    task?.status?.progress && task.status.progress > 0
                      ? task.status.progress
                      : regSyncing
                        ? matchedArt?.status?.progress ?? 0
                        : 0;
                  const rowBusy = busyJobName === job.metadata.name;
                  const updatedAt =
                    entry.completedAt ||
                    task?.status?.finishedAt ||
                    task?.status?.startedAt ||
                    job.metadata.creationTimestamp;

                  const menuItems: MenuItem[] = [];
                  if (phase === "Pending" || phase === "Running") {
                    menuItems.push({
                      label: t("取消任务"),
                      icon: <XCircle className="h-3.5 w-3.5" aria-hidden />,
                      danger: true,
                      disabled: rowBusy,
                      onSelect: () => void onCancelJob(row),
                    });
                  } else {
                    menuItems.push({
                      label: t("重新预热"),
                      icon: <RefreshCw className="h-3.5 w-3.5" aria-hidden />,
                      disabled: rowBusy,
                      onSelect: () => void onRetryJob(row),
                    });
                    menuItems.push({
                      label: t("删除记录"),
                      icon: <Trash2 className="h-3.5 w-3.5" aria-hidden />,
                      danger: true,
                      disabled: rowBusy,
                      onSelect: () => void onDeleteJob(job),
                    });
                  }

                  return (
                    <tr
                      key={job.metadata.name}
                      className="transition-colors hover:bg-[#FAFBFD]"
                    >
                      <td className="max-w-[320px] px-6 py-3.5">
                        <button
                          type="button"
                          onClick={() => setLogJobName(job.metadata.name)}
                          title={targetSummary}
                          className={`block max-w-full truncate text-left text-sm font-medium text-[#14161F] hover:text-[#2B3AE8] ${focusRing} rounded`}
                        >
                          {targetSummary}
                        </button>
                        <div className="mt-1 flex items-center gap-2 text-xs text-[#8A90A6]">
                          <span className="shrink-0 text-[#5B6075]">{kindLabel}</span>
                          <span aria-hidden>·</span>
                          <Mono className="truncate">{displayTaskId}</Mono>
                        </div>
                      </td>
                      <td className="max-w-[260px] px-4 py-3.5 text-xs text-[#5B6075]">
                        {phase === "Running" || phase === "Cancelling" ? (
                          <div className="space-y-1.5">
                            <progress
                              className="gp-progress w-36"
                              max={100}
                              {...(syncProgress > 0 ? { value: Math.min(100, syncProgress) } : {})}
                            />
                            <div className="truncate">
                              {phase === "Cancelling"
                                ? t("正在取消...")
                                : regSyncing
                                  ? matchedArt?.status?.message || t("镜像站同步中...")
                                  : task?.status?.message || entry.message || t("节点拉取中...")}
                              {syncProgress > 0 ? ` · ${syncProgress}%` : ""}
                            </div>
                          </div>
                        ) : phase === "Pending" ? (
                          <span className={nodeOnline ? "text-[#5B6075]" : "text-[#B54708]"}>
                            {nodeOnline ? t("等待节点认领") : t("节点离线，等待上线执行")}
                          </span>
                        ) : phase === "Failed" ? (
                          <span
                            className="block truncate text-[#B42318]"
                            title={task?.status?.errorDetail || entry.message}
                          >
                            {humanizePrewarmMessage(task?.status?.errorDetail || entry.message)}
                          </span>
                        ) : phase === "Cancelled" ? (
                          <span className="text-[#8A90A6]">{t("任务已取消")}</span>
                        ) : (
                          <span className="text-[#5B6075]">{entry.message || t("预热完成")}</span>
                        )}
                      </td>
                      <td className="whitespace-nowrap px-4 py-3.5 text-xs tabular-nums text-[#8A90A6]">
                        {updatedAt ? relativeTime(updatedAt) : "-"}
                      </td>
                      <td className="whitespace-nowrap px-4 py-3.5">
                        <Badge tone={badge.tone}>{badge.label}</Badge>
                      </td>
                      <td className="whitespace-nowrap px-6 py-3.5 text-right">
                        <div className="inline-flex items-center justify-end gap-1">
                          <IconButton
                            label={t("查看任务日志")}
                            className="h-7 w-7 bg-transparent"
                            onClick={() => setLogJobName(job.metadata.name)}
                          >
                            <LogIcon className="h-3.5 w-3.5" aria-hidden />
                          </IconButton>
                          <MoreMenu
                            label={tf("预热任务 {id} 更多操作", { id: displayTaskId })}
                            items={menuItems}
                            disabled={rowBusy || (isActive && phase === "Cancelling")}
                          />
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          </>
        )
      ) : cacheSubTab === "artifacts" ? (
        cachedList.length === 0 ? (
          <EmptyState
            image={null}
            title={t("暂无已缓存游戏与模组")}
            body={t("节点拉取游戏或模组后，已缓存的内容会显示在此。")}
          />
        ) : (
          <>
            {/* Mobile: Cached Artifacts Key-Value Cards (Plan A) */}
            <div className="divide-y divide-[#EEF0F7] md:hidden">
              {cachedList.map((item) => {
                const parts = item.split(".");
                const repo = parts[0] || "";
                const pkg = parts[1] || "";
                const ver = parts.slice(2).join(".") || "latest";
                const resolved = resolveCachedRepoInfo(apps, repo);
                const art = artifactMap.get(item);
                const displayTitle = resolved ? `${resolved.appName} · ${pkg}` : pkg || item;
                return (
                  <div key={`${item}-m`} className="space-y-2 p-4">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <span className="truncate text-[14px] font-semibold text-[#14161F]" title={displayTitle}>
                            {displayTitle}
                          </span>
                          <span className="inline-flex shrink-0 items-center gap-1 text-xs font-medium text-[#067647]">
                            <span className="h-1.5 w-1.5 rounded-full bg-[#1F9D55]" aria-hidden />
                            {t("已缓存")}
                          </span>
                        </div>
                        <Mono className="mt-0.5 block truncate text-[11px] text-[#8A90A6]">{item}</Mono>
                      </div>
                      <div className="flex shrink-0 items-center gap-1">
                        {(art || pkg) && (
                          <IconButton
                            label={t("查看同步日志")}
                            className="h-7 w-7 bg-transparent"
                            onClick={() =>
                              onOpenArtifactLog(
                                item,
                                resolved ? `${resolved.appName} · ${pkg}@${ver}` : item,
                                repo,
                                pkg,
                                ver,
                              )
                            }
                          >
                            <LogIcon className="h-3.5 w-3.5" aria-hidden />
                          </IconButton>
                        )}
                        <CopyButton text={item} label={t("复制缓存标识")} />
                      </div>
                    </div>
                    <dl className="divide-y divide-[#EEF0F7]/80 border-t border-[#EEF0F7] text-xs">
                      <div className="flex items-center justify-between gap-3 py-2">
                        <dt className="shrink-0 text-[#8A90A6]">{t("资源类型")}</dt>
                        <dd className="text-[#5B6075]">{resolved?.kindLabel || t("制品")}</dd>
                      </div>
                      <div className="flex items-center justify-between gap-3 pt-2 pb-0.5">
                        <dt className="shrink-0 text-[#8A90A6]">{t("缓存版本")}</dt>
                        <dd className="min-w-0 truncate font-mono text-[#14161F]">
                          <Mono>{ver}</Mono>
                        </dd>
                      </div>
                    </dl>
                  </div>
                );
              })}
            </div>

            <div className="hidden overflow-x-auto md:block">
              <table className="w-full min-w-[640px] text-left text-sm">
              <thead>
                <tr className="border-b border-[#EEF0F7] text-[13px] text-[#8A90A6]">
                  <th scope="col" className="px-6 py-3 font-medium">{t("资源名称")}</th>
                  <th scope="col" className="px-4 py-3 font-medium">{t("类型")}</th>
                  <th scope="col" className="px-4 py-3 font-medium">{t("版本")}</th>
                  <th scope="col" className="px-4 py-3 font-medium">{t("状态")}</th>
                  <th scope="col" className="px-6 py-3 text-right font-medium">{t("操作")}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#EEF0F7]">
                {cachedList.map((item) => {
                  const parts = item.split(".");
                  const repo = parts[0] || "";
                  const pkg = parts[1] || "";
                  const ver = parts.slice(2).join(".") || "latest";
                  const resolved = resolveCachedRepoInfo(apps, repo);
                  const art = artifactMap.get(item);
                  const displayTitle = resolved ? `${resolved.appName} · ${pkg}` : pkg || item;
                  return (
                    <tr key={item} className="transition-colors hover:bg-[#FAFBFD]">
                      <td className="max-w-[340px] px-6 py-3.5">
                        <div className="truncate font-medium text-[#14161F]" title={displayTitle}>
                          {displayTitle}
                        </div>
                        <Mono className="mt-0.5 block truncate text-xs text-[#8A90A6]">{item}</Mono>
                      </td>
                      <td className="whitespace-nowrap px-4 py-3.5 text-xs text-[#5B6075]">
                        {resolved?.kindLabel || t("制品")}
                      </td>
                      <td className="whitespace-nowrap px-4 py-3.5 text-xs text-[#5B6075]">
                        <Mono>{ver}</Mono>
                      </td>
                      <td className="whitespace-nowrap px-4 py-3.5">
                        <Badge tone="success">{t("已缓存")}</Badge>
                      </td>
                      <td className="whitespace-nowrap px-6 py-3.5 text-right">
                        <div className="inline-flex items-center justify-end gap-1">
                          {(art || pkg) && (
                            <IconButton
                              label={t("查看同步日志")}
                              className="h-7 w-7 bg-transparent"
                              onClick={() =>
                                onOpenArtifactLog(
                                  item,
                                  resolved ? `${resolved.appName} · ${pkg}@${ver}` : item,
                                  repo,
                                  pkg,
                                  ver,
                                )
                              }
                            >
                              <LogIcon className="h-3.5 w-3.5" aria-hidden />
                            </IconButton>
                          )}
                          <CopyButton text={item} label={t("复制缓存标识")} />
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          </>
        )
      ) : warmImages.length === 0 ? (
        <EmptyState
          image={null}
          title={t("暂无已预热运行环境")}
          body={t("点击右上角「节点预热」同步运行环境镜像后，镜像信息将显示在此。")}
        />
      ) : (
        <>
          {/* Mobile: Warm Images Key-Value Cards (Plan A) */}
          <div className="divide-y divide-[#EEF0F7] md:hidden">
            {warmImages.map((img) => {
              const parsed = splitImageRef(img);
              const matchedApps = matchAppsByImage(apps, img);
              const imageMenu: MenuItem[] = [
                {
                  label: t("重新拉取镜像"),
                  icon: <RefreshCw className="h-3.5 w-3.5" aria-hidden />,
                  onSelect: () => void onPullImage(img),
                },
              ];
              const appJoiner = t("、");
              const appsText =
                matchedApps.length > 0
                  ? matchedApps.length > 2
                    ? tf("{names} 等 {count} 款游戏", {
                        names: matchedApps
                          .slice(0, 2)
                          .map((a) => (a.displayName ? t(a.displayName) : a.metadata.name))
                          .join(appJoiner),
                        count: matchedApps.length,
                      })
                    : matchedApps
                        .slice(0, 2)
                        .map((a) => (a.displayName ? t(a.displayName) : a.metadata.name))
                        .join(appJoiner)
                  : t("通用游戏运行环境");
              return (
                <div key={`${img}-m`} className="space-y-2 p-4">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div title={img} className="truncate font-mono text-[13px] font-semibold text-[#14161F]">
                        {img}
                      </div>
                      <div className="mt-0.5 truncate text-[11px] text-[#8A90A6]">
                        {tf("仓库：{registry}", { registry: parsed.registry })}
                      </div>
                    </div>
                    <div className="flex shrink-0 items-center gap-1">
                      <CopyButton text={img} label={t("复制运行环境地址")} />
                      <MoreMenu label={tf("运行环境 {image} 更多操作", { image: img })} items={imageMenu} />
                    </div>
                  </div>
                  <dl className="divide-y divide-[#EEF0F7]/80 border-t border-[#EEF0F7] text-xs">
                    <div className="flex items-center justify-between gap-3 py-2">
                      <dt className="shrink-0 text-[#8A90A6]">{t("版本标签")}</dt>
                      <dd className="min-w-0 truncate font-mono text-[#14161F]">{parsed.tag}</dd>
                    </div>
                    <div className="flex items-center justify-between gap-3 py-2">
                      <dt className="shrink-0 text-[#8A90A6]">{t("适用游戏")}</dt>
                      <dd className="min-w-0 truncate text-right text-[#5B6075]">{appsText}</dd>
                    </div>
                    <div className="flex items-center justify-between gap-3 pt-2 pb-0.5">
                      <dt className="shrink-0 text-[#8A90A6]">{t("状态")}</dt>
                      <dd className="inline-flex items-center gap-1.5 font-medium text-[#067647]">
                        <span className="h-1.5 w-1.5 rounded-full bg-[#1F9D55]" aria-hidden />
                        {t("已就绪")}
                      </dd>
                    </div>
                  </dl>
                </div>
              );
            })}
          </div>

          <div className="hidden overflow-x-auto md:block">
            <table className="w-full min-w-[680px] text-left text-sm">
            <thead>
              <tr className="border-b border-[#EEF0F7] text-[13px] text-[#8A90A6]">
                <th scope="col" className="px-6 py-3 font-medium">{t("运行环境镜像")}</th>
                <th scope="col" className="px-4 py-3 font-medium">{t("版本标签")}</th>
                <th scope="col" className="px-4 py-3 font-medium">{t("适用游戏")}</th>
                <th scope="col" className="px-4 py-3 font-medium">{t("状态")}</th>
                <th scope="col" className="px-6 py-3 text-right font-medium">{t("操作")}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#EEF0F7]">
              {warmImages.map((img) => {
                const parsed = splitImageRef(img);
                const matchedApps = matchAppsByImage(apps, img);
                const appJoiner = t("、");
                const imageMenu: MenuItem[] = [
                  {
                    label: t("重新拉取镜像"),
                    icon: <RefreshCw className="h-3.5 w-3.5" aria-hidden />,
                    onSelect: () => void onPullImage(img),
                  },
                ];
                return (
                  <tr key={img} className="transition-colors hover:bg-[#FAFBFD]">
                    <td className="max-w-[360px] px-6 py-3.5">
                      <div title={img} className="truncate">
                        <Mono className="text-sm font-medium text-[#14161F]">{img}</Mono>
                      </div>
                      <div className="mt-0.5 text-xs text-[#8A90A6]">
                        {tf("仓库：{registry}", { registry: parsed.registry })}
                      </div>
                    </td>
                    <td className="whitespace-nowrap px-4 py-3.5">
                      <Mono className="rounded bg-[#F2F4FB] px-2 py-0.5 text-xs text-[#3D4258]">
                        {parsed.tag}
                      </Mono>
                    </td>
                    <td className="max-w-[220px] px-4 py-3.5 text-xs text-[#5B6075]">
                      {matchedApps.length > 0 ? (
                        <span
                          className="block truncate"
                          title={matchedApps.map((a) => (a.displayName ? t(a.displayName) : a.metadata.name)).join(appJoiner)}
                        >
                          {matchedApps.length > 2
                            ? tf("{names} 等 {count} 款游戏", {
                                names: matchedApps
                                  .slice(0, 2)
                                  .map((a) => (a.displayName ? t(a.displayName) : a.metadata.name))
                                  .join(appJoiner),
                                count: matchedApps.length,
                              })
                            : matchedApps
                                .slice(0, 2)
                                .map((a) => (a.displayName ? t(a.displayName) : a.metadata.name))
                                .join(appJoiner)}
                        </span>
                      ) : (
                        <span className="text-[#8A90A6]">{t("通用游戏运行环境")}</span>
                      )}
                    </td>
                    <td className="whitespace-nowrap px-4 py-3.5">
                      <Badge tone="success">{t("已就绪")}</Badge>
                    </td>
                    <td className="whitespace-nowrap px-6 py-3.5 text-right">
                      <div className="inline-flex items-center justify-end gap-1">
                        <CopyButton text={img} label={t("复制运行环境地址")} />
                        <MoreMenu label={tf("运行环境 {image} 更多操作", { image: img })} items={imageMenu} />
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        </>
      )}

      {logModalProps && activeLogRow && (
        <TaskLogModal
          open={Boolean(activeLogRow)}
          onClose={() => setLogJobName(null)}
          wsPath={logModalProps.wsPath}
          token={token}
          title={logModalProps.title}
          description={logModalProps.description}
          taskId={logModalProps.taskId}
          badgeTone={logModalProps.badgeTone}
          badgeLabel={logModalProps.badgeLabel}
          message={logModalProps.message}
          errorDetail={logModalProps.errorDetail}
          steps={logModalProps.steps}
          progress={logModalProps.progress}
          isIndeterminate={logModalProps.isIndeterminate}
          isActive={logModalProps.isActive}
          canCancel={logModalProps.canCancel}
          cancelling={busyJobName === activeLogRow.job.metadata.name}
          onCancel={() => void onCancelJob(activeLogRow)}
          canRetry={logModalProps.canRetry}
          retrying={busyJobName === activeLogRow.job.metadata.name}
          retryLabel={t("重新预热")}
          onRetry={() => void onRetryJob(activeLogRow)}
          backLabel={t("关闭")}
        />
      )}
    </>
  );
}
