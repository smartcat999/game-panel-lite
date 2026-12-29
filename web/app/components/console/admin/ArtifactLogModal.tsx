"use client";

import { useMemo } from "react";
import type { RegistryArtifact } from "../../../console/lib/types";
import { TaskLogModal, type TaskStepItem, formatTaskByteValue } from "../shared/TaskLogModal";
import { formatAddonVersion, humanizeSyncError } from "./RegistryVersionModal";
import { trWeb, useWebI18n } from "../../../lib/i18n";

const ARTIFACT_STAGE_DEFS = [
  { key: "Queued", label: "领取同步任务" },
  { key: "Resolving", label: "解析上游发布地址" },
  { key: "Downloading", label: "下载上游文件" },
  { key: "Archiving", label: "校验与归档打包" },
  { key: "Uploading", label: "上传至镜像存储" },
] as const;

export function formatArtifactStageLabel(artifact: RegistryArtifact | null): string {
  const stage = artifact?.status?.stage;
  switch (stage) {
    case "Queued":
      return trWeb("排队等待中");
    case "Resolving":
      return trWeb("解析上游资源");
    case "Downloading":
      return trWeb("正在下载");
    case "Archiving":
      return trWeb("校验打包中");
    case "Uploading":
      return trWeb("上传至镜像存储");
    case "Completed":
      return trWeb("已完成");
    case "Cancelled":
      return trWeb("已取消");
    case "Failed":
      return trWeb("同步失败");
    default:
      break;
  }
  const phase = artifact?.status?.phase;
  if (phase === "Ready") return trWeb("已完成");
  if (phase === "Failed") return trWeb("同步失败");
  if (phase === "Cancelled") return trWeb("已取消");
  if (phase === "Pending") return trWeb("排队等待中");
  if (phase === "Syncing") return trWeb("同步中");
  return trWeb("等待状态");
}

function stageTone(
  artifact: RegistryArtifact | null,
): "success" | "warning" | "danger" | "accent" | "neutral" {
  const phase = artifact?.status?.phase;
  if (phase === "Ready" || artifact?.status?.stage === "Completed") return "success";
  if (phase === "Failed" || artifact?.status?.stage === "Failed") return "danger";
  if (phase === "Cancelled" || artifact?.status?.stage === "Cancelled") return "neutral";
  if (phase === "Syncing" || phase === "Pending") return "accent";
  return "neutral";
}

function inferTerminalStepIndex(artifact: RegistryArtifact | null): number {
  const raw = `${artifact?.status?.errorDetail || ""} ${artifact?.status?.message || ""}`.toLowerCase();
  const progress = artifact?.status?.progress ?? 0;
  if (/upload part|put s3 blob|s3|object storage|对象存储|no space left|disk full/i.test(raw) || progress >= 80) {
    return 4;
  }
  if (
    /download|http get|loopback|steamcmd|workshop|eof|timeout|connection|status 4\d\d|status 5\d\d|dns/i.test(
      raw,
    )
  ) {
    return 2;
  }
  if (/\b(archive|extract|sha256|checksum|compress)\b|打包|归档|解压|校验失败/i.test(raw) || progress >= 65) {
    return 3;
  }
  if (progress >= 5) {
    return 2;
  }
  if (/resolve|repository|upstream|解析/i.test(raw) || progress >= 2) {
    return 1;
  }
  return 2;
}

function buildArtifactSteps(
  artifact: RegistryArtifact | null,
  statusMessage: string | undefined,
  t: (text: string) => string,
): TaskStepItem[] {
  const phase = artifact?.status?.phase;
  const stage = artifact?.status?.stage;

  if (phase === "Ready" || stage === "Completed") {
    return ARTIFACT_STAGE_DEFS.map((s) => ({ id: s.key, label: t(s.label), status: "done" }));
  }
  if (phase === "Failed" || stage === "Failed") {
    const idx = inferTerminalStepIndex(artifact);
    return ARTIFACT_STAGE_DEFS.map((s, i) => ({
      id: s.key,
      label: t(s.label),
      status: i < idx ? "done" : i === idx ? "failed" : "pending",
      detail: i === idx ? statusMessage : undefined,
    }));
  }
  if (phase === "Cancelled" || stage === "Cancelled") {
    const idx = Math.min(ARTIFACT_STAGE_DEFS.length - 1, Math.max(0, inferTerminalStepIndex(artifact)));
    return ARTIFACT_STAGE_DEFS.map((s, i) => ({
      id: s.key,
      label: t(s.label),
      status: i < idx ? "done" : i === idx ? "cancelled" : "pending",
      detail: i === idx ? statusMessage || t("任务已取消") : undefined,
    }));
  }

  const activeIdx = Math.max(
    0,
    ARTIFACT_STAGE_DEFS.findIndex((s) => s.key === stage),
  );
  return ARTIFACT_STAGE_DEFS.map((s, i) => ({
    id: s.key,
    label: t(s.label),
    status: i < activeIdx ? "done" : i === activeIdx ? "running" : "pending",
    detail: i === activeIdx ? statusMessage : undefined,
  }));
}

