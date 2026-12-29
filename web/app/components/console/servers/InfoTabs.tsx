"use client";

import { FormEvent, ReactNode, useEffect, useMemo, useState } from "react";
import { useSearchParams } from "next/navigation";
import { AlertTriangle, ImagePlus, Trash2, Undo2 } from "lucide-react";
import { Badge, Button, Card, CardHeader, CardTabs, CopyButton, Field, IconButton, Input, Meter, Mono, Select, buttonClass, type CardTabItem } from "../ui";
import { useConsole } from "../../../console/ConsoleProvider";
import {
  endpointOf,
  endpointPendingHint,
  formatCpu,
  formatGB,
  formatRateBytes,
  instanceHoldsCompute,
  parseNumericQuantity,
  phaseOf,
  relativeTime,
  resourceOf,
} from "../../../console/lib/format";
import {
  DEFAULT_GAME_COVER,
  compileAppConfig,
  compressCoverImageFile,
  defaultAppConfigValues,
  normalizeConfigFieldValue,
  resolveRichApp,
  resolveServerArtifact,
} from "../../../console/lib/presets";
import type { AppItem, InstanceItem, NodeItem } from "../../../console/lib/types";
import { patchUrlParams, readUrlParam } from "../../../console/lib/urlState";
import { hostOf, portsOf, useServerActions } from "./api";
import { GameConfigEditor } from "./GameConfigEditor";
import {
  INSTANCE_APP_CONFIG_ANNOTATION,
  INSTANCE_APP_VERSION_ANNOTATION,
  INSTANCE_COVER_ANNOTATION,
  INSTANCE_RESTART_REQUESTED_AT_ANNOTATION,
  addonBindingMeta,
  gameOf,
} from "./shared";
import { getWebLocale, useWebI18n, trfWeb } from "@/app/lib/i18n";

