"use client";

import { FormEvent, useMemo, useState } from "react";
import { FileText as LogIcon, Pencil, Play, Plus, Trash2 } from "lucide-react";
import { useConsole } from "../../../console/ConsoleProvider";
import {
  Badge,
  Button,
  Card,
  CardHeader,
  ConfirmDialog,
  EmptyState,
  Field,
  Input,
  ListSurface,
  Modal,
  Mono,
  MoreMenu,
  Segmented,
  Select,
  Switch,
  Textarea,
  type MenuItem,
} from "../ui";
import { TaskLogModal, type TaskStepItem } from "../shared/TaskLogModal";
import { relativeTime } from "../../../console/lib/format";
import { resolveRichApp } from "../../../console/lib/presets";
import type { InstanceItem, InstanceSchedule, InstanceScheduleStatus } from "../../../console/lib/types";
import { useServerActions } from "./api";
import { useWebI18n, trWeb, trfWeb } from "@/app/lib/i18n";

const INTERVAL_OPTIONS: Array<{ value: number; label: string }> = [
  { value: 15, label: "每 15 分钟" },
  { value: 30, label: "每 30 分钟" },
  { value: 60, label: "每 1 小时" },
  { value: 180, label: "每 3 小时" },
  { value: 360, label: "每 6 小时" },
  { value: 720, label: "每 12 小时" },
  { value: 1440, label: "每 24 小时" },
];

function formatScheduleTrigger(s: InstanceSchedule): string {
  if (s.dailyAt?.trim()) {
    return trfWeb("每日 {trim}", { trim: s.dailyAt.trim() });
  }
  const mins = s.intervalMinutes || 60;
  const match = INTERVAL_OPTIONS.find((o) => o.value === mins);
  if (match) return trWeb(match.label);
  if (mins >= 60 && mins % 60 === 0) return trfWeb("每 {v0} 小时", { v0: mins / 60 });
  return trfWeb("每 {mins} 分钟", { mins });
}

function formatActionLabel(s: InstanceSchedule): string {
  switch (s.action) {
    case "restart":
      return trWeb("例行重启实例");
    case "backup":
      return s.retainCount && s.retainCount > 0 ? trfWeb("创建存档备份 · 保留最近 {retainCount} 份", { retainCount: s.retainCount }) : trWeb("创建存档备份");
    default:
      return trWeb("游戏控制台指令");
  }
}

function formatScheduleStageLabel(stage?: string): string {
  switch (stage) {
    case "Queued":
      return trWeb("排队等待执行");
    case "ExecutingCommand":
      return trWeb("正在发送控制台指令");
    case "ArchivingBackup":
      return trWeb("正在归档并上传备份");
    case "RestartingInstance":
      return trWeb("正在重启服务器");
    case "Completed":
      return "";
    case "Cancelled":
      return trWeb("任务已取消");
    case "Failed":
      return trWeb("执行失败");
    default:
      if (!stage || /^[\x00-\x7F]+$/.test(stage)) return "";
      return stage;
  }
}

function formatExpectedNextRun(
  sched: InstanceSchedule,
  st: InstanceScheduleStatus | undefined,
  inst: InstanceItem,
): string | null {
  if (!sched.enabled) return null;
  const now = new Date();
  if (sched.dailyAt?.trim()) {
    const m = /^(\d{1,2}):(\d{2})$/.exec(sched.dailyAt.trim());
    if (!m) return null;
    const h = Number(m[1]);
    const min = Number(m[2]);
    const target = new Date(now.getFullYear(), now.getMonth(), now.getDate(), h, min, 0, 0);
    const actualRun = st?.finishedAt || st?.startedAt || st?.claimedAt || st?.lastRunAt;
    const ranToday = actualRun ? new Date(actualRun).getTime() >= target.getTime() : false;
    if (now.getTime() >= target.getTime() || ranToday) {
      target.setDate(target.getDate() + 1);
      return trfWeb("预计明日 {padStart}:{padStart2}", { padStart: String(h).padStart(2, "0"), padStart2: String(min).padStart(2, "0") });
    }
    return trfWeb("预计今日 {padStart}:{padStart2}", { padStart: String(h).padStart(2, "0"), padStart2: String(min).padStart(2, "0") });
  }
  const mins = sched.intervalMinutes || 0;
  if (mins <= 0) return null;
  const actualRun = st?.finishedAt || st?.startedAt || st?.claimedAt || st?.lastRunAt;
  const candidates = actualRun
    ? [actualRun]
    : [sched.createdAt, inst.status?.startedAt, inst.metadata.creationTimestamp].filter(Boolean) as string[];
  let baseMs = 0;
  for (const iso of candidates) {
    const ms = Date.parse(iso);
    if (!Number.isNaN(ms) && ms > baseMs) baseMs = ms;
  }
  if (!baseMs) return null;
  const intervalMs = mins * 60_000;
  let nextMs = baseMs + intervalMs;
  if (nextMs <= now.getTime()) {
    const steps = Math.floor((now.getTime() - baseMs) / intervalMs) + 1;
    nextMs = baseMs + steps * intervalMs;
  }
  const nextDate = new Date(nextMs);
  const hh = String(nextDate.getHours()).padStart(2, "0");
  const mm = String(nextDate.getMinutes()).padStart(2, "0");
  const isTomorrow = nextDate.getDate() !== now.getDate();
  return isTomorrow ? trfWeb("预计明日 {hh}:{mm}", { hh, mm }) : trfWeb("预计 {hh}:{mm}", { hh, mm });
}