export function ArtifactLogModal({
  open,
  onClose,
  artifact,
  title,
  token,
  cancelling = false,
  onCancel,
  retrying = false,
  onRetry,
  backLabel,
}: {
  open: boolean;
  onClose: () => void;
  artifact: RegistryArtifact | null;
  title?: string;
  token?: string | null;
  cancelling?: boolean;
  onCancel?: (artifact: RegistryArtifact) => void;
  retrying?: boolean;
  onRetry?: (artifact: RegistryArtifact) => void;
  backLabel?: string;
}) {
  const { t, tf } = useWebI18n();
  const artifactName = artifact?.metadata.name ?? "";
  const activeTaskID = (artifact?.status?.activeTaskID || "").trim();
  const latestTaskID = (artifact?.status?.latestTaskID || activeTaskID).trim();
  const phase = artifact?.status?.phase;
  const isActive = phase === "Pending" || phase === "Syncing";
  const isFailed = phase === "Failed";
  const isCancelled = phase === "Cancelled";
  const progress = artifact?.status?.progress ?? 0;
  const processedBytes = artifact?.status?.processedBytes ?? 0;
  const totalBytes = artifact?.status?.totalBytes ?? 0;
  const speedBytesPerSec = artifact?.status?.speedBytesPerSec ?? 0;
  const isIndeterminate =
    isActive &&
    (artifact?.status?.stage === "Queued" ||
      artifact?.status?.stage === "Resolving" ||
      artifact?.status?.stage === "Archiving" ||
      (progress <= 0 && totalBytes <= 0));

  const versionLabel = artifact ? formatAddonVersion(artifact.spec.version) : "";
  const description = artifact
    ? artifact.status?.build
      ? tf("版本 {version} · Build {build}", { version: versionLabel, build: artifact.status.build })
      : tf("版本 {version}", { version: versionLabel })
    : undefined;

  const byteSummary = useMemo(() => {
    if (isActive) {
      if (totalBytes > 0) {
        return `${formatTaskByteValue(processedBytes)} / ${formatTaskByteValue(totalBytes)}`;
      }
      if (processedBytes > 0) {
        return tf("已处理 {size}", { size: formatTaskByteValue(processedBytes) });
      }
      return "";
    }
    const finalSize =
      artifact?.status?.descriptor?.sizeBytes ??
      artifact?.spec.descriptor?.sizeBytes ??
      (totalBytes > 0 ? totalBytes : processedBytes);
    if (finalSize && finalSize > 0) {
      return formatTaskByteValue(finalSize);
    }
    return "";
  }, [
    isActive,
    processedBytes,
    totalBytes,
    artifact?.status?.descriptor?.sizeBytes,
    artifact?.spec.descriptor?.sizeBytes,
    tf,
  ]);

  const rawErrorDetail = isFailed
    ? (artifact?.status?.errorDetail || artifact?.status?.message || "").trim() || undefined
    : undefined;

  const statusMessage = useMemo(() => {
    if (isFailed) {
      const explicitSummary = (artifact?.status?.message || "").trim();
      const raw = (artifact?.status?.errorDetail || "").trim();
      if (explicitSummary && raw && explicitSummary !== raw) {
        return explicitSummary;
      }
      return humanizeSyncError(raw || explicitSummary);
    }
    if (!isActive && phase === "Ready") {
      return artifact?.status?.message?.trim() || undefined;
    }
    return artifact?.status?.message;
  }, [isFailed, isActive, phase, artifact?.status?.message, artifact?.status?.errorDetail]);

  const steps = useMemo(
    () => buildArtifactSteps(artifact, statusMessage, t),
    [artifact, statusMessage, t],
  );

  const wsPath = latestTaskID
    ? `/apis/registry.gamepanel.io/v1/tasks/${encodeURIComponent(latestTaskID)}/log`
    : artifactName
      ? `/apis/registry.gamepanel.io/v1/artifacts/${encodeURIComponent(artifactName)}/log`
      : "";

  const canCancel = Boolean(artifact && isActive && activeTaskID && onCancel);
  const canRetry = Boolean(artifact && (isFailed || isCancelled) && onRetry);

  return (
    <TaskLogModal
      open={open}
      onClose={onClose}
      wsPath={wsPath}
      token={token}
      title={title || t("镜像同步")}
      description={description}
      taskId={latestTaskID || undefined}
      badgeTone={stageTone(artifact)}
      badgeLabel={formatArtifactStageLabel(artifact)}
      message={statusMessage}
      errorDetail={rawErrorDetail}
      steps={steps}
      progress={progress}
      isIndeterminate={isIndeterminate}
      isActive={isActive}
      byteSummary={byteSummary}
      speedBytesPerSec={speedBytesPerSec}
      canCancel={canCancel}
      cancelling={cancelling}
      onCancel={artifact && onCancel ? () => onCancel(artifact) : undefined}
      canRetry={canRetry}
      retrying={retrying}
      retryLabel={t("重新拉取")}
      onRetry={artifact && onRetry ? () => onRetry(artifact) : undefined}
      backLabel={backLabel ?? t("关闭")}
    />
  );
}
