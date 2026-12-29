"use client";

import Link from "next/link";
import { Suspense, useCallback, useEffect, useMemo, useState } from "react";
import { useParams, useRouter, useSearchParams } from "next/navigation";
import { ArrowLeft, Play, RotateCw, Square, Trash2, UserPlus } from "lucide-react";
import { useConsole } from "../../../../ConsoleProvider";
import { ServerAlertBellButton } from "../../../../../components/console/AlertSnoozePopover";
import {
  Button,
  Card,
  CopyButton,
  EmptyState,
  LinkButton,
  Mono,
  PageTabs,
  Skeleton,
  StatusPill,
  focusRing,
} from "../../../../../components/console/ui";
import { endpointOf, endpointPendingHint, phaseOf } from "../../../../lib/format";
import { tenantRoute } from "../../../../lib/routes";
import { errorMessage } from "../../../../lib/session";
import { patchUrlParams } from "../../../../lib/urlState";
import type { AlertItem, RegistryArtifact } from "../../../../lib/types";
import { subscribeResourceWatch } from "../../../../lib/ws";
import {
  type AlertSilenceItem,
  parseTenantAlertSilences,
} from "../../../../lib/observability";
import { DEFAULT_GAME_COVER, resolveRichApp } from "../../../../lib/presets";
import { ArtifactLogModal, formatArtifactStageLabel } from "../../../../../components/console/admin/ArtifactLogModal";
import { useServerActions } from "../../../../../components/console/servers/api";
import { resolveInstanceAlertBanner, type InstanceAlertBanner } from "../../../../../components/console/servers/error-copy";
import { addonBindingMeta, DeleteServerDialog, gameOf, MoreMenu } from "../../../../../components/console/servers/shared";
import { OverviewTab, SettingsTab } from "../../../../../components/console/servers/InfoTabs";
import { ConsoleTab } from "../../../../../components/console/servers/ConsoleTab";
import { FloatingTerminal, type WorkbenchMode } from "../../../../../components/console/servers/FloatingTerminal";
import { FilesTab } from "../../../../../components/console/servers/FilesTab";
import { AddonsTab } from "../../../../../components/console/servers/AddonsTab";
import { BackupTab } from "../../../../../components/console/servers/BackupTab";
import { ScheduleTab } from "../../../../../components/console/servers/ScheduleTab";
import { InviteModal } from "../../../../../components/console/servers/InviteModal";
import { useWebI18n } from "@/app/lib/i18n";

const TABS = [
  { value: "overview", label: "概览" },
  { value: "console", label: "控制台" },
  { value: "files", label: "文件" },
  { value: "addons", label: "模组" },
  { value: "backup", label: "备份" },
  { value: "schedules", label: "定时任务" },
  { value: "settings", label: "设置" },
] as const;
type Tab = (typeof TABS)[number]["value"];
const isTab = (v: string | null): v is Tab => TABS.some((t) => t.value === v);

function BackLink() {
  const { t } = useWebI18n();
  const { tenant } = useConsole();
  return (
    <Link
      href={tenantRoute(tenant)}
      className={`mb-5 inline-flex items-center gap-1.5 rounded-md text-sm font-medium text-[#5B6075] hover:text-[#2B3AE8] ${focusRing}`}
    >
      <ArrowLeft className="h-4 w-4" aria-hidden />
      {t("我的服务器")}
    </Link>
  );
}

function DetailSkeleton() {
  return (
    <div>
      <Skeleton className="mb-5 h-5 w-24" />
      <Skeleton className="h-44 w-full rounded-2xl" />
      <Skeleton className="mt-5 h-9 w-full max-w-[460px] rounded-lg" />
      <div className="mt-6 grid grid-cols-3 gap-4">
        <Skeleton className="h-20" />
        <Skeleton className="h-20" />
        <Skeleton className="h-20" />
      </div>
    </div>
  );
}

