"use client";

import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { Check, Copy, Loader2, Minus, X } from "lucide-react";
import { formatBytes } from "../../../console/lib/format";
import { LogStreamState, subscribeTaskLogStream } from "../../../console/lib/ws";
import { Badge, Button, Modal, Switch } from "../ui";
import { useWebI18n, trWeb } from "@/app/lib/i18n";

const MAX_LINES = 1200;
const MAX_PAUSED_LINES = 5000;

interface TaskLogLine {
  id: number;
  text: string;
}

export type TaskStepStatus = "done" | "running" | "failed" | "cancelled" | "pending";

export interface TaskStepItem {
  id: string;
  label: string;
  status: TaskStepStatus;
  detail?: string;
}

export function formatTaskByteValue(bytes?: number): string {
  if (bytes === undefined || bytes === null || !Number.isFinite(bytes) || bytes < 0) {
    return "-";
  }
  return formatBytes(bytes);
}

function classifyLineTone(text: string): string {
  if (/\[ERROR\]|\bERROR\b|执行异常|任务执行失败/i.test(text)) {
    return "text-[#FDA4AF]";
  }
  if (/\[CANCEL(?:LED)?\]|\[WARN\]|\bWARN\b/i.test(text)) {
    return "text-[#FCD34D]";
  }
  if (/同步完成|已完成|任务执行完成/.test(text)) {
    return "text-[#6EE7B7]";
  }
  return "text-[#DCE3FA]";
}