export function ScheduleTab({ inst, running }: { inst: InstanceItem; running?: boolean }) {
  const { t, tf } = useWebI18n();
  const name = inst.metadata.name;
  const { apiFetch, apps, toast, reloadInstances, token, tenant } = useConsole();
  const { updateSpec } = useServerActions();

  const presetId =
    inst.metadata.labels?.["gamepanel.io/preset"] ||
    inst.metadata.labels?.["gamepanel.io/app"] ||
    "custom-container";
  const richApp = useMemo(() => resolveRichApp(presetId, apps), [presetId, apps]);
  const saveCmd = richApp?.storagePolicy?.preBackupCommand || "save-all";
  const consoleActions = useMemo(() => richApp?.consoleActions || [], [richApp]);

  const schedules = useMemo(() => inst.spec.schedules || [], [inst.spec.schedules]);
  const statuses = useMemo(() => inst.status?.scheduleStatuses || [], [inst.status?.scheduleStatuses]);

  const [busyId, setBusyId] = useState<string | null>(null);
  const [modalOpen, setModalOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<InstanceSchedule | null>(null);
  const [logScheduleId, setLogScheduleId] = useState<string | null>(null);

  // Form state
  const [formName, setFormName] = useState("");
  const [formAction, setFormAction] = useState<InstanceSchedule["action"]>("command");
  const [triggerMode, setTriggerMode] = useState<"interval" | "daily">("interval");
  const [formInterval, setFormInterval] = useState("30");
  const [formDailyAt, setFormDailyAt] = useState("04:00");
  const [formCommand, setFormCommand] = useState("");
  const [formRetainCount, setFormRetainCount] = useState("5");
  const [formEnabled, setFormEnabled] = useState(true);

  const presetTemplates = useMemo(() => {
    const broadcastAct = consoleActions.find(
      (a) =>
        a.id.includes("say") ||
        a.id.includes("broadcast") ||
        a.id.includes("announce") ||
        a.title.includes("广播") ||
        a.title.includes("公告"),
    );
    const defaultBroadcast = broadcastAct
      ? broadcastAct.command.replace(/\{\{[^}]+\}\}/g, t("服务器例行维护与存档保存中"))
      : t("say 服务器例行维护与存档保存中");

    return [
      {
        key: "auto-save",
        label: t("自动保存世界 (每30分)"),
        name: t("定时保存世界存档"),
        action: "command" as const,
        triggerMode: "interval" as const,
        interval: "30",
        dailyAt: "04:00",
        command: saveCmd,
      },
      {
        key: "hourly-broadcast",
        label: t("整点全服公告 (每1小时)"),
        name: t("整点全服公告提醒"),
        action: "command" as const,
        triggerMode: "interval" as const,
        interval: "60",
        dailyAt: "04:00",
        command: defaultBroadcast,
      },
      {
        key: "daily-restart",
        label: t("凌晨例行重启 (04:00)"),
        name: t("每日凌晨例行维护重启"),
        action: "restart" as const,
        triggerMode: "daily" as const,
        interval: "1440",
        dailyAt: "04:00",
        command: `${defaultBroadcast}\n${saveCmd}`,
      },
      {
        key: "auto-backup",
        label: t("定时云端备份 (每6小时)"),
        name: t("每 6 小时自动创建备份"),
        action: "backup" as const,
        triggerMode: "interval" as const,
        interval: "360",
        dailyAt: "04:00",
        command: saveCmd,
      },
    ];
  }, [consoleActions, saveCmd, t]);

  function openCreateModal() {
    setEditingId(null);
    setFormName(t("定时保存世界存档"));
    setFormAction("command");
    setTriggerMode("interval");
    setFormInterval("30");
    setFormDailyAt("04:00");
    setFormCommand(saveCmd);
    setFormRetainCount("5");
    setFormEnabled(true);
    setModalOpen(true);
  }

  function openEditModal(sched: InstanceSchedule) {
    setEditingId(sched.id);
    setFormName(sched.name);
    setFormAction(sched.action);
    if (sched.dailyAt?.trim()) {
      setTriggerMode("daily");
      setFormDailyAt(sched.dailyAt.trim());
      setFormInterval("60");
    } else {
      setTriggerMode("interval");
      setFormInterval(String(sched.intervalMinutes || 60));
      setFormDailyAt("04:00");
    }
    setFormCommand(sched.command || "");
    setFormRetainCount(String(sched.retainCount ?? (sched.action === "backup" ? 5 : 0)));
    setFormEnabled(sched.enabled !== false);
    setModalOpen(true);
  }

  const editingTarget = useMemo(
    () => (editingId ? schedules.find((s) => s.id === editingId) || null : null),
    [editingId, schedules],
  );

  const isFormDirty = useMemo(() => {
    if (!editingTarget) return formName.trim().length > 0;
    const origMode = editingTarget.dailyAt?.trim() ? "daily" : "interval";
    return (
      formName.trim() !== editingTarget.name.trim() ||
      formAction !== editingTarget.action ||
      triggerMode !== origMode ||
      (triggerMode === "daily" && formDailyAt.trim() !== (editingTarget.dailyAt || "").trim()) ||
      (triggerMode === "interval" && Number(formInterval) !== (editingTarget.intervalMinutes || 60)) ||
      (formAction === "backup" && Number(formRetainCount) !== (editingTarget.retainCount || 0)) ||
      formCommand.trim() !== (editingTarget.command || "").trim() ||
      formEnabled !== (editingTarget.enabled !== false)
    );
  }, [editingTarget, formName, formAction, triggerMode, formDailyAt, formInterval, formRetainCount, formCommand, formEnabled]);

  async function handleSaveSchedule(e: FormEvent) {
    e.preventDefault();
    if (!formName.trim()) return;
    if (formAction === "command" && !formCommand.trim()) {
      toast("error", t("请填写要执行的游戏控制台指令"));
      return;
    }
    const id = editingId || `sched-${Date.now().toString(36)}`;
    const retainNum = formAction === "backup" ? Math.max(0, Number(formRetainCount) || 0) : 0;
    const nextItem: InstanceSchedule = {
      id,
      name: formName.trim(),
      action: formAction,
      command: formCommand.trim() || undefined,
      intervalMinutes: triggerMode === "interval" ? Math.max(1, Number(formInterval) || 30) : undefined,
      dailyAt: triggerMode === "daily" ? formDailyAt.trim() || "04:00" : undefined,
      retainCount: retainNum > 0 ? retainNum : undefined,
      enabled: formEnabled,
      createdAt: editingTarget?.createdAt || new Date().toISOString(),
    };
    const nextList = editingId
      ? schedules.map((s) => (s.id === editingId ? nextItem : s))
      : [...schedules, nextItem];

    setBusyId("save");
    try {
      const ok = await updateSpec(inst, { schedules: nextList }, editingId ? t("定时任务已更新") : t("定时任务已创建"));
      if (ok) setModalOpen(false);
    } finally {
      setBusyId(null);
    }
  }

  async function handleToggleSchedule(sched: InstanceSchedule) {
    setBusyId(sched.id);
    try {
      const nextList = schedules.map((s) => (s.id === sched.id ? { ...s, enabled: !s.enabled } : s));
      await updateSpec(
        inst,
        { schedules: nextList },
        !sched.enabled ? tf("已启用「{name}」", { name: sched.name }) : tf("已暂停「{name}」", { name: sched.name }),
      );
    } finally {
      setBusyId(null);
    }
  }

  async function handleDeleteSchedule() {
    if (!confirmDelete) return;
    const target = confirmDelete;
    setBusyId(target.id);
    try {
      const nextList = schedules.filter((s) => s.id !== target.id);
      const ok = await updateSpec(inst, { schedules: nextList }, tf("已删除定时任务「{name}」", { name: target.name }));
      if (ok) setConfirmDelete(null);
    } finally {
      setBusyId(null);
    }
  }

  async function handleRunNow(sched: InstanceSchedule) {
    if (!running) {
      toast("error", t("服务器当前未运行，请先启动服务器后再执行"));
      return;
    }
    setBusyId(`run-${sched.id}`);
    try {
      const nextList = schedules.map((s) =>
        s.id === sched.id ? { ...s, manualTriggerAt: new Date().toISOString() } : s,
      );
      await updateSpec(
        inst,
        { schedules: nextList },
        t("已提交立即执行请求，正在后台运行"),
      );
    } finally {
      setBusyId(null);
    }
  }

  async function handleCancelScheduleTask(taskId: string) {
    if (!tenant || !taskId) return;
    setBusyId(`cancel-${taskId}`);
    try {
      const res = await apiFetch(
        `/apis/core.gamepanel.io/v1/tenants/${encodeURIComponent(tenant)}/tasks/${encodeURIComponent(taskId)}/state`,
        {
          method: "PUT",
          body: JSON.stringify({ state: "Cancelled", reason: t("用户手动取消") }),
        },
      );
      if (!res.ok) {
        const text = await res.text();
        throw new Error(text || t("取消任务失败"));
      }
      toast("success", t("已发送取消请求"));
      await reloadInstances();
    } catch (err) {
      toast("error", err instanceof Error ? err.message : t("取消任务失败"));
    } finally {
      setBusyId(null);
    }
  }

  const logSchedule = logScheduleId ? schedules.find((s) => s.id === logScheduleId) ?? null : null;
  const logStatus = logScheduleId ? statuses.find((x) => x.id === logScheduleId) ?? null : null;
  const logTaskId = logStatus?.runID ? `sched-${logStatus.runID}` : null;
  const logIsRunning = logStatus?.lastResult === "Running";
  const logIsFailed = logStatus?.lastResult === "Failed";
  const logIsCancelled = logStatus?.lastResult === "Cancelled";
  const logIsUnknown = logStatus?.lastResult === "Unknown";
  const logProgress = logStatus?.progress;

  const logSteps = useMemo<TaskStepItem[] | undefined>(() => {
    if (!logSchedule) return undefined;
    const defs = [
      { id: "Queued", label: t("领取定时计划") },
      { id: "ExecutingCommand", label: t("执行前置指令") },
      ...(logSchedule.action === "backup"
        ? [{ id: "ArchivingBackup", label: t("归档并上传备份") }]
        : logSchedule.action === "restart"
          ? [{ id: "RestartingInstance", label: t("平滑重启服务器") }]
          : []),
    ];
    if (!logIsRunning && !logIsFailed && !logIsCancelled && !logIsUnknown) {
      return defs.map((d) => ({ ...d, status: "done" }));
    }
    const stageIdx = Math.max(
      0,
      defs.findIndex((d) => d.id === logStatus?.stage),
    );
    const activeIdx = logStatus?.stage && defs.some((d) => d.id === logStatus.stage) ? stageIdx : defs.length - 1;
    return defs.map((d, i) => ({
      ...d,
      status:
        i < activeIdx
          ? "done"
          : i === activeIdx
            ? logIsFailed || logIsUnknown
              ? "failed"
              : logIsCancelled
                ? "cancelled"
                : "running"
            : "pending",
      detail: i === activeIdx ? logStatus?.lastOutput : undefined,
    }));
  }, [logSchedule, logStatus, logIsRunning, logIsFailed, logIsCancelled, logIsUnknown, t]);

  return (
    <>
      <Card>
        <CardHeader
          title={
            <span className="inline-flex items-baseline gap-2">
              <span>{t("定时任务")}</span>
              {schedules.length > 0 && (
                <span className="text-xs font-medium tabular-nums text-[#8A90A6]">
                  {schedules.length}
                </span>
              )}
            </span>
          }
          actions={
            <Button
              variant="primary"
              size="sm"
              icon={<Plus className="h-3.5 w-3.5" />}
              onClick={openCreateModal}
            >
              {t("新建任务")}
            </Button>
          }
        />

        <ListSurface>
          {schedules.length === 0 ? (
            <EmptyState
              title={t("暂无定时任务")}
              body={t("点击右上角「新建任务」配置自动保存、游戏内广播或定时重启。")}
            />
          ) : (
            <>
              {/* Mobile Uniform 4-Row Schedule Cards */}
              <div className="divide-y divide-[#EEF0F7] md:hidden">
                {schedules.map((sched) => {
                  const st = statuses.find((x) => x.id === sched.id);
                  const isBusy = busyId === `run-${sched.id}` || busyId === sched.id;
                  const isRunningTask = st?.lastResult === "Running";
                  const badgeTone =
                    st?.lastResult === "Running"
                      ? "accent"
                      : st?.lastResult === "Failed"
                        ? "danger"
                        : st?.lastResult === "Unknown" || st?.lastResult === "Warning"
                          ? "warning"
                          : st?.lastResult === "Succeeded"
                            ? "success"
                            : "neutral";
                  const badgeText =
                    st?.lastResult === "Running"
                      ? t("执行中")
                      : st?.lastResult === "Failed"
                        ? t("执行失败")
                        : st?.lastResult === "Cancelled"
                          ? t("已取消")
                          : st?.lastResult === "Unknown"
                            ? t("结果未知")
                            : st?.lastResult === "Warning"
                              ? sched.action === "backup"
                                ? t("已归档，存档未确认")
                                : t("执行有警告")
                              : st?.lastResult === "Succeeded"
                                ? t("上次成功")
                                : sched.enabled
                                  ? t("等待执行")
                                  : t("已停用");
                  const pct = typeof st?.progress === "number" && st.progress > 0 ? Math.min(100, st.progress) : null;
                  const overflowItems: MenuItem[] = [
                    {
                      label: t("立即执行一次"),
                      icon: <Play className="h-4 w-4" />,
                      disabled: !running || isBusy || isRunningTask,
                      onSelect: () => void handleRunNow(sched),
                    },
                  ];
                  if (st?.runID) {
                    overflowItems.push({
                      label: t("查看日志"),
                      icon: <LogIcon className="h-4 w-4" />,
                      onSelect: () => setLogScheduleId(sched.id),
                    });
                  }
                  overflowItems.push(
                    {
                      label: t("编辑任务"),
                      icon: <Pencil className="h-4 w-4" />,
                      disabled: isBusy,
                      onSelect: () => openEditModal(sched),
                    },
                    {
                      label: t("删除任务"),
                      icon: <Trash2 className="h-4 w-4" />,
                      danger: true,
                      disabled: isBusy,
                      onSelect: () => setConfirmDelete(sched),
                    },
                  );
                  const commandLine = sched.command
                    ? sched.command.replace(/\n/g, " ; ")
                    : sched.action === "restart"
                      ? t("直接重启服务器")
                      : t("直接执行归档备份");
                  const actualRunAt = st?.finishedAt || st?.startedAt || st?.claimedAt || st?.lastRunAt;
                  const nextRunHint = !isRunningTask ? formatExpectedNextRun(sched, st, inst) : null;
                  const statusNote = isRunningTask
                    ? formatScheduleStageLabel(st?.stage) || st?.lastOutput || t("正在执行")
                    : st?.lastOutput && (st?.lastResult === "Failed" || st?.lastResult === "Warning")
                      ? st.lastOutput
                      : actualRunAt
                        ? [relativeTime(actualRunAt), nextRunHint].filter(Boolean).join(" · ")
                        : nextRunHint || t("等待首次触发");
                  return (
                    <div key={sched.id} className="space-y-2 px-4 py-3.5">
                      <div className="flex h-8 items-center justify-between gap-2">
                        <span className="min-w-0 truncate text-sm font-semibold text-[#14161F]" title={sched.name}>
                          {sched.name}
                        </span>
                        <div className="flex shrink-0 items-center gap-1.5">
                          <Switch
                            checked={sched.enabled}
                            onChange={() => void handleToggleSchedule(sched)}
                            label={sched.enabled ? tf("停用 {name}", { name: sched.name }) : tf("启用 {name}", { name: sched.name })}
                            disabled={isBusy}
                          />
                          <MoreMenu
                            label={tf("更多操作 ({name})", { name: sched.name })}
                            className="h-8 w-8 bg-transparent"
                            items={overflowItems}
                          />
                        </div>
                      </div>
                      <div className="flex h-5 items-center justify-between gap-2 text-xs">
                        <span className="min-w-0 truncate text-[#8A90A6]">{formatActionLabel(sched)}</span>
                        <Mono className="shrink-0 font-medium text-[#14161F]">{formatScheduleTrigger(sched)}</Mono>
                      </div>
                      <div className="flex h-8 items-center rounded-lg bg-[#F4F6FA] px-2.5">
                        <span
                          className={`block min-w-0 truncate text-xs ${
                            sched.command ? "font-mono text-[#3D4258]" : "text-[#8A90A6]"
                          }`}
                          title={commandLine}
                        >
                          {commandLine}
                        </span>
                      </div>
                      <div className="flex h-6 items-center justify-between gap-2 text-xs">
                        <div className="flex min-w-0 items-center gap-2">
                          <Badge tone={badgeTone} className="shrink-0 whitespace-nowrap">
                            {badgeText}
                          </Badge>
                          <span
                            className={`truncate ${
                              !isRunningTask && st?.lastResult === "Failed"
                                ? "text-[#B42318]"
                                : !isRunningTask && st?.lastResult === "Warning"
                                  ? "text-[#B54708]"
                                  : "text-[#8A90A6]"
                            }`}
                            title={statusNote}
                          >
                            {statusNote}
                          </span>
                        </div>
                        {isRunningTask && (
                          <div className="flex shrink-0 items-center gap-1.5">
                            <progress
                              className="gp-progress gp-progress-accent h-1.5 w-16"
                              max={100}
                              {...(pct !== null ? { value: pct } : {})}
                            />
                            {pct !== null && (
                              <span className="text-[11px] tabular-nums text-[#5B6075]">{pct}%</span>
                            )}
                          </div>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>

              {/* Desktop 5-Column Schedule Table */}
              <div className="hidden overflow-x-auto md:block">
              <table className="w-full min-w-[640px] text-left text-sm">
              <thead>
                <tr className="border-b border-[#EEF0F7] text-[13px] text-[#8A90A6]">
                  <th className="px-6 py-3.5 font-medium">{t("任务名称")}</th>
                  <th className="px-4 py-3.5 font-medium">{t("触发周期")}</th>
                  <th className="px-4 py-3.5 font-medium">{t("执行动作与指令")}</th>
                  <th className="px-4 py-3.5 font-medium">{t("运行状态")}</th>
                  <th className="px-6 py-3.5 text-right font-medium">{t("操作")}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#EEF0F7]">
                {schedules.map((sched) => {
                  const st = statuses.find((x) => x.id === sched.id);
                  const isBusy = busyId === `run-${sched.id}` || busyId === sched.id;
                  const isRunningTask = st?.lastResult === "Running";
                  const badgeTone =
                    st?.lastResult === "Running"
                      ? "accent"
                      : st?.lastResult === "Failed"
                        ? "danger"
                        : st?.lastResult === "Unknown" || st?.lastResult === "Warning"
                          ? "warning"
                          : st?.lastResult === "Succeeded"
                            ? "success"
                            : "neutral";
                  const badgeText =
                    st?.lastResult === "Running"
                      ? t("执行中")
                      : st?.lastResult === "Failed"
                        ? t("执行失败")
                        : st?.lastResult === "Cancelled"
                          ? t("已取消")
                          : st?.lastResult === "Unknown"
                            ? t("结果未知")
                            : st?.lastResult === "Warning"
                              ? sched.action === "backup"
                                ? t("已归档，存档未确认")
                                : t("执行有警告")
                              : st?.lastResult === "Succeeded"
                                ? t("上次成功")
                                : sched.enabled
                                  ? t("等待执行")
                                  : t("已停用");
                  const pct = typeof st?.progress === "number" && st.progress > 0 ? Math.min(100, st.progress) : null;
                  const overflowItems: MenuItem[] = [
                    {
                      label: t("立即执行一次"),
                      icon: <Play className="h-4 w-4" />,
                      disabled: !running || isBusy || isRunningTask,
                      onSelect: () => void handleRunNow(sched),
                    },
                  ];
                  if (st?.runID) {
                    overflowItems.push({
                      label: t("查看日志"),
                      icon: <LogIcon className="h-4 w-4" />,
                      onSelect: () => setLogScheduleId(sched.id),
                    });
                  }
                  overflowItems.push(
                    {
                      label: t("编辑任务"),
                      icon: <Pencil className="h-4 w-4" />,
                      disabled: isBusy,
                      onSelect: () => openEditModal(sched),
                    },
                    {
                      label: t("删除任务"),
                      icon: <Trash2 className="h-4 w-4" />,
                      danger: true,
                      disabled: isBusy,
                      onSelect: () => setConfirmDelete(sched),
                    },
                  );
                  return (
                    <tr key={sched.id} className="transition-colors hover:bg-[#F9FAFE]">
                      <td className="px-6 py-4">
                        <div className="font-semibold text-[#14161F]">{sched.name}</div>
                        <div className="mt-0.5 text-xs text-[#8A90A6]">{formatActionLabel(sched)}</div>
                      </td>
                      <td className="px-4 py-4">
                        <Mono className="text-[13px] font-medium text-[#14161F]">
                          {formatScheduleTrigger(sched)}
                        </Mono>
                      </td>
                      <td className="max-w-[280px] px-4 py-4">
                        {sched.command ? (
                          <Mono className="block truncate rounded-lg bg-[#F4F6FA] px-2.5 py-1 text-xs text-[#3D4258]">
                            {sched.command.replace(/\n/g, " ; ")}
                          </Mono>
                        ) : (
                          <span className="text-xs text-[#8A90A6]">
                            {sched.action === "restart" ? t("直接重启服务器") : t("直接执行归档备份")}
                          </span>
                        )}
                      </td>
                      <td className="px-4 py-4">
                        <div className="space-y-1.5">
                          <div className="flex items-center gap-2">
                            <Badge tone={badgeTone}>{badgeText}</Badge>
                            <span className="text-xs text-[#8A90A6]">
                              {isRunningTask
                                ? formatScheduleStageLabel(st?.stage) || st?.lastOutput || t("正在执行")
                                : (() => {
                                    const actualAt = st?.finishedAt || st?.startedAt || st?.claimedAt || st?.lastRunAt;
                                    const nextHint = formatExpectedNextRun(sched, st, inst);
                                    return actualAt
                                      ? [relativeTime(actualAt), nextHint].filter(Boolean).join(" · ")
                                      : nextHint || t("等待首次触发");
                                  })()}
                            </span>
                          </div>
                          {isRunningTask && (
                            <div className="flex items-center gap-2">
                              <progress
                                className="gp-progress gp-progress-accent h-1.5 w-28"
                                max={100}
                                {...(pct !== null ? { value: pct } : {})}
                              />
                              {pct !== null && (
                                <span className="text-[11px] tabular-nums text-[#5B6075]">{pct}%</span>
                              )}
                            </div>
                          )}
                          {!isRunningTask && st?.lastOutput && (st?.lastResult === "Failed" || st?.lastResult === "Warning") && (
                            <div
                              className={`max-w-[220px] truncate text-xs ${
                                st.lastResult === "Warning" ? "text-[#B54708]" : "text-[#B42318]"
                              }`}
                              title={st.lastOutput}
                            >
                              {st.lastOutput}
                            </div>
                          )}
                        </div>
                      </td>
                      <td className="px-6 py-4 text-right">
                        <div className="inline-flex items-center justify-end gap-2">
                          <Switch
                            checked={sched.enabled}
                            onChange={() => void handleToggleSchedule(sched)}
                            label={sched.enabled ? tf("停用 {name}", { name: sched.name }) : tf("启用 {name}", { name: sched.name })}
                            disabled={isBusy}
                          />
                          <MoreMenu
                            label={tf("更多操作 ({name})", { name: sched.name })}
                            className="h-8 w-8 bg-transparent"
                            items={overflowItems}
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
          )}
        </ListSurface>
      </Card>

      <Modal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        title={editingId ? t("编辑定时任务") : t("新建定时任务")}
        width="max-w-lg"
        footer={
          <>
            <Button variant="secondary" onClick={() => setModalOpen(false)}>
              {t("取消")}
            </Button>
            <Button
              variant="primary"
              type="submit"
              form="schedule-form"
              loading={busyId === "save"}
              disabled={busyId !== null || !isFormDirty || !formName.trim()}
            >
              {editingId ? t("保存修改") : t("创建任务")}
            </Button>
          </>
        }
      >
        <form id="schedule-form" onSubmit={(e) => void handleSaveSchedule(e)} className="space-y-4">
          {!editingId && (
            <div>
              <div className="mb-1.5 text-xs font-medium text-[#5B6075]">{t("一键套用常用运维模板")}</div>
              <div className="flex flex-wrap gap-1.5">
                {presetTemplates.map((tpl) => (
                  <button
                    key={tpl.key}
                    type="button"
                    onClick={() => {
                      setFormName(tpl.name);
                      setFormAction(tpl.action);
                      setTriggerMode(tpl.triggerMode);
                      setFormInterval(tpl.interval);
                      setFormDailyAt(tpl.dailyAt);
                      setFormCommand(tpl.command);
                    }}
                    className="rounded-lg border border-[#E3E6F2] bg-[#F7F8FC] px-2.5 py-1 text-xs font-medium text-[#3D4258] transition-colors hover:border-[#2B3AE8] hover:bg-[#EEF1FF] hover:text-[#2B3AE8]"
                  >
                    {tpl.label}
                  </button>
                ))}
              </div>
            </div>
          )}

          <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2">
            <Field label={t("任务名称")}>
              <Input
                value={formName}
                onChange={(e) => setFormName(e.target.value)}
                placeholder={t("例如：每 30 分钟保存世界")}
                required
              />
            </Field>
            <Field label={t("执行动作类型")}>
              <Select
                value={formAction}
                onChange={(e) => setFormAction(e.target.value as InstanceSchedule["action"])}
              >
                <option value="command">{t("发送游戏控制台指令")}</option>
                <option value="restart">{t("例行重启服务器实例")}</option>
                <option value="backup">{t("创建云端存档备份")}</option>
              </Select>
            </Field>
          </div>

          <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2">
            <Field label={t("触发方式")}>
              <Segmented
                label={t("触发方式")}
                value={triggerMode}
                onChange={setTriggerMode}
                items={[
                  { value: "interval", label: t("固定间隔") },
                  { value: "daily", label: t("每日定点") },
                ]}
              />
            </Field>
            {triggerMode === "interval" ? (
              <Field label={t("执行间隔")}>
                <Select value={formInterval} onChange={(e) => setFormInterval(e.target.value)}>
                  {INTERVAL_OPTIONS.map((opt) => (
                    <option key={opt.value} value={String(opt.value)}>
                      {t(opt.label)}
                    </option>
                  ))}
                </Select>
              </Field>
            ) : (
              <Field label={t("每日执行时刻 (北京时间)")}>
                <Input
                  type="time"
                  value={formDailyAt}
                  onChange={(e) => setFormDailyAt(e.target.value)}
                  className="font-mono"
                  required
                />
              </Field>
            )}
          </div>

          <div className="grid content-start space-y-4 sm:min-h-[212px]">
            <Field
              label={
                formAction === "command"
                  ? t("游戏控制台指令（支持多行顺序下发）")
                  : formAction === "restart"
                    ? t("重启前预备指令（选填，如全服公告与保存世界）")
                    : t("备份前预备指令（选填，如刷盘保存存档）")
              }
              hint={
                consoleActions.length > 0 ? (
                  <span className="inline-flex flex-wrap items-center gap-1 pt-1">
                    <span className="text-[11px] text-[#8A90A6]">{t("点击插入当前游戏快捷指令：")}</span>
                    {consoleActions.slice(0, 5).map((act) => (
                      <button
                        key={act.id}
                        type="button"
                        onClick={() => {
                          const resolved = act.command.replace(/\{\{[^}]+\}\}/g, (m) => {
                            const pName = m.replace(/\{|\}/g, "").trim();
                            const param = act.params?.find((p) => p.name === pName);
                            return param?.defaultValue || param?.options?.[0]?.value || "";
                          });
                          setFormCommand((prev) => (prev.trim() ? `${prev.trim()}\n${resolved}` : resolved));
                        }}
                        className="rounded border border-[#E3E6F2] bg-[#F7F8FC] px-1.5 py-0.5 font-mono text-[11px] text-[#2B3AE8] hover:bg-[#EEF1FF]"
                      >
                        + {t(act.title)}
                      </button>
                    ))}
                  </span>
                ) : undefined
              }
            >
              <Textarea
                rows={3}
                value={formCommand}
                onChange={(e) => setFormCommand(e.target.value)}
                className="font-mono text-xs"
                placeholder={
                  formAction === "command"
                    ? tf("例如：\n{saveCmd}", { saveCmd })
                    : tf("例如：\nsay 服务器即将维护重启\n{saveCmd}", { saveCmd })
                }
              />
            </Field>

            <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2">
              <Field label={t("任务状态")}>
                <Select
                  value={formEnabled ? "enabled" : "disabled"}
                  onChange={(e) => setFormEnabled(e.target.value === "enabled")}
                >
                  <option value="enabled">{t("启用（服务器运行期间自动按计划触发）")}</option>
                  <option value="disabled">{t("停用（保留配置但不自动触发）")}</option>
                </Select>
              </Field>
              <div
                className={formAction === "backup" ? "" : "hidden sm:block sm:invisible sm:pointer-events-none"}
                aria-hidden={formAction !== "backup"}
              >
                <Field label={t("自动清理旧备份（保留份数）")}>
                  <Select value={formRetainCount} onChange={(e) => setFormRetainCount(e.target.value)}>
                    <option value="3">{t("保留最近 3 份")}</option>
                    <option value="5">{t("保留最近 5 份（推荐）")}</option>
                    <option value="10">{t("保留最近 10 份")}</option>
                    <option value="15">{t("保留最近 15 份")}</option>
                    <option value="0">{t("不单独限制（遵循备份页策略）")}</option>
                  </Select>
                </Field>
              </div>
            </div>
          </div>
        </form>
      </Modal>

      <ConfirmDialog
        open={!!confirmDelete}
        title={tf("删除定时任务「{v0}」？", { v0: confirmDelete?.name ?? "" })}
        body={t("删除后该计划将不再自动执行，已创建的存档与备份不受影响。")}
        confirmLabel={t("删除任务")}
        danger
        loading={busyId === confirmDelete?.id}
        onConfirm={() => void handleDeleteSchedule()}
        onClose={() => setConfirmDelete(null)}
      />

      <TaskLogModal
        open={!!logSchedule && !!logTaskId}
        onClose={() => setLogScheduleId(null)}
        wsPath={
          logTaskId && tenant
            ? `/apis/core.gamepanel.io/v1/tenants/${encodeURIComponent(tenant)}/instances/${encodeURIComponent(name)}/log?taskID=${encodeURIComponent(logTaskId)}`
            : ""
        }
        token={token}
        title={logSchedule?.name || t("定时任务")}
        description={
          logSchedule ? `${formatActionLabel(logSchedule)} · ${formatScheduleTrigger(logSchedule)}` : undefined
        }
        taskId={logTaskId || undefined}
        badgeTone={
          logIsRunning
            ? "accent"
            : logIsFailed
              ? "danger"
              : logIsCancelled
                ? "neutral"
                : logIsUnknown
                  ? "warning"
                  : "success"
        }
        badgeLabel={
          logIsRunning
            ? t("执行中")
            : logIsFailed
              ? t("执行失败")
              : logIsCancelled
                ? t("已取消")
                : logIsUnknown
                  ? t("结果未知")
                  : t("执行成功")
        }
        message={
          logIsRunning
            ? logStatus?.lastOutput || formatScheduleStageLabel(logStatus?.stage)
            : logIsFailed || logIsCancelled
              ? logStatus?.lastOutput
              : logStatus?.lastRunAt
                ? tf("完成于 {v0}", { v0: relativeTime(logStatus.lastRunAt) })
                : undefined
        }
        errorDetail={logIsFailed ? logStatus?.lastOutput : undefined}
        steps={logSteps}
        progress={logProgress}
        isIndeterminate={logIsRunning && !(typeof logProgress === "number" && logProgress > 0)}
        isActive={logIsRunning}
        canCancel={Boolean(logIsRunning && logTaskId && tenant)}
        cancelling={Boolean(logTaskId && busyId === `cancel-${logTaskId}`)}
        onCancel={logTaskId ? () => void handleCancelScheduleTask(logTaskId) : undefined}
      />
    </>
  );
}