function InfoList({ rows }: { rows: Array<[string, ReactNode]> }) {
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

function formatTime(iso?: string) {
  if (!iso) return "—";
  const d = new Date(iso);
  return trfWeb("{dt}（{rel}）", {
    dt: d.toLocaleString(getWebLocale() === "en" ? "en-US" : "zh-CN", { hour12: false }),
    rel: relativeTime(iso),
  });
}

export function PortsTable({
  inst,
  nodes,
  onRemovePort,
  busy,
}: {
  inst: InstanceItem;
  nodes: NodeItem[];
  onRemovePort?: (targetPort: number, protocol: string) => void;
  busy?: boolean;
}) {
  const { t, tf } = useWebI18n();
  const { apps, exposures } = useConsole();
  const host = hostOf(inst, nodes, exposures);
  const ports = portsOf(inst, apps, exposures);
  const stopped = phaseOf(inst) === "Stopped";
  const pendingLabel = endpointPendingHint(inst, nodes, exposures);
  if (!ports.length) return <p className="px-6 py-6 text-sm text-[#8A90A6]">{t("未配置对外开放端口。")}</p>;
  return (
    <>
      {/* Mobile Uniform 2-Row Port Cards */}
      <div className="divide-y divide-[#EEF0F7] md:hidden">
        {ports.map((p, idx) => {
          const addr = host && p.publishedPort ? `${host}:${p.publishedPort}` : "";
          const proto = (p.protocol || "TCP").toUpperCase();
          return (
            <div key={`${p.name}-${p.targetPort}-${proto}`} className="space-y-1.5 px-4 py-3.5">
              <div className="flex h-7 items-center justify-between gap-2">
                <div className="flex min-w-0 items-center gap-1.5">
                  <span className="truncate text-sm font-medium text-[#14161F]">{p.name || "—"}</span>
                  {idx === 0 && ports.length > 1 && <Badge tone="neutral" className="shrink-0">{t("主端口")}</Badge>}
                  <span className="shrink-0 rounded bg-[#F1F3FB] px-1.5 py-0.5 font-mono text-[11px] text-[#5B6075]">
                    {proto}
                  </span>
                </div>
                <div className="flex shrink-0 items-center gap-1 text-xs">
                  <Mono className="text-[#3D4258]">{p.targetPort}</Mono>
                  <span className="text-[#8A90A6]">→</span>
                  {p.publishedPort ? (
                    <Mono className="font-semibold text-[#14161F]">{p.publishedPort}</Mono>
                  ) : (
                    <span className="text-[#8A90A6]">{stopped ? t("动态") : t("分配中")}</span>
                  )}
                  {onRemovePort && ports.length > 1 && idx > 0 && (
                    <IconButton
                      label={tf("删除端口 {targetPort}", { targetPort: p.targetPort })}
                      disabled={busy}
                      onClick={() => onRemovePort(p.targetPort, proto)}
                      className="ml-1 h-7 w-7 bg-transparent hover:bg-[#FEF3F2] hover:text-[#D92D20]"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </IconButton>
                  )}
                </div>
              </div>
              <div className="flex h-7 items-center justify-between gap-2 text-xs">
                {addr ? (
                  <>
                    <Mono className="min-w-0 truncate text-[#5B6075]">{addr}</Mono>
                    <CopyButton text={addr} label={t("复制连接地址")} />
                  </>
                ) : (
                  <span className="truncate text-[#8A90A6]">{pendingLabel}</span>
                )}
              </div>
            </div>
          );
        })}
      </div>

      {/* Desktop 5-Column Port Table */}
      <div tabIndex={0} role="region" aria-label={t("端口映射列表")} className="hidden overflow-x-auto md:block">
        <table className="w-full min-w-[560px] text-left text-sm">
        <thead>
          <tr className="border-b border-[#EEF0F7] text-[13px] text-[#8A90A6]">
            <th scope="col" className="px-6 py-3.5 font-medium">{t("名称")}</th>
            <th scope="col" className="px-4 py-3.5 font-medium">{t("协议")}</th>
            <th scope="col" className="px-4 py-3.5 font-medium">{t("端口映射")}</th>
            <th scope="col" className="px-6 py-3.5 font-medium">{t("连接地址")}</th>
            {onRemovePort && ports.length > 1 && <th scope="col" className="w-16 px-6 py-3.5 text-right font-medium" />}
          </tr>
        </thead>
        <tbody>
          {ports.map((p, idx) => {
            const addr = host && p.publishedPort ? `${host}:${p.publishedPort}` : "";
            const proto = (p.protocol || "TCP").toUpperCase();
            return (
              <tr key={`${p.name}-${p.targetPort}-${proto}`} className="border-b border-[#EEF0F7] last:border-0">
                <td className="px-6 py-4 text-[#14161F]">
                  <span className="inline-flex items-center gap-2">
                    <span>{p.name || "—"}</span>
                    {idx === 0 && ports.length > 1 && <Badge tone="neutral">{t("主连接端口")}</Badge>}
                  </span>
                </td>
                <td className="px-4 py-4 text-[#5B6075]">{proto}</td>
                <td className="px-4 py-4">
                  <span className="inline-flex items-center gap-1.5">
                    <Mono>{p.targetPort}</Mono>
                    <span className="text-[#8A90A6]">→</span>
                    {p.publishedPort ? (
                      <Mono>{p.publishedPort}</Mono>
                    ) : (
                      <span className="text-[#8A90A6]">{stopped ? t("动态分配") : t("分配中")}</span>
                    )}
                  </span>
                </td>
                <td className="px-6 py-4">
                  {addr ? (
                    <span className="inline-flex items-center gap-0.5">
                      <Mono>{addr}</Mono>
                      <CopyButton text={addr} label={t("复制连接地址")} />
                    </span>
                  ) : (
                    <span className="text-[#8A90A6]">{pendingLabel}</span>
                  )}
                </td>
                {onRemovePort && ports.length > 1 && (
                  <td className="px-6 py-4 text-right">
                    {idx > 0 && (
                      <IconButton
                        label={tf("删除端口 {targetPort}", { targetPort: p.targetPort })}
                        disabled={busy}
                        onClick={() => onRemovePort(p.targetPort, proto)}
                        className="bg-transparent hover:bg-[#FEF3F2] hover:text-[#D92D20]"
                      >
                        <Trash2 className="h-4 w-4" />
                      </IconButton>
                    )}
                  </td>
                )}
              </tr>
            );
          })}
        </tbody>
      </table>
      </div>
    </>
  );
}

export function formatBytesCompact(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 MB";
  const gb = bytes / (1024 * 1024 * 1024);
  if (gb >= 0.1) return `${gb.toFixed(2)} GB`;
  const mb = bytes / (1024 * 1024);
  if (mb >= 1) return `${mb.toFixed(1)} MB`;
  const kb = bytes / 1024;
  return `${Math.max(1, Math.round(kb))} KB`;
}

function SpecTiles({ inst }: { inst: InstanceItem }) {
  const { t: tr, tf } = useWebI18n();
  const running = phaseOf(inst) === "Running";
  const usage = inst.status?.usage;

  const cpuLimitCores = Math.max(0.1, parseNumericQuantity(resourceOf(inst, "cpu")) || 2);
  const memLimitGB = Math.max(0.1, parseNumericQuantity(resourceOf(inst, "memory")) || 4);
  const diskLimitGB = Math.max(1, parseNumericQuantity(resourceOf(inst, "storage")) || 20);

  const memLimitBytes = memLimitGB * 1024 * 1024 * 1024;
  const diskLimitBytes = diskLimitGB * 1024 * 1024 * 1024;

  const cpuUsedCores =
    usage?.cpuMillicores !== undefined && usage.cpuMillicores > 0
      ? usage.cpuMillicores / 1000
      : 0;
  const memUsedBytes =
    usage?.memoryBytes !== undefined && usage.memoryBytes > 0
      ? usage.memoryBytes
      : 0;
  const diskUsedBytes =
    usage?.storageBytes !== undefined && usage.storageBytes > 0
      ? usage.storageBytes
      : 0;

  const cpuPct =
    running && cpuUsedCores > 0
      ? Math.min(100, Math.max(1, Math.round((cpuUsedCores / cpuLimitCores) * 100)))
      : 0;
  const memPct =
    running && memUsedBytes > 0
      ? Math.min(100, Math.max(1, Math.round((memUsedBytes / memLimitBytes) * 100)))
      : 0;
  const diskPct =
    diskUsedBytes > 0
      ? Math.min(100, Math.max(1, Math.round((diskUsedBytes / diskLimitBytes) * 100)))
      : 0;
  const rxRate = running ? (usage?.networkRxBytesPerSec ?? 0) : 0;
  const txRate = running ? (usage?.networkTxBytesPerSec ?? 0) : 0;

  const tiles = [
    {
      label: tr("CPU 负载"),
      usedText: running ? tf("{toFixed} 核", { toFixed: cpuUsedCores.toFixed(2) }) : tr("0 核"),
      limitText: formatCpu(resourceOf(inst, "cpu")),
      pct: cpuPct,
    },
    {
      label: tr("内存占用"),
      usedText: running ? formatBytesCompact(memUsedBytes) : "0 MB",
      limitText: formatGB(resourceOf(inst, "memory")),
      pct: memPct,
    },
    {
      label: tr("存储空间"),
      usedText: formatBytesCompact(diskUsedBytes),
      limitText: formatGB(resourceOf(inst, "storage")),
      pct: diskPct,
    },
  ];

  return (
    <div className="grid grid-cols-1 divide-y divide-[#EEF0F7] border-b border-[#EEF0F7] sm:grid-cols-2 sm:divide-y-0 lg:grid-cols-4 lg:divide-x">
      {tiles.map((t) => (
        <div key={t.label} className="px-6 py-4">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[13px] font-medium text-[#5B6075]">{t.label}</span>
            <span className="font-mono text-xs font-medium tabular-nums text-[#5B6075]">{t.pct}%</span>
          </div>

          <div className="mt-2 flex items-baseline gap-1.5 tabular-nums">
            <span className="text-xl font-semibold text-[#14161F]">{t.usedText}</span>
            <span className="text-xs text-[#8A90A6]">/ {t.limitText}</span>
          </div>

          <Meter label={t.label} used={t.pct} max={100} hideHeader barClassName="mt-3" />
        </div>
      ))}

      <div className="px-6 py-4">
        <div className="flex items-center justify-between gap-2">
          <span className="text-[13px] font-medium text-[#5B6075]">{tr("网络速率")}</span>
          <span className="text-xs font-medium text-[#5B6075]">{running ? tr("实时") : tr("离线")}</span>
        </div>

        <div className="mt-2 flex items-baseline gap-1.5 tabular-nums">
          <span className="text-xl font-semibold text-[#14161F]">↓ {formatRateBytes(rxRate)}</span>
          <span className="text-xs text-[#8A90A6]">{tr("/ 下行")}</span>
        </div>

        <div className="mt-2.5 flex items-center justify-between gap-2 text-xs tabular-nums">
          <span className="text-[#8A90A6]">{tr("上行速率")}</span>
          <span className="font-mono text-[#5B6075]">↑ {formatRateBytes(txRate)}</span>
        </div>
      </div>
    </div>
  );
}

export function OverviewTab({ inst, nodes }: { inst: InstanceItem; nodes: NodeItem[] }) {
  const { t, tf } = useWebI18n();
  const { apps, exposures } = useConsole();
  const endpoint = endpointOf(inst, nodes, apps, exposures);
  const host = hostOf(inst, nodes, exposures);
  const ports = portsOf(inst, apps, exposures);
  const pendingHint = endpointPendingHint(inst, nodes, exposures);
  const appVersion =
    inst.spec.serverArtifact?.version ||
    inst.metadata.annotations?.[INSTANCE_APP_VERSION_ANNOTATION] ||
    "";

  const connectionNode: ReactNode =
    ports.length > 1 ? (
      <div className="space-y-1.5">
        {ports.map((p, idx) => {
          const proto = (p.protocol || "TCP").toUpperCase();
          const addr = host && p.publishedPort ? `${host}:${p.publishedPort}` : "";
          return (
            <div key={`${p.name}-${p.targetPort}-${proto}`} className="flex flex-wrap items-center gap-2">
              <span className="text-xs text-[#8A90A6]">
                {p.name || (idx === 0 ? t("主端口") : tf("端口 {v0}", { v0: idx + 1 }))} ({proto})
              </span>
              {addr ? (
                <span className="inline-flex items-center gap-0.5">
                  <Mono>{addr}</Mono>
                  <CopyButton text={addr} label={tf("复制 {v0}地址", { v0: p.name || t("连接") })} />
                </span>
              ) : (
                <span className="text-xs text-[#8A90A6]">{pendingHint}</span>
              )}
            </div>
          );
        })}
      </div>
    ) : endpoint ? (
      <span className="inline-flex items-center gap-0.5">
        <Mono>{endpoint}</Mono>
        <CopyButton text={endpoint} label={t("复制连接地址")} />
      </span>
    ) : (
      <span className="text-[#8A90A6]">{pendingHint}</span>
    );

  return (
    <Card>
      <SpecTiles inst={inst} />
      <CardHeader title={t("基本信息")} />
      <InfoList
        rows={[
          [t("游戏应用"), gameOf(inst, apps).title],
          [t("连接地址"), connectionNode],
          ...(appVersion ? ([[t("游戏版本"), <Mono key="ver">{appVersion}</Mono>]] as Array<[string, ReactNode]>) : []),
          [t("创建时间"), formatTime(inst.metadata.creationTimestamp)],
        ]}
      />
    </Card>
  );
}

export function NetworkTab({
  inst,
  nodes,
}: {
  inst: InstanceItem;
  nodes: NodeItem[];
  readOnly?: boolean;
}) {
  const { t } = useWebI18n();
  return (
    <Card>
      <CardHeader title={t("连接端口")} />
      <PortsTable inst={inst} nodes={nodes} />
    </Card>
  );
}

export function SettingsTab({
  inst,
  onDelete,
  readOnly,
}: {
  inst: InstanceItem;
  onDelete?: () => void;
  readOnly?: boolean;
}) {
  const { t, tf } = useWebI18n();
  const { quota, apps, toast } = useConsole();
  const { busy, updateSpec } = useServerActions();
  const isUpdating = busy[inst.metadata.name] === "update";

  const game = useMemo(() => gameOf(inst, apps), [apps, inst]);
  const matchedApp: AppItem | undefined = useMemo(() => {
    const presetId = inst.metadata.labels?.["gamepanel.io/preset"] || game.id;
    return resolveRichApp(presetId, apps);
  }, [apps, game.id, inst]);

  const searchParams = useSearchParams();
  const hasGameSchema = (matchedApp?.configSchema?.length || 0) > 0;
  const canDelete = !readOnly && Boolean(onDelete);
  const defaultSubTab: "game" | "container" = hasGameSchema ? "game" : "container";
  const sectionParam = readUrlParam("section") ?? searchParams.get("section");
  const [subTab, setSubTab] = useState<"game" | "container" | "cover" | "danger">(
    sectionParam === "container" || sectionParam === "cover"
      ? sectionParam
      : sectionParam === "danger" && canDelete
        ? "danger"
        : defaultSubTab,
  );

  const changeSubTab = (next: "game" | "container" | "cover" | "danger") => {
    setSubTab(next);
    patchUrlParams({
      section: next === defaultSubTab ? null : next,
      ...(next !== "game" ? { view: null, scope: null } : {}),
    });
  };

  useEffect(() => {
    const syncFromUrl = () => {
      const liveSection = readUrlParam("section") ?? searchParams.get("section");
      if (liveSection === "container") setSubTab("container");
      else if (liveSection === "cover") setSubTab("cover");
      else if (liveSection === "danger" && canDelete) setSubTab("danger");
      else if (liveSection === "game" && hasGameSchema) setSubTab("game");
    };
    syncFromUrl();
    window.addEventListener("popstate", syncFromUrl);
    return () => window.removeEventListener("popstate", syncFromUrl);
  }, [searchParams, canDelete, hasGameSchema]);

  useEffect(() => {
    if (!hasGameSchema && subTab === "game") {
      setSubTab("container");
    } else if (!canDelete && subTab === "danger") {
      setSubTab(hasGameSchema ? "game" : "container");
    }
  }, [hasGameSchema, canDelete, subTab]);

  const parseInitialGameValues = (item: InstanceItem, app?: AppItem): Record<string, string> => {
    if (!app) return {};
    const defaults = defaultAppConfigValues(app);
    const rawEnv = item.spec.env as unknown;
    const envRecord: Record<string, string> = Array.isArray(rawEnv)
      ? Object.fromEntries((rawEnv as Array<{ name: string; value: string }>).map((e) => [e.name, e.value]))
      : ((rawEnv as Record<string, string>) || {});

    let saved: Record<string, string> = {};
    const rawSaved = item.metadata.annotations?.[INSTANCE_APP_CONFIG_ANNOTATION];
    if (rawSaved) {
      try {
        saved = JSON.parse(rawSaved);
      } catch {
        /* ignore */
      }
    }
    const merged: Record<string, string> = { ...defaults, ...saved };
    for (const f of app.configSchema || []) {
      if (f.envKey && envRecord[f.envKey] !== undefined && saved[f.name] === undefined) {
        merged[f.name] = normalizeConfigFieldValue(f, envRecord[f.envKey]);
      } else if (merged[f.name] !== undefined) {
        merged[f.name] = normalizeConfigFieldValue(f, merged[f.name]);
      }
    }
    return merged;
  };

  const initialGameValues = useMemo(() => parseInitialGameValues(inst, matchedApp), [inst, matchedApp]);
  const initialAppVersion =
    inst.metadata.annotations?.[INSTANCE_APP_VERSION_ANNOTATION] ||
    matchedApp?.recommendedVersion ||
    matchedApp?.versions?.[0] ||
    "";

  const [gameValues, setGameValues] = useState<Record<string, string>>(initialGameValues);
  const [appVersion, setAppVersion] = useState<string>(initialAppVersion);

  const parseEnvEntries = (raw: unknown): Array<{ key: string; value: string }> => {
    if (Array.isArray(raw)) {
      return (raw as Array<{ name: string; value: string }>).map((x) => ({ key: x.name, value: x.value }));
    }
    return Object.entries((raw as Record<string, string>) || {}).map(([key, value]) => ({ key, value }));
  };

  const initialCpu = String(Math.max(1, parseNumericQuantity(resourceOf(inst, "cpu")) || 2));
  const initialMem = String(Math.max(1, parseNumericQuantity(resourceOf(inst, "memory")) || 4));
  const initialDisk = String(Math.max(5, parseNumericQuantity(resourceOf(inst, "storage")) || 20));
  const initialEnv = parseEnvEntries(inst.spec.env);
  const initialCover = inst.metadata.annotations?.[INSTANCE_COVER_ANNOTATION]?.trim() || "";

  const [cpuCores, setCpuCores] = useState(initialCpu);
  const [memGB, setMemGB] = useState(initialMem);
  const [diskGB, setDiskGB] = useState(initialDisk);
  const [customCover, setCustomCover] = useState<string>(initialCover);

  useEffect(() => {
    setCpuCores(String(Math.max(1, parseNumericQuantity(resourceOf(inst, "cpu")) || 2)));
    setMemGB(String(Math.max(1, parseNumericQuantity(resourceOf(inst, "memory")) || 4)));
    setDiskGB(String(Math.max(5, parseNumericQuantity(resourceOf(inst, "storage")) || 20)));
    setCustomCover(inst.metadata.annotations?.[INSTANCE_COVER_ANNOTATION]?.trim() || "");
    setGameValues(parseInitialGameValues(inst, matchedApp));
    setAppVersion(
      inst.metadata.annotations?.[INSTANCE_APP_VERSION_ANNOTATION] ||
        matchedApp?.recommendedVersion ||
        matchedApp?.versions?.[0] ||
        "",
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [inst.metadata.name, inst.metadata.generation, inst.metadata.resourceVersion, matchedApp?.metadata.name]);

  const curCpuNum = Math.max(1, parseNumericQuantity(resourceOf(inst, "cpu")) || 2);
  const curMemNum = Math.max(1, parseNumericQuantity(resourceOf(inst, "memory")) || 4);
  const curDiskNum = Math.max(5, parseNumericQuantity(resourceOf(inst, "storage")) || 20);
  const holdsCompute = instanceHoldsCompute(inst);
  const maxCpuAllowed = quota.cpu.unlimited
    ? Number.POSITIVE_INFINITY
    : holdsCompute
      ? Math.max(curCpuNum, quota.cpu.max - quota.cpu.used + curCpuNum)
      : Math.max(curCpuNum, quota.cpu.max);
  const maxMemAllowed = quota.memory.unlimited
    ? Number.POSITIVE_INFINITY
    : holdsCompute
      ? Math.max(curMemNum, quota.memory.max - quota.memory.used + curMemNum)
      : Math.max(curMemNum, quota.memory.max);
  const maxDiskAllowed = quota.storage.unlimited
    ? Number.POSITIVE_INFINITY
    : Math.max(curDiskNum, quota.storage.max - quota.storage.used + curDiskNum);

  const cpuError =
    !quota.cpu.unlimited && Number(cpuCores) > maxCpuAllowed
      ? holdsCompute
        ? tf("超出当前可用 CPU 配额（最多可用 {maxCpuAllowed} 核）", { maxCpuAllowed })
        : tf("超出工作区单服 CPU 上限（最大 {maxCpuAllowed} 核）", { maxCpuAllowed })
      : undefined;
  const memError =
    !quota.memory.unlimited && Number(memGB) > maxMemAllowed
      ? holdsCompute
        ? tf("超出当前可用内存配额（最多可用 {maxMemAllowed} GB）", { maxMemAllowed })
        : tf("超出工作区单服内存上限（最大 {maxMemAllowed} GB）", { maxMemAllowed })
      : undefined;
  const diskError =
    !quota.storage.unlimited && Number(diskGB) > maxDiskAllowed
      ? tf("超出剩余存储配额（最多可用 {maxDiskAllowed} GB）", { maxDiskAllowed })
      : undefined;
  const quotaExceeded = !!(cpuError || memError || diskError);

  const gameDirty =
    hasGameSchema &&
    (JSON.stringify(gameValues) !== JSON.stringify(initialGameValues) || appVersion !== initialAppVersion);
  const bindingMeta = matchedApp?.addonBinding ? addonBindingMeta(matchedApp.addonBinding) : null;
  const addonVersionChangeCount =
    appVersion !== initialAppVersion && bindingMeta && !bindingMeta.isSteam
      ? (inst.spec.addons?.length || 0)
      : 0;

  const coverDirty = customCover.trim() !== initialCover;
  const dirty =
    gameDirty ||
    coverDirty ||
    cpuCores !== initialCpu ||
    memGB !== initialMem ||
    diskGB !== initialDisk;

  function handleDiscardSettings() {
    setCpuCores(initialCpu);
    setMemGB(initialMem);
    setDiskGB(initialDisk);
    setCustomCover(initialCover);
    setGameValues(initialGameValues);
    setAppVersion(initialAppVersion);
  }

  async function handleSaveSettings(e?: FormEvent) {
    e?.preventDefault();
    if (!dirty || isUpdating || quotaExceeded) return;
    const envMap: Record<string, string> = {};
    for (const r of initialEnv) {
      const k = r.key.trim();
      if (k) envMap[k] = r.value;
    }
    if (memGB !== initialMem && envMap.MEMORY !== undefined) {
      const heapMB = Math.max(512, Math.round((Number(memGB) || 2) * 1024 * 0.75));
      envMap.MEMORY = `${heapMB}M`;
    }

    const compiled =
      matchedApp && hasGameSchema ? compileAppConfig(matchedApp, appVersion, gameValues, envMap) : null;
    const finalEnv = compiled ? compiled.env : envMap;
    let finalFiles = inst.spec.files;
    if (compiled && compiled.files.length > 0) {
      const renderedPaths = new Set(compiled.files.map((f) => f.path));
      const preservedCustom = (inst.spec.files || []).filter((f) => !renderedPaths.has(f.path));
      finalFiles = [...compiled.files, ...preservedCustom];
    }
    const finalImage =
      compiled && appVersion !== initialAppVersion ? compiled.image : inst.spec.image;
    const nextServerArtifact =
      matchedApp?.serverBinding && appVersion
        ? resolveServerArtifact(matchedApp, appVersion)
        : inst.spec.serverArtifact;

    const cpuVal = `${Math.max(1, Number(cpuCores) || 2)}`;
    const memVal = `${Math.max(1, Number(memGB) || 4)}Gi`;
    const diskVal = `${Math.max(5, Number(diskGB) || 20)}Gi`;

    const onlyCoverChanged =
      coverDirty &&
      !gameDirty &&
      cpuCores === initialCpu &&
      memGB === initialMem &&
      diskGB === initialDisk;

    const annotationsPatch: Record<string, string> = {};
    if (hasGameSchema) {
      annotationsPatch[INSTANCE_APP_CONFIG_ANNOTATION] = JSON.stringify(gameValues);
      if (appVersion) annotationsPatch[INSTANCE_APP_VERSION_ANNOTATION] = appVersion;
    }
    if (coverDirty) {
      annotationsPatch[INSTANCE_COVER_ANNOTATION] = customCover.trim();
    }
    if (inst.spec.state === "Running" && !onlyCoverChanged) {
      annotationsPatch[INSTANCE_RESTART_REQUESTED_AT_ANNOTATION] = new Date().toISOString();
    }

    await updateSpec(
      inst,
      {
        image: finalImage,
        ...(nextServerArtifact ? { serverArtifact: nextServerArtifact } : {}),
        env: finalEnv,
        ...(finalFiles ? { files: finalFiles } : {}),
        resources: {
          requests: { cpu: cpuVal, memory: memVal, storage: diskVal },
          limits: { cpu: cpuVal, memory: memVal, storage: diskVal },
        },
      },
      addonVersionChangeCount > 0 && bindingMeta
        ? tf("已更新游戏版本至 {appVersion}，请前往「{noun}」页签同步兼容版本", { appVersion, noun: bindingMeta.noun })
        : appVersion !== initialAppVersion
          ? t("已更新游戏版本与参数，服务器正在平滑升级重启")
          : onlyCoverChanged
            ? t("已更新服务器封面")
            : t("已保存配置，服务器正在自动应用新配置"),
      Object.keys(annotationsPatch).length > 0 ? annotationsPatch : undefined,
    );
  }

  type SettingsSubTab = "game" | "container" | "cover" | "danger";
  const settingsTabItems: Array<CardTabItem<SettingsSubTab>> = [
    ...(hasGameSchema ? [{ value: "game" as const, label: t("游戏参数") }] : []),
    { value: "container", label: t("资源规格") },
    { value: "cover", label: t("服务器封面") },
    ...(canDelete ? [{ value: "danger" as const, label: t("危险操作"), danger: true }] : []),
  ];

  return (
    <Card>
      <CardTabs<SettingsSubTab>
        label={t("配置视图")}
        value={subTab}
        onChange={changeSubTab}
        items={settingsTabItems}
        actions={
          !readOnly && subTab !== "danger" && (dirty || isUpdating) ? (
            <>
              <Button
                type="button"
                size="sm"
                variant="ghost"
                disabled={isUpdating}
                onClick={handleDiscardSettings}
              >
                {t("放弃")}
              </Button>
              <Button
                size="sm"
                variant="primary"
                loading={isUpdating}
                disabled={!dirty || isUpdating || quotaExceeded}
                onClick={() => void handleSaveSettings()}
              >
                {t("保存")}
              </Button>
            </>
          ) : undefined
        }
      />
      {hasGameSchema && subTab === "game" && matchedApp ? (
        <div className="space-y-4 px-4 py-4 sm:px-6 sm:py-5">
          {addonVersionChangeCount > 0 && bindingMeta && (
            <div
              role="status"
              className="flex items-center gap-2 rounded-2xl border border-[#FDE6B6] bg-[#FFFBEB] px-4 py-3 text-xs text-[#92400E]"
            >
              <AlertTriangle className="h-4 w-4 shrink-0 text-[#D97706]" aria-hidden />
              <span>
                {t("切换游戏版本至")} <Mono className="font-semibold text-[#92400E]">{appVersion}</Mono> {t("后， 已安装的")} {addonVersionChangeCount} {t("项")}{bindingMeta.noun}{t("可能与新版本不兼容， 保存后请前往「")}{bindingMeta.noun}{t("」页签一键切换适配版本。")}
              </span>
            </div>
          )}
          <GameConfigEditor
            app={matchedApp}
            values={gameValues}
            onChange={setGameValues}
            version={appVersion}
            onVersionChange={setAppVersion}
            addons={inst.spec.addons}
            disabled={readOnly}
          />
        </div>
      ) : subTab === "cover" ? (
        <div className="flex flex-col gap-6 px-6 py-6 sm:flex-row sm:items-center">
          <div className="relative aspect-[16/9] w-full shrink-0 overflow-hidden rounded-xl bg-[#14161F] ring-1 ring-[#14161F]/10 sm:w-56">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={customCover.trim() || game.defaultCover}
              onError={(e) => {
                if (!e.currentTarget.src.endsWith(DEFAULT_GAME_COVER)) {
                  e.currentTarget.src = DEFAULT_GAME_COVER;
                }
              }}
              alt=""
              className="h-full w-full object-cover"
            />
          </div>
          <div className="min-w-0 flex-1 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="text-sm font-semibold text-[#14161F]">{t("自定义服务器封面")}</div>
              {!readOnly && (
                <div className="flex items-center gap-2">
                  <label className={buttonClass("secondary", "sm", "cursor-pointer")}>
                    <ImagePlus className="h-3.5 w-3.5" aria-hidden />
                    <span>{t("上传图片")}</span>
                    <input
                      type="file"
                      accept="image/*"
                      className="sr-only"
                      onChange={async (e) => {
                        const file = e.target.files?.[0];
                        e.target.value = "";
                        if (!file) return;
                        try {
                          const dataUrl = await compressCoverImageFile(file);
                          setCustomCover(dataUrl);
                          toast("success", t("已载入新封面，点击右上角「保存」生效"));
                        } catch (err) {
                          toast("error", err instanceof Error ? err.message : t("图片处理失败"));
                        }
                      }}
                    />
                  </label>
                  {customCover && (
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      icon={<Undo2 className="h-3.5 w-3.5" />}
                      onClick={() => setCustomCover("")}
                    >
                      {t("恢复默认封面")}
                    </Button>
                  )}
                </div>
              )}
            </div>
            <Input
              disabled={readOnly}
              placeholder={game.defaultCover}
              value={customCover.startsWith("data:image/") ? "" : customCover}
              onChange={(e) => setCustomCover(e.target.value)}
              className="font-mono text-xs"
            />
            {customCover.startsWith("data:image/") && (
              <div className="text-xs text-[#2B3AE8]">{t("已选择本地上传封面，保存后生效")}</div>
            )}
          </div>
        </div>
      ) : subTab === "danger" && canDelete ? (
        <div className="flex flex-wrap items-center justify-between gap-4 px-6 py-6">
          <div className="min-w-0">
            <h3 className="text-base font-semibold text-[#B42318]">{t("删除服务器")}</h3>
            <p className="mt-1 text-sm text-[#5B6075]">{t("删除后世界存档和所有文件都会被清除，且无法恢复。")}</p>
          </div>
          <Button variant="danger" icon={<Trash2 className="h-4 w-4" />} onClick={onDelete}>
            {t("删除服务器")}
          </Button>
        </div>
      ) : (
        <form onSubmit={(e) => void handleSaveSettings(e)} className="px-6 py-5">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <Field label="CPU" htmlFor="cfg-cpu" error={cpuError}>
              <Select id="cfg-cpu" disabled={readOnly} value={cpuCores} onChange={(e) => setCpuCores(e.target.value)}>
                {[1, 2, 4, 8].map((v) => {
                  const over = v > maxCpuAllowed;
                  return (
                    <option key={v} value={String(v)} disabled={over}>
                      {v} {t("核")}{over ? t("（超出剩余配额）") : ""}
                    </option>
                  );
                })}
              </Select>
            </Field>
            <Field label={t("内存")} htmlFor="cfg-mem" error={memError}>
              <Select
                id="cfg-mem"
                disabled={readOnly}
                value={memGB}
                onChange={(e) => setMemGB(e.target.value)}
              >
                {[2, 4, 8, 16].map((v) => {
                  const over = v > maxMemAllowed;
                  return (
                    <option key={v} value={String(v)} disabled={over}>
                      {v} GB{over ? t("（超出剩余配额）") : ""}
                    </option>
                  );
                })}
              </Select>
            </Field>
            <Field label={t("存储")} htmlFor="cfg-disk" error={diskError}>
              <Select id="cfg-disk" disabled={readOnly} value={diskGB} onChange={(e) => setDiskGB(e.target.value)}>
                {[10, 20, 40, 80].map((v) => {
                  const over = v > maxDiskAllowed;
                  return (
                    <option key={v} value={String(v)} disabled={over}>
                      {v} GB{over ? t("（超出剩余配额）") : ""}
                    </option>
                  );
                })}
              </Select>
            </Field>
          </div>
        </form>
      )}
    </Card>
  );
}