function compactRawError(raw: string): string {
  return raw.replace(/(https?:\/\/[^\s"'?]+)\?[^\s"']+/g, "$1");
}

function renderStyledLogLine(text: string) {
  const m = text.match(/^(\[\d{2}:\d{2}:\d{2}\])\s*(.*)$/);
  const tone = classifyLineTone(text);
  if (!m) {
    return <span className={tone}>{text}</span>;
  }
  return (
    <>
      <span className="mr-2 select-none text-[#647499]">{m[1].slice(1, -1)}</span>
      <span className={tone}>{m[2]}</span>
    </>
  );
}

function StepStatusIcon({ status }: { status: TaskStepStatus }) {
  switch (status) {
    case "done":
      return (
        <span className="inline-flex h-4.5 w-4.5 shrink-0 items-center justify-center rounded-full bg-[#DCFCE7] text-[#15803D]">
          <Check className="h-3 w-3 stroke-[2.5]" aria-hidden="true" />
        </span>
      );
    case "running":
      return (
        <span className="inline-flex h-4.5 w-4.5 shrink-0 items-center justify-center rounded-full bg-[#EEF1FF] text-[#2B3AE8]">
          <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />
        </span>
      );
    case "failed":
      return (
        <span className="inline-flex h-4.5 w-4.5 shrink-0 items-center justify-center rounded-full bg-[#FEE4E2] text-[#D92D20]">
          <X className="h-3 w-3 stroke-[2.5]" aria-hidden="true" />
        </span>
      );
    case "cancelled":
      return (
        <span className="inline-flex h-4.5 w-4.5 shrink-0 items-center justify-center rounded-full bg-[#ECEFF7] text-[#5B6075]">
          <Minus className="h-3 w-3 stroke-[2.5]" aria-hidden="true" />
        </span>
      );
    default:
      return (
        <span className="inline-flex h-4.5 w-4.5 shrink-0 items-center justify-center">
          <span className="h-2 w-2 rounded-full bg-[#CBD0E6]" aria-hidden="true" />
        </span>
      );
  }
}

export function TaskLogModal({
  open,
  onClose,
  wsPath,
  token,
  title,
  description,
  taskId,
  badgeTone,
  badgeLabel,
  message,
  errorDetail,
  steps,
  progress = 0,
  isIndeterminate = false,
  isActive = false,
  byteSummary,
  speedBytesPerSec = 0,
  canCancel = false,
  cancelling = false,
  onCancel,
  canRetry = false,
  retrying = false,
  retryLabel = trWeb("重新拉取"),
  onRetry,
  backLabel = trWeb("关闭"),
}: {
  open: boolean;
  onClose: () => void;
  wsPath: string;
  token?: string | null;
  title: string;
  description?: string;
  taskId?: string;
  badgeTone: "success" | "warning" | "danger" | "accent" | "neutral";
  badgeLabel: string;
  message?: string;
  errorDetail?: string;
  steps?: TaskStepItem[];
  progress?: number;
  isIndeterminate?: boolean;
  isActive?: boolean;
  byteSummary?: string;
  speedBytesPerSec?: number;
  canCancel?: boolean;
  cancelling?: boolean;
  onCancel?: () => void;
  canRetry?: boolean;
  retrying?: boolean;
  retryLabel?: string;
  onRetry?: () => void;
  backLabel?: string;
}) {
  const { t, tf } = useWebI18n();
  const [lines, setLines] = useState<TaskLogLine[]>([]);
  const [streamState, setStreamState] = useState<LogStreamState>("connecting");
  const [autoScroll, setAutoScroll] = useState(true);
  const [copiedLogs, setCopiedLogs] = useState(false);
  const autoScrollId = useId();
  const terminalRef = useRef<HTMLDivElement | null>(null);
  const autoScrollRef = useRef(true);
  const seqRef = useRef(0);
  const hasLinesRef = useRef(false);
  const displayedCountRef = useRef(0);
  const pausedResetRef = useRef(false);
  const pausedLinesRef = useRef<TaskLogLine[]>([]);

  useEffect(() => {
    if (!open || !wsPath) {
      hasLinesRef.current = false;
      displayedCountRef.current = 0;
      pausedResetRef.current = false;
      pausedLinesRef.current = [];
      setLines([]);
      return;
    }
    autoScrollRef.current = true;
    setAutoScroll(true);
    hasLinesRef.current = false;
    displayedCountRef.current = 0;
    pausedResetRef.current = false;
    pausedLinesRef.current = [];
    setLines([]);
    setStreamState("connecting");

    const stop = subscribeTaskLogStream({
      path: wsPath,
      token,
      follow: true,
      tailLines: 400,
      onReset: () => {
        if (!autoScrollRef.current && hasLinesRef.current) {
          pausedResetRef.current = true;
          pausedLinesRef.current = [];
          return;
        }
        hasLinesRef.current = false;
        displayedCountRef.current = 0;
        pausedResetRef.current = false;
        pausedLinesRef.current = [];
        setLines([]);
      },
      onLines: (incoming) => {
        if (incoming.length === 0) return;
        hasLinesRef.current = true;
        const nextItems: TaskLogLine[] = incoming.map((text) => ({ id: ++seqRef.current, text }));

        if (!autoScrollRef.current) {
          if (
            pausedResetRef.current ||
            pausedLinesRef.current.length > 0 ||
            displayedCountRef.current >= MAX_PAUSED_LINES
          ) {
            const mergedPaused = pausedLinesRef.current.concat(nextItems);
            pausedLinesRef.current =
              mergedPaused.length > MAX_LINES ? mergedPaused.slice(mergedPaused.length - MAX_LINES) : mergedPaused;
            return;
          }
          displayedCountRef.current += nextItems.length;
          setLines((prev) => prev.concat(nextItems));
          return;
        }

        displayedCountRef.current = Math.min(MAX_LINES, displayedCountRef.current + nextItems.length);
        setLines((prev) => {
          const merged = prev.concat(nextItems);
          return merged.length > MAX_LINES ? merged.slice(merged.length - MAX_LINES) : merged;
        });
      },
      onStateChange: (nextState) => setStreamState(nextState),
    });

    return () => {
      stop();
    };
  }, [open, wsPath, token]);

  useLayoutEffect(() => {
    if (!autoScroll || !terminalRef.current) return;
    terminalRef.current.scrollTop = terminalRef.current.scrollHeight;
  }, [lines, autoScroll]);

  function handleAutoScrollChange(next: boolean) {
    autoScrollRef.current = next;
    setAutoScroll(next);
    if (!next) return;

    const wasReset = pausedResetRef.current;
    const pending = pausedLinesRef.current;
    pausedResetRef.current = false;
    pausedLinesRef.current = [];

    setLines((prev) => {
      const base = wasReset ? [] : prev;
      const merged = pending.length > 0 ? base.concat(pending) : base;
      return merged.length > MAX_LINES ? merged.slice(merged.length - MAX_LINES) : merged;
    });
    const baseCount = wasReset ? 0 : displayedCountRef.current;
    displayedCountRef.current = Math.min(MAX_LINES, baseCount + pending.length);
  }

  async function copyLogs() {
    const parts = lines.map((l) => l.text);
    if (showTerminalErrorTail && displayErrorDetail) {
      parts.push(`[ERROR] ${cleanDetail || displayErrorDetail}`);
    }
    const payload = parts.join("\n").trim();
    if (!payload) return;
    try {
      await navigator.clipboard.writeText(payload);
      setCopiedLogs(true);
      window.setTimeout(() => setCopiedLogs(false), 1600);
    } catch {
      // Ignore clipboard denial in insecure contexts.
    }
  }

  const clampedProgress = Math.min(100, Math.max(0, Math.round(progress)));
  const cleanMessage = message && message.trim() && message.trim() !== badgeLabel.trim() ? message.trim() : "";
  const cleanDetail = (errorDetail || "").trim();
  const displayErrorDetail = cleanDetail ? compactRawError(cleanDetail) : "";
  const isErrorState = !isActive && badgeTone === "danger";
  const hasErrorInLog = lines.some((l) => /\[ERROR\]|\bERROR\b|失败:|执行异常/i.test(l.text));
  const showTerminalErrorTail = isErrorState && Boolean(displayErrorDetail) && !hasErrorInLog;

  const fullDescription =
    description && taskId
      ? tf("{description} · 任务 {taskId}", { description, taskId })
      : description || (taskId ? tf("任务 {taskId}", { taskId }) : undefined);

  const normalizedSteps: TaskStepItem[] =
    steps && steps.length > 0
      ? steps
      : [
          {
            id: "run",
            label: badgeLabel,
            status: isActive
              ? "running"
              : badgeTone === "danger"
                ? "failed"
                : badgeTone === "success"
                  ? "done"
                  : "cancelled",
            detail: cleanMessage || undefined,
          },
        ];

  const focusStepIndex = (() => {
    const failedIdx = normalizedSteps.findIndex((s) => s.status === "failed");
    if (failedIdx >= 0) return failedIdx;
    const cancelIdx = normalizedSteps.findIndex((s) => s.status === "cancelled");
    if (cancelIdx >= 0) return cancelIdx;
    const runIdx = normalizedSteps.findIndex((s) => s.status === "running");
    if (runIdx >= 0) return runIdx;
    return normalizedSteps.length - 1;
  })();

  const priorSteps = normalizedSteps.slice(0, focusStepIndex);
  const focusStep = normalizedSteps[focusStepIndex];
  const remainingSteps = isActive ? normalizedSteps.slice(focusStepIndex + 1) : [];

  const footerMeta = (() => {
    if (isActive) return null;
    if (focusStep.status === "failed") {
      return tf("已在第 {v0} / {length} 步中止", { v0: focusStepIndex + 1, length: normalizedSteps.length });
    }
    if (focusStep.status === "cancelled") {
      return tf("已在第 {v0} / {length} 步取消", { v0: focusStepIndex + 1, length: normalizedSteps.length });
    }
    if (byteSummary) {
      return tf("全部 {length} 步已完成 · {byteSummary}", { length: normalizedSteps.length, byteSummary });
    }
    return tf("全部 {length} 步已完成", { length: normalizedSteps.length });
  })();

  const focusHeaderTone =
    focusStep.status === "failed"
      ? "border-[#FECDCA] bg-[#FFF6F5]"
      : focusStep.status === "running"
        ? "border-[#D7DEFD] bg-[#F5F7FF]"
        : "border-[#E6E9F4] bg-[#FAFBFD]";

  const focusOuterBorder =
    focusStep.status === "failed"
      ? "border-[#FECDCA]"
      : focusStep.status === "running"
        ? "border-[#D7DEFD]"
        : "border-[#E3E6F2]";

  const rawFocusSummaryText =
    focusStep.detail ||
    (focusStep.status === "failed" || focusStep.status === "cancelled" || focusStep.status === "running"
      ? cleanMessage
      : "");
  const focusSummaryText =
    isActive && !isIndeterminate
      ? rawFocusSummaryText.replace(/\s*\d+(?:\.\d+)?%\s*$/, "").trim()
      : rawFocusSummaryText;

  const canCopyAny = lines.length > 0 || showTerminalErrorTail;

  return (
    <Modal
      open={open}
      onClose={onClose}
      width="max-w-3xl"
      title={
        <span className="inline-flex flex-wrap items-center gap-2.5">
          <span>{title}</span>
          <span role="status" aria-live="polite">
            <Badge tone={badgeTone}>{badgeLabel}</Badge>
          </span>
        </span>
      }
      description={fullDescription}
      footer={
        <div className="flex w-full flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            {isActive ? (
              <div className="flex items-center gap-2">
                <Switch id={autoScrollId} label={t("自动滚动")} checked={autoScroll} onChange={handleAutoScrollChange} />
                <label htmlFor={autoScrollId} className="cursor-pointer select-none text-xs font-medium text-[#5B6075]">
                  {t("自动滚动")}
                </label>
              </div>
            ) : (
              footerMeta && <span className="text-xs text-[#8A90A6]">{footerMeta}</span>
            )}
            {streamState === "error" && (
              <span className="text-xs text-[#B42318]">{t("连接中断，正在重连...")}</span>
            )}
          </div>
          <div className="flex items-center gap-2">
            {canCancel && onCancel && (
              <Button type="button" variant="danger" loading={cancelling} onClick={onCancel}>
                {t("取消任务")}
              </Button>
            )}
            {canRetry && onRetry && (
              <Button
                type="button"
                variant="secondary"
                loading={retrying}
                className="border-[#C7D0FE] bg-[#EEF1FF] text-[#2B3AE8] hover:border-[#B2BFFD] hover:bg-[#E4E9FF]"
                onClick={onRetry}
              >
                {retryLabel}
              </Button>
            )}
            <Button variant="secondary" onClick={onClose}>
              {backLabel}
            </Button>
          </div>
        </div>
      }
    >
      <div className="flex flex-col gap-2">
        {priorSteps.map((step) => (
          <div
            key={step.id}
            className="flex items-center justify-between gap-3 rounded-xl border border-[#ECEFF7] bg-[#FAFBFD] px-3.5 py-2 text-[13px]"
          >
            <div className="flex min-w-0 items-center gap-2.5">
              <StepStatusIcon status={step.status} />
              <span className="truncate font-medium text-[#2D3247]">{step.label}</span>
            </div>
            <span className="shrink-0 text-xs text-[#8A90A6]">{t("已完成")}</span>
          </div>
        ))}

        <div className={`overflow-hidden rounded-xl border ${focusOuterBorder}`}>
          <div className={`border-b px-3.5 py-2.5 ${focusHeaderTone}`}>
            <div className="flex items-center justify-between gap-2.5">
              <div className="flex min-w-0 flex-1 items-center gap-2 text-[13px]">
                <StepStatusIcon status={focusStep.status} />
                <span
                  className={
                    focusStep.status === "failed"
                      ? "truncate font-semibold text-[#912018]"
                      : "truncate font-semibold text-[#14161F]"
                  }
                >
                  {focusStep.label}
                </span>
                {focusSummaryText && focusSummaryText !== focusStep.label && (
                  <>
                    <span className="hidden text-[#CBD0E6] sm:inline" aria-hidden="true">
                      ·
                    </span>
                    <span
                      className={
                        focusStep.status === "failed"
                          ? "hidden truncate text-[12.5px] font-medium text-[#B42318] sm:inline"
                          : "hidden truncate text-[12.5px] text-[#5B6075] sm:inline"
                      }
                      title={focusSummaryText}
                    >
                      {focusSummaryText}
                    </span>
                  </>
                )}
              </div>
              <div className="flex shrink-0 items-center gap-2.5">
                {isActive && (byteSummary || speedBytesPerSec > 0 || !isIndeterminate) && (
                  <div className="hidden items-center gap-2 text-xs tabular-nums sm:flex">
                    {byteSummary && <span className="font-medium text-[#5B6075]">{byteSummary}</span>}
                    {speedBytesPerSec > 0 && (
                      <span className="text-[#8A90A6]">{formatTaskByteValue(speedBytesPerSec)}/s</span>
                    )}
                    {!isIndeterminate && (
                      <span className="min-w-[3ch] text-right font-semibold text-[#14161F]">
                        {clampedProgress}%
                      </span>
                    )}
                  </div>
                )}
                {canCopyAny && (
                  <button
                    type="button"
                    onClick={() => void copyLogs()}
                    className={
                      focusStep.status === "failed"
                        ? "inline-flex shrink-0 items-center gap-1 rounded-md px-2 py-1 text-xs font-medium text-[#B42318] transition-colors hover:bg-[#FEE4E2]"
                        : "inline-flex shrink-0 items-center gap-1 rounded-md px-2 py-1 text-xs font-medium text-[#5B6075] transition-colors hover:bg-white/80 hover:text-[#14161F]"
                    }
                  >
                    {copiedLogs ? (
                      <Check className="h-3.5 w-3.5 text-[#15803D]" aria-hidden="true" />
                    ) : (
                      <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                    )}
                    {copiedLogs ? t("已复制") : t("复制日志")}
                  </button>
                )}
              </div>
            </div>
            {focusSummaryText && focusSummaryText !== focusStep.label && (
              <p
                className={
                  focusStep.status === "failed"
                    ? "mt-1 truncate pl-6 text-xs font-medium text-[#B42318] sm:hidden"
                    : "mt-1 truncate pl-6 text-xs text-[#5B6075] sm:hidden"
                }
                title={focusSummaryText}
              >
                {focusSummaryText}
              </p>
            )}
            {isActive && (byteSummary || speedBytesPerSec > 0 || !isIndeterminate) && (
              <div className="mt-1.5 flex items-center justify-between gap-2 text-xs tabular-nums sm:hidden">
                <div className="flex min-w-0 items-center gap-2 truncate">
                  {byteSummary && <span className="font-medium text-[#5B6075]">{byteSummary}</span>}
                  {speedBytesPerSec > 0 && (
                    <span className="text-[#8A90A6]">{formatTaskByteValue(speedBytesPerSec)}/s</span>
                  )}
                </div>
                {!isIndeterminate && (
                  <span className="shrink-0 font-semibold text-[#14161F]">{clampedProgress}%</span>
                )}
              </div>
            )}
            {isActive && (
              <div className="mt-2">
                {isIndeterminate ? (
                  <progress max={100} className="gp-progress gp-progress-accent w-full" aria-label={t("任务执行进度")} />
                ) : (
                  <progress
                    max={100}
                    value={clampedProgress}
                    className="gp-progress gp-progress-accent w-full"
                    aria-label={t("任务执行进度")}
                  />
                )}
              </div>
            )}
          </div>

          <div
            ref={terminalRef}
            tabIndex={0}
            role="region"
            aria-label={t("步骤日志内容")}
            className="h-[260px] overflow-y-auto [overflow-anchor:none] bg-[#0E1220] px-4 py-3 font-mono text-xs leading-relaxed text-[#DCE3FA] [color-scheme:dark] [scrollbar-width:thin] [scrollbar-color:#2D3554_transparent] focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-[#2B3AE8]"
          >
            {lines.length === 0 && !showTerminalErrorTail ? (
              <div className="flex h-full items-center justify-center text-[#7D859F]">
                {streamState === "connecting"
                  ? t("正在加载日志...")
                  : isActive
                    ? t("等待日志输出...")
                    : t("暂无日志输出")}
              </div>
            ) : (
              <div className="space-y-1 whitespace-pre-wrap [overflow-wrap:anywhere]">
                {lines.map((line) => (
                  <div key={line.id} className="-mx-1 rounded px-1 hover:bg-white/[0.04]">
                    {renderStyledLogLine(line.text)}
                  </div>
                ))}
                {showTerminalErrorTail && (
                  <div className="-mx-1 rounded bg-[#F43F5E]/[0.1] px-2 py-1.5 text-[#FDA4AF]">
                    <span className="mr-1.5 select-none font-semibold text-[#FB7185]">[ERROR]</span>
                    <span>{displayErrorDetail}</span>
                  </div>
                )}
              </div>
            )}
          </div>
        </div>

        {remainingSteps.map((step) => (
          <div
            key={step.id}
            className="flex items-center justify-between gap-3 rounded-xl border border-[#F1F3FA] bg-white px-3.5 py-2 text-[13px] text-[#8A90A6]"
          >
            <div className="flex min-w-0 items-center gap-2.5">
              <StepStatusIcon status={step.status} />
              <span className="truncate">{step.label}</span>
            </div>
            <span className="shrink-0 text-xs">{t("等待中")}</span>
          </div>
        ))}
      </div>
    </Modal>
  );
}