function ServerDetail() {
  const { t: tr, tf } = useWebI18n();
  const params = useParams<{ name: string }>();
  const router = useRouter();
  const searchParams = useSearchParams();
  const {
    apiFetch,
    token,
    tenant,
    tenantObj,
    userName,
    reload,
    toast,
    instances,
    exposures,
    instancesLoading,
    nodes,
    apps,
    loading,
    canManageTenant,
    canOperateInstances,
  } = useConsole();
  const { busy, setState, restart, remove } = useServerActions();
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [inviteOpen, setInviteOpen] = useState(false);
  const [termOpen, setTermOpen] = useState(false);
  const [termMode, setTermMode] = useState<WorkbenchMode>("terminal");
  const [serverAlerts, setServerAlerts] = useState<AlertItem[]>([]);
  const [savingSnooze, setSavingSnooze] = useState(false);
  const [startingArtifacts, setStartingArtifacts] = useState<RegistryArtifact[]>([]);
  const [pullLogTarget, setPullLogTarget] = useState<{ artifact: RegistryArtifact; title: string } | null>(null);
  const [latchedBanner, setLatchedBanner] = useState<{ key: string; banner: InstanceAlertBanner } | null>(null);

  let name = params?.name ?? "";
  try {
    name = decodeURIComponent(name);
  } catch {
    /* keep raw */
  }

  const tabParam =
    typeof window !== "undefined" ? new URLSearchParams(window.location.search).get("tab") : searchParams.get("tab");
  const urlTab: Tab = isTab(tabParam) ? tabParam : "overview";
  const [tab, setTab] = useState<Tab>(urlTab);

  useEffect(() => {
    const syncTabFromLocation = () => {
      const liveTab =
        typeof window !== "undefined"
          ? new URLSearchParams(window.location.search).get("tab")
          : searchParams.get("tab");
      setTab(isTab(liveTab) ? liveTab : "overview");
    };
    syncTabFromLocation();
    window.addEventListener("popstate", syncTabFromLocation);
    return () => window.removeEventListener("popstate", syncTabFromLocation);
  }, [searchParams]);

  const changeTab = (t: Tab, extra?: Record<string, string | null>) => {
    const savedScrollY = typeof window !== "undefined" ? window.scrollY : 0;
    setTab(t);
    if (typeof window !== "undefined") {
      patchUrlParams({
        tab: t === "overview" ? null : t,
        section: null,
        view: null,
        scope: null,
        repo: null,
        ...extra,
      });
      requestAnimationFrame(() => {
        if (Math.abs(window.scrollY - savedScrollY) > 2) {
          window.scrollTo({ top: savedScrollY, behavior: "instant" as ScrollBehavior });
        }
      });
    }
  };

  const workspaceSilences = useMemo(
    () =>
      parseTenantAlertSilences(
        tenantObj?.metadata.annotations,
        tenantObj?.spec.alertSilences,
        tenant,
      ),
    [tenantObj, tenant],
  );

  const activeSilence = useMemo(
    () =>
      workspaceSilences.find(
        (s) =>
          (s.targetKind === "instances" && s.targetName === name) ||
          s.targetName === "*",
      ) || null,
    [workspaceSilences, name],
  );

  const inst = instances.find((i) => i.metadata.name === name);
  const instStopped = inst?.spec.state === "Stopped";
  const instPhase = inst ? phaseOf(inst) : "";
  const instRunning = instPhase === "Running";

  const requiredArtifactKeys = useMemo(() => {
    const keys = new Set<string>();
    if (inst?.spec.serverArtifact?.repository && inst.spec.serverArtifact.package && inst.spec.serverArtifact.version) {
      keys.add(`${inst.spec.serverArtifact.repository}/${inst.spec.serverArtifact.package}@${inst.spec.serverArtifact.version}`);
    }
    for (const a of inst?.spec.addons || []) {
      if (!a.disabled && a.repository && a.package && a.version) {
        keys.add(`${a.repository}/${a.package}@${a.version}`);
      }
    }
    return Array.from(keys);
  }, [inst?.spec.addons, inst?.spec.serverArtifact]);

  const requiredArtifactKeySig = requiredArtifactKeys.join("|");

  useEffect(() => {
    if (!inst || instStopped || instRunning || !requiredArtifactKeySig) {
      setStartingArtifacts([]);
      return;
    }
    const keySet = new Set(requiredArtifactKeySig.split("|").filter(Boolean));
    const matchesInst = (art: RegistryArtifact) =>
      keySet.has(`${art.spec?.repository}/${art.spec?.package}@${art.spec?.version}`);
    let cancelled = false;
    const loadArtifacts = () => {
      apiFetch("/apis/registry.gamepanel.io/v1/artifacts?limit=200")
        .then((res) => (res.ok ? res.json() : null))
        .then((data: { items?: RegistryArtifact[] } | null) => {
          if (cancelled || !data?.items) return;
          setStartingArtifacts(data.items.filter(matchesInst));
        })
        .catch(() => undefined);
    };
    loadArtifacts();
    const unsub = subscribeResourceWatch<RegistryArtifact>({
      path: "/apis/registry.gamepanel.io/v1/artifacts",
      token,
      onReconnect: loadArtifacts,
      onEvent: (ev) => {
        const obj = ev.object;
        if (!obj?.metadata?.name || !matchesInst(obj)) return;
        setStartingArtifacts((prev) => {
          if (ev.type === "DELETED") {
            return prev.filter((item) => item.metadata.name !== obj.metadata.name);
          }
          const idx = prev.findIndex((item) => item.metadata.name === obj.metadata.name);
          if (idx >= 0) {
            const next = prev.slice();
            next[idx] = obj;
            return next;
          }
          return [...prev, obj];
        });
      },
    });
    return () => {
      cancelled = true;
      unsub();
    };
  }, [apiFetch, inst, instRunning, instStopped, requiredArtifactKeySig, token]);

  const loadServerAlerts = useCallback(async () => {
    if (!tenant || !name) return;
    try {
      const res = await apiFetch(
        `/apis/core.gamepanel.io/v1/tenants/${encodeURIComponent(tenant)}/alerts?limit=100`,
      );
      if (res.ok) {
        const data = (await res.json()) as { items?: AlertItem[] };
        setServerAlerts(data.items || []);
      }
    } catch {
      // Non-blocking background alert check
    }
  }, [apiFetch, tenant, name]);

  useEffect(() => {
    void loadServerAlerts();
  }, [loadServerAlerts, inst?.metadata.resourceVersion, inst?.metadata.statusVersion, tenantObj?.metadata.resourceVersion]);

  const activeServerAlerts = useMemo(
    () =>
      serverAlerts.filter(
        (a) => a.resource === "instances" && a.targetName === name && a.state !== "resolved",
      ),
    [serverAlerts, name],
  );

  const targetKey = `${tenant}/${name}`;
  const game = inst ? gameOf(inst, apps) : null;
  const matchedApp =
    inst && game
      ? resolveRichApp(
          inst.metadata.labels?.["gamepanel.io/preset"] ||
            inst.metadata.labels?.["gamepanel.io/app"] ||
            game.id,
          apps,
        )
      : undefined;
  const hasAddonBinding = Boolean(matchedApp?.addonBinding);
  const addonTabLabel = addonBindingMeta(matchedApp?.addonBinding).noun;
  const phase = inst ? phaseOf(inst) : "Pending";
  const stopped = inst ? inst.spec.state === "Stopped" : false;
  const running = phase === "Running";
  const readyCond = inst?.status?.conditions?.find((c) => c.type === "Ready");
  const schedCond = inst?.status?.conditions?.find((c) => c.type === "Scheduled");
  const quotaCond = inst?.status?.conditions?.find((c) => c.type === "QuotaReserved");
  const resizeCond = inst?.status?.conditions?.find((c) => c.type === "ResourcesApproved");
  const quotaFailed = quotaCond?.status === "False";
  const schedFailed = schedCond?.status === "False";
  const resizeFailed = resizeCond?.status === "False";
  const unschedulable = schedFailed || quotaFailed || resizeFailed;
  const tenantSuspended = Boolean(
    tenantObj?.status?.phase === "Suspended" ||
      inst?.status?.resourceControl?.suspended ||
      readyCond?.reason === "SuspendedByTenant",
  );
  const rawBannerDesc =
    (quotaFailed ? quotaCond?.message : undefined) ||
    (schedFailed ? schedCond?.message : undefined) ||
    (resizeFailed ? resizeCond?.message : undefined) ||
    readyCond?.message ||
    inst?.status?.message ||
    "";
  const liveAlertBanner = useMemo(
    () =>
      inst
        ? resolveInstanceAlertBanner({
            inst,
            matchedApp,
            addonTabLabel,
            phase,
            unschedulable,
            quotaFailed,
            schedFailed,
            resizeFailed,
            resizeReason: resizeCond?.reason,
            readyReason: readyCond?.reason,
            rawBannerDesc,
            tenantSuspended,
          })
        : null,
    [
      inst,
      matchedApp,
      addonTabLabel,
      phase,
      unschedulable,
      quotaFailed,
      schedFailed,
      resizeFailed,
      resizeCond?.reason,
      readyCond?.reason,
      rawBannerDesc,
      tenantSuspended,
    ],
  );

  // Stabilize failure banners across transient crash/restart flaps so the alert card never flickers.
  useEffect(() => {
    if (!inst) return;
    if (liveAlertBanner) {
      setLatchedBanner({ key: targetKey, banner: liveAlertBanner });
      return;
    }
    if (stopped || phase === "Stopped") {
      setLatchedBanner((prev) => (prev?.key === targetKey ? null : prev));
      return;
    }
    if (phase === "Running") {
      const timer = window.setTimeout(() => {
        setLatchedBanner((prev) => (prev?.key === targetKey ? null : prev));
      }, 10_000);
      return () => window.clearTimeout(timer);
    }
  }, [inst, liveAlertBanner, stopped, phase, targetKey]);

  const activeLatchedBanner = latchedBanner?.key === targetKey ? latchedBanner.banner : null;
  const alertBanner = liveAlertBanner ?? activeLatchedBanner;
  const isRetryingLatchedBanner = !liveAlertBanner && Boolean(activeLatchedBanner);

  if (!inst || !game) {
    if (loading || instancesLoading) return <DetailSkeleton />;
    return (
      <>
        <BackLink />
        <Card>
          <EmptyState
            title={tr("找不到这台服务器")}
            body={
              <>
                <Mono>{name}</Mono> {tr("可能已经被删除，或者属于另一个工作区。可以在顶部切换工作区后再看看。")}
              </>
            }
            action={
              <LinkButton href={tenantRoute(tenant)} variant="primary">
                {tr("返回我的服务器")}
              </LinkButton>
            }
          />
        </Card>
      </>
    );
  }

  if (loading && apps.length === 0) return <DetailSkeleton />;

  const endpoint = endpointOf(inst, nodes, apps, exposures);
  const pendingHint = endpointPendingHint(inst, nodes, exposures);
  const state = busy[name];
  const isArtifactSyncFailure =
    alertBanner?.kind === "server_artifact" || alertBanner?.kind === "addon_artifact";
  const isNodeCapacityIssue = alertBanner?.kind === "node";
  const isQuotaOrOOMIssue = alertBanner?.kind === "quota" || alertBanner?.kind === "oom";
  const livePullModalArt = pullLogTarget
    ? (startingArtifacts.find((a) => a.metadata.name === pullLogTarget.artifact.metadata.name) ??
        pullLogTarget.artifact)
    : null;

  const openFailedArtifactLog = async () => {
    const coord = alertBanner?.artifactName;
    const matched =
      (coord ? startingArtifacts.find((a) => a.metadata.name === coord) : undefined) ??
      startingArtifacts.find(
        (a) => a.status?.phase === "Failed" || a.status?.phase === "Cancelled",
      );
    if (matched) {
      setPullLogTarget({
        artifact: matched,
        title: alertBanner?.artifactLabel || matched.spec.package,
      });
      return;
    }
    if (!coord) return;
    try {
      const res = await apiFetch(
        `/apis/registry.gamepanel.io/v1/artifacts/${encodeURIComponent(coord)}`,
      );
      if (!res.ok) throw new Error(await errorMessage(res, tr("加载下载日志失败")));
      const art = (await res.json()) as RegistryArtifact;
      setPullLogTarget({
        artifact: art,
        title: alertBanner?.artifactLabel || art.spec.package,
      });
    } catch (err) {
      toast("error", err instanceof Error ? err.message : tr("加载下载日志失败"));
    }
  };

  const serverMuted =
    Boolean(activeSilence) ||
    (activeServerAlerts.length > 0 && activeServerAlerts.every((a) => Boolean(a.silenced)));
  const isPlatformMuted =
    !activeSilence &&
    activeServerAlerts.some((a) => Boolean(a.silenceID && a.silenceID.startsWith("psil-")));
  const serverSilencedUntil =
    activeSilence?.expiresAt || activeServerAlerts.find((a) => a.silencedUntil)?.silencedUntil;

  const toggleServerSilence = async (hours: 1 | 4 | 24 | 0) => {
    if (!tenant) return;
    setSavingSnooze(true);
    try {
      let next: AlertSilenceItem[];
      if (hours === 0) {
        next = workspaceSilences.filter(
          (s) => !(s.targetKind === "instances" && s.targetName === name),
        );
      } else {
        const now = new Date();
        const entry: AlertSilenceItem = {
          id: `sil-${Date.now().toString(36)}`,
          scope: tenant,
          targetKind: "instances",
          targetName: name,
          reason: tr("服务器详情页暂停通知"),
          createdBy: userName || undefined,
          startsAt: now.toISOString(),
          expiresAt: new Date(now.getTime() + hours * 3600 * 1000).toISOString(),
        };
        const rest = workspaceSilences.filter(
          (s) => !(s.targetKind === "instances" && s.targetName === name && !s.ruleID),
        );
        next = [entry, ...rest];
      }
      const annotations: Record<string, string> = {
        ...(tenantObj?.metadata.annotations || {}),
        "core.gamepanel.io/alert-silences": JSON.stringify(next),
      };
      const res = await apiFetch(
        `/apis/core.gamepanel.io/v1/tenants/${encodeURIComponent(tenant)}`,
        {
          method: "PATCH",
          body: JSON.stringify({
            metadata: { annotations },
            spec: { alertSilences: next },
          }),
        },
      );
      if (!res.ok) throw new Error(await errorMessage(res, tr("更新通知免打扰失败")));
      await reload();
      await loadServerAlerts();
      toast(
        "success",
        hours === 0
          ? tr("已恢复当前实例的告警通知")
          : tf("已暂停通知 {hours} 小时，到期或恢复正常后自动解除", { hours }),
      );
    } catch (e) {
      toast("error", e instanceof Error ? e.message : tr("操作失败"));
    } finally {
      setSavingSnooze(false);
    }
  };

  const onDelete = async () => {
    const ok = await remove(inst);
    if (ok) {
      setConfirmDelete(false);
      router.push(tenantRoute(tenant));
    }
  };

  return (
    <>
      <BackLink />

      {/* Banner: image is clipped in its own layer so the menu popover is not. */}
      <section className="relative rounded-2xl shadow-[0_14px_36px_-24px_rgba(20,22,31,0.55)]">
        <div className="absolute inset-0 overflow-hidden rounded-2xl" aria-hidden>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={game.cover}
            onError={(e) => {
              if (!e.currentTarget.src.endsWith(DEFAULT_GAME_COVER)) {
                e.currentTarget.src = DEFAULT_GAME_COVER;
              }
            }}
            alt=""
            className="h-full w-full object-cover"
          />
          <div className="absolute inset-0 bg-gradient-to-r from-[#0F1222]/90 via-[#0F1222]/70 to-[#0F1222]/30" />
        </div>
        <div className="relative flex min-h-[172px] flex-col justify-end gap-4 p-5 sm:p-7 lg:flex-row lg:items-end lg:justify-between">
          <div className="min-w-0 text-white">
            <div className="text-xs font-medium text-white/75">{game.title}</div>
            <div className="mt-1 flex flex-wrap items-center gap-2.5">
              <h1 className="min-w-0 break-words text-[24px] font-bold leading-tight tracking-tight sm:text-[28px]">
                {name}
              </h1>
              <StatusPill phase={phase} surface="dark" />
            </div>
            <div className="mt-3 inline-flex max-w-full items-center gap-1.5 rounded-lg border border-white/15 bg-black/35 py-1 pl-3 pr-1.5 text-[13px] backdrop-blur-sm">
              {endpoint ? (
                <>
                  <Mono className="min-w-0 truncate">{endpoint}</Mono>
                  <CopyButton
                    text={endpoint}
                    label={tr("复制连接地址")}
                    className="h-6 w-6 text-white/75 hover:bg-white/15 hover:text-white"
                  />
                </>
              ) : (
                <span className="py-0.5 pr-1.5 text-white/80">
                  {phase === "Failed"
                    ? tr("启动异常，等待重试")
                    : phase === "WaitingResources"
                      ? tr("等待资源释放后自动启动")
                      : pendingHint}
                </span>
              )}
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Button
              icon={<UserPlus className="h-4 w-4" />}
              className="border-white/20 bg-white/12 text-white backdrop-blur-sm hover:border-white/35 hover:bg-white/20 hover:text-white"
              onClick={() => setInviteOpen(true)}
            >
              {tr("邀请好友")}
            </Button>
            {canOperateInstances && (
              stopped ? (
                <Button
                  variant="primary"
                  icon={<Play className="h-4 w-4" />}
                  loading={state === "start"}
                  disabled={!!state}
                  onClick={() => void setState(inst, "Running")}
                >
                  {tr("启动")}
                </Button>
              ) : phase === "WaitingResources" ? (
                <Button
                  icon={<Square className="h-3.5 w-3.5" />}
                  loading={state === "stop"}
                  disabled={!!state}
                  onClick={() => void setState(inst, "Stopped")}
                >
                  {tr("取消启动")}
                </Button>
              ) : (
                <>
                  <Button
                    icon={<Square className="h-3.5 w-3.5" />}
                    loading={state === "stop" || phase === "Stopping"}
                    disabled={!!state || phase === "Stopping" || phase === "Restarting"}
                    onClick={() => void setState(inst, "Stopped")}
                  >
                    {tr("停止")}
                  </Button>
                  <Button
                    variant={phase === "Failed" ? "primary" : "secondary"}
                    icon={<RotateCw className="h-4 w-4" />}
                    loading={state === "restart" || phase === "Restarting"}
                    disabled={!!state || phase === "Stopping" || phase === "Restarting"}
                    onClick={() => void restart(inst)}
                  >
                    {phase === "Failed" ? tr("重试启动") : tr("重启")}
                  </Button>
                </>
              )
            )}
            {canManageTenant && activeServerAlerts.length > 0 && (
              <ServerAlertBellButton
                alerts={activeServerAlerts}
                muted={serverMuted}
                silencedUntil={serverSilencedUntil}
                readOnly={isPlatformMuted}
                disabled={savingSnooze}
                onSnooze={(hrs) => void toggleServerSilence(hrs)}
                onResume={() => void toggleServerSilence(0)}
              />
            )}
            {canManageTenant && (
              <MoreMenu
                className="h-9 w-9 border border-white/20 bg-white/12 text-white backdrop-blur-sm hover:bg-white/20 hover:text-white"
                items={[
                  {
                    label: tr("删除服务器"),
                    danger: true,
                    icon: <Trash2 className="h-4 w-4" />,
                    onSelect: () => setConfirmDelete(true),
                  },
                ]}
              />
            )}
          </div>
        </div>
      </section>

      {alertBanner && (
        <div
          role="alert"
          className={`mt-4 flex items-center justify-between gap-4 rounded-2xl border px-5 py-3.5 text-sm ${
            alertBanner.isError
              ? "border-[#FECDCA] bg-[#FEF3F2] text-[#B42318]"
              : "border-[#FEDF89] bg-[#FFFAEB] text-[#B54708]"
          }`}
        >
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2 font-semibold leading-snug">
              <span>{alertBanner.title}</span>
              {isRetryingLatchedBanner && (
                <span className="inline-flex items-center rounded-md bg-black/5 px-2 py-0.5 text-[11px] font-medium">
                  {phase === "Running" ? tr("已恢复运行，观察中…") : tr("正在重试启动…")}
                </span>
              )}
            </div>
            <div className="mt-0.5 flex items-center gap-1.5 text-xs opacity-90">
              <span
                className="truncate"
                title={alertBanner.copyableDetail || alertBanner.desc}
              >
                {alertBanner.desc}
              </span>
              {alertBanner.copyableDetail && (
                <button
                  type="button"
                  title={tr("复制完整错误信息")}
                  className={`shrink-0 rounded px-1.5 py-0.5 text-[11px] font-medium opacity-80 transition hover:bg-black/5 hover:opacity-100 ${focusRing}`}
                  onClick={() => {
                    void navigator.clipboard
                      ?.writeText(alertBanner.copyableDetail!)
                      .then(() => toast("success", tr("已复制错误信息")));
                  }}
                >
                  {tr("复制")}
                </button>
              )}
            </div>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            {(() => {
              if (canOperateInstances && phase === "WaitingResources" && !stopped) {
                return (
                  <Button
                    size="sm"
                    variant="secondary"
                    loading={state === "stop"}
                    disabled={!!state}
                    onClick={() => void setState(inst, "Stopped")}
                  >
                    {tr("取消启动")}
                  </Button>
                );
              }
              if (alertBanner.kind === "subscription") {
                return (
                  <LinkButton
                    size="sm"
                    variant="secondary"
                    href={tenantRoute(tenant, "/usage?tab=subscription")}
                  >
                    {tr("续期套餐")}
                  </LinkButton>
                );
              }
              if (isArtifactSyncFailure) {
                return (
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={() => void openFailedArtifactLog()}
                  >
                    {tr("查看下载日志")}
                  </Button>
                );
              }
              if (alertBanner.kind === "crash" && tab !== "console") {
                return (
                  <Button size="sm" variant="secondary" onClick={() => changeTab("console")}>
                    {tr("查看控制台")}
                  </Button>
                );
              }
              if (canOperateInstances && alertBanner.kind === "disk" && tab !== "files") {
                return (
                  <Button size="sm" variant="secondary" onClick={() => changeTab("files")}>
                    {tr("清理文件")}
                  </Button>
                );
              }
              if (
                canManageTenant &&
                (isQuotaOrOOMIssue || isNodeCapacityIssue) &&
                tab !== "settings"
              ) {
                return (
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={() => changeTab("settings", { section: "container" })}
                  >
                    {tr("调整配置")}
                  </Button>
                );
              }
              if (isRetryingLatchedBanner) {
                return (
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => setLatchedBanner(null)}
                  >
                    {tr("隐藏")}
                  </Button>
                );
              }
              return null;
            })()}
          </div>
        </div>
      )}

      {!alertBanner &&
        !stopped &&
        !running &&
        (() => {
          const pullingList = startingArtifacts.filter(
            (a) => a.status?.phase === "Pending" || a.status?.phase === "Syncing",
          );
          if (pullingList.length === 0) return null;
          const srvArt = inst.spec.serverArtifact;
          const primary =
            pullingList.find(
              (a) =>
                srvArt &&
                a.spec.repository === srvArt.repository &&
                a.spec.package === srvArt.package &&
                a.spec.version === srvArt.version,
            ) || pullingList[0];
          const isServerPkg = Boolean(
            srvArt &&
              primary.spec.repository === srvArt.repository &&
              primary.spec.package === srvArt.package,
          );
          const matchedAddonTitle = !isServerPkg
            ? inst.spec.addons?.find(
                (a) => a.repository === primary.spec.repository && a.package === primary.spec.package,
              )?.title
            : undefined;
          const targetLabel = isServerPkg
            ? tf("{title} 服务端 ({version})", { title: game.title, version: primary.spec.version })
            : `${addonTabLabel}《${matchedAddonTitle || primary.spec.package}》`;
          const pct = typeof primary.status?.progress === "number" ? primary.status.progress : 0;
          return (
            <div className="mt-4 flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-[#DCE3FA] bg-[#F5F7FF] px-5 py-3.5 text-sm text-[#14161F]">
              <div className="min-w-0 flex-1 space-y-1.5">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-semibold">{tr("正在准备启动文件：")}{targetLabel}</span>
                  {pullingList.length > 1 && (
                    <span className="text-xs text-[#5B6075]">
                      {tr("（共")} {pullingList.length} {tr("项待同步）")}
                    </span>
                  )}
                </div>
                <div className="flex flex-wrap items-center gap-3">
                  <progress
                    className="gp-progress h-1.5 w-full max-w-xs"
                    max={100}
                    {...(pct > 0 ? { value: Math.min(100, pct) } : {})}
                  />
                  <span className="text-xs text-[#5B6075]">
                    {formatArtifactStageLabel(primary)}
                    {pct > 0 ? ` · ${pct}%` : ""}
                  </span>
                </div>
              </div>
              <Button
                size="sm"
                variant="secondary"
                onClick={() => setPullLogTarget({ artifact: primary, title: targetLabel })}
              >
                {tr("查看下载日志")}
              </Button>
            </div>
          );
        })()}

      <ArtifactLogModal
        open={!!pullLogTarget}
        onClose={() => setPullLogTarget(null)}
        artifact={livePullModalArt}
        title={pullLogTarget?.title}
        token={token}
        retrying={state === "restart"}
        onRetry={
          canOperateInstances
            ? () => {
                setPullLogTarget(null);
                void restart(inst);
              }
            : undefined
        }
      />

      <PageTabs<Tab>
        className="mt-5 mb-6"
        label={tr("服务器详情")}
        value={tab}
        onChange={changeTab}
        items={TABS.filter((t) => {
          if (t.value === "addons" && !hasAddonBinding) return false;
          if (
            !canOperateInstances &&
            (t.value === "files" || t.value === "addons" || t.value === "backup" || t.value === "schedules")
          ) {
            return false;
          }
          return true;
        }).map((t) => (t.value === "addons" ? { ...t, label: addonTabLabel } : { ...t, label: tr(t.label) }))}
      />

      <div role="tabpanel" className="sm:min-h-[560px]" aria-label={tab === "addons" ? addonTabLabel : tr(TABS.find((t) => t.value === tab)?.label || "")}>
        {tab === "overview" && <OverviewTab inst={inst} nodes={nodes} />}
        {tab === "console" && <ConsoleTab key={name} name={name} running={running} />}
        {tab === "files" && canOperateInstances && <FilesTab key={name} name={name} />}
        {tab === "addons" && canOperateInstances && matchedApp?.addonBinding && (
          <AddonsTab key={name} inst={inst} app={matchedApp} running={!stopped} />
        )}
        {tab === "backup" && canOperateInstances && (
          <BackupTab
            key={name}
            inst={inst}
            app={matchedApp ?? undefined}
            running={!stopped}
            onOpenConsole={() => changeTab("console")}
          />
        )}
        {tab === "schedules" && canOperateInstances && <ScheduleTab key={name} inst={inst} running={!stopped} />}
        {tab === "settings" && (
          <SettingsTab inst={inst} onDelete={canManageTenant ? () => setConfirmDelete(true) : undefined} readOnly={!canOperateInstances} />
        )}
      </div>

      <FloatingTerminal
        key={`term-${name}`}
        inst={inst}
        app={matchedApp ?? undefined}
        name={name}
        running={running}
        canExec={canOperateInstances}
        open={termOpen}
        onOpenChange={setTermOpen}
        mode={termMode}
        onModeChange={setTermMode}
      />

      <InviteModal open={inviteOpen} onClose={() => setInviteOpen(false)} inst={inst} nodes={nodes} />

      <DeleteServerDialog
        inst={confirmDelete ? inst : null}
        loading={state === "delete"}
        onConfirm={() => void onDelete()}
        onClose={() => setConfirmDelete(false)}
      />
    </>
  );
}

export default function ServerDetailPage() {
  return (
    <Suspense fallback={<DetailSkeleton />}>
      <ServerDetail />
    </Suspense>
  );
}
