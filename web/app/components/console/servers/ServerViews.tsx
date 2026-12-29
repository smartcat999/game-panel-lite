"use client";

import Link from "next/link";
import { Cpu, MemoryStick, Play, Plus, Square, SquareTerminal, Trash2 } from "lucide-react";
import { Card, CopyButton, IconButton, Meter, Mono, Skeleton, StatusPill, focusRing } from "../ui";
import { useConsole } from "../../../console/ConsoleProvider";
import { phaseOf, resourceOf, endpointOf, endpointPendingHint, formatCpu, formatGB, parseNumericQuantity } from "../../../console/lib/format";
import { DEFAULT_GAME_COVER } from "../../../console/lib/presets";
import { tenantRoute, tenantServerRoute } from "../../../console/lib/routes";
import type { InstanceItem, NodeItem } from "../../../console/lib/types";
import type { ServerBusy } from "./api";
import { formatBytesCompact } from "./InfoTabs";
import { gameOf, IconLink, MoreMenu } from "./shared";
import { useWebI18n } from "@/app/lib/i18n";

const cx = (...c: Array<string | false | null | undefined>) => c.filter(Boolean).join(" ");

export interface ServerRowProps {
  inst: InstanceItem;
  nodes: NodeItem[];
  busy?: ServerBusy;
  onToggle?: (inst: InstanceItem) => void;
  onDelete?: (inst: InstanceItem) => void;
}

export const serverHref = (tenant: string, name: string) => tenantServerRoute(tenant, name);

function Address({ inst, nodes }: { inst: InstanceItem; nodes: NodeItem[] }) {
  const { t } = useWebI18n();
  const { apps, exposures } = useConsole();
  const ep = endpointOf(inst, nodes, apps, exposures);
  if (!ep) {
    return <span className="text-sm text-[#8A90A6]">{endpointPendingHint(inst, nodes, exposures)}</span>;
  }
  return (
    <span className="inline-flex min-w-0 items-center gap-0.5">
      <Mono className="truncate text-[#14161F]">{ep}</Mono>
      <CopyButton text={ep} label={t("复制连接地址")} />
    </span>
  );
}

function LiveSpecMeters({ inst }: { inst: InstanceItem }) {
  const { t } = useWebI18n();
  const running = phaseOf(inst) === "Running";
  const usage = inst.status?.usage;

  const cpuLimitCores = Math.max(0.1, parseNumericQuantity(resourceOf(inst, "cpu")) || 2);
  const memLimitGB = Math.max(0.1, parseNumericQuantity(resourceOf(inst, "memory")) || 4);
  const memLimitBytes = memLimitGB * 1024 * 1024 * 1024;

  const cpuUsedCores =
    usage?.cpuMillicores !== undefined && usage.cpuMillicores > 0
      ? usage.cpuMillicores / 1000
      : 0;
  const memUsedBytes =
    usage?.memoryBytes !== undefined && usage.memoryBytes > 0
      ? usage.memoryBytes
      : 0;

  const cpuPct =
    running && cpuUsedCores > 0
      ? Math.min(100, Math.max(1, Math.round((cpuUsedCores / cpuLimitCores) * 100)))
      : 0;
  const memPct =
    running && memUsedBytes > 0
      ? Math.min(100, Math.max(1, Math.round((memUsedBytes / memLimitBytes) * 100)))
      : 0;

  const items = [
    {
      key: "cpu",
      icon: <Cpu className="h-3.5 w-3.5 shrink-0 text-[#8A90A6]" aria-hidden />,
      used: running ? `${cpuUsedCores.toFixed(2)}` : "0",
      limit: formatCpu(resourceOf(inst, "cpu")),
      pct: cpuPct,
    },
    {
      key: "mem",
      icon: <MemoryStick className="h-3.5 w-3.5 shrink-0 text-[#8A90A6]" aria-hidden />,
      used: running ? formatBytesCompact(memUsedBytes) : "0 MB",
      limit: formatGB(resourceOf(inst, "memory")),
      pct: memPct,
    },
  ];

  return (
    <div className="grid grid-cols-1 gap-2.5 pt-0.5 sm:grid-cols-2 sm:gap-3.5">
      {items.map((it) => (
        <Meter
          key={it.key}
          label={it.key === "cpu" ? t("CPU 使用率") : t("内存使用率")}
          used={it.pct}
          max={100}
          className="min-w-0"
          barClassName="mt-1.5"
          headerLeft={
            <span className="inline-flex min-w-0 items-center gap-1 whitespace-nowrap truncate text-[12px]">
              {it.icon}
              <span className="truncate font-medium tabular-nums text-[#14161F]">{it.used}</span>
            </span>
          }
          headerRight={<span className="shrink-0 whitespace-nowrap text-[11px] tabular-nums text-[#8A90A6]">/ {it.limit}</span>}
        />
      ))}
    </div>
  );
}

function ToggleButton({
  inst,
  busy,
  onToggle,
}: {
  inst: InstanceItem;
  busy?: ServerBusy;
  onToggle: (inst: InstanceItem) => void;
}) {
  const { t } = useWebI18n();
  const stopped = inst.spec.state === "Stopped";
  const working = !!busy;
  return (
    <IconButton
      label={stopped ? t("启动") : t("停止")}
      disabled={working}
      onClick={() => onToggle(inst)}
      className={stopped ? "bg-[#EEF1FF] text-[#2B3AE8]" : undefined}
    >
      {working ? (
        <span className="h-3.5 w-3.5 animate-spin rounded-full border-2 border-current border-t-transparent" />
      ) : stopped ? (
        <Play className="h-4 w-4" />
      ) : (
        <Square className="h-3.5 w-3.5" />
      )}
    </IconButton>
  );
}

export function ServerCard({ inst, nodes, busy, onToggle, onDelete }: ServerRowProps) {
  const { t } = useWebI18n();
  const { apps, tenant } = useConsole();
  const game = gameOf(inst, apps);
  const name = inst.metadata.name;
  const href = serverHref(inst.metadata.tenant || tenant, name);
  return (
    <Card className="group flex flex-col transition-[transform,box-shadow,border-color] duration-200 hover:-translate-y-0.5 hover:border-[#D5DAEE] hover:shadow-[0_20px_40px_-24px_rgba(43,58,232,0.45)]">
      <Link href={href} className={cx("relative block overflow-hidden rounded-t-[15px]", focusRing)} tabIndex={-1}>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src={game.cover}
          onError={(e) => {
            if (!e.currentTarget.src.endsWith(DEFAULT_GAME_COVER)) {
              e.currentTarget.src = DEFAULT_GAME_COVER;
            }
          }}
          alt=""
          className="aspect-[16/9] w-full object-cover transition-transform duration-300 ease-out group-hover:scale-[1.025]"
          loading="lazy"
        />
        <span className="absolute bottom-3 left-3 rounded-md bg-white/92 px-2 py-0.5 text-xs font-medium text-[#14161F] backdrop-blur">
          {game.title}
        </span>
      </Link>
      <div className="flex flex-1 flex-col gap-3 p-4 sm:p-5">
        <div className="flex items-start justify-between gap-3">
          <Link
            href={href}
            className={cx("min-w-0 truncate text-base font-semibold text-[#14161F] hover:text-[#2B3AE8]", focusRing, "rounded")}
          >
            {name}
          </Link>
          <StatusPill phase={phaseOf(inst)} />
        </div>
        <div className="flex min-h-7 items-center">
          <Address inst={inst} nodes={nodes} />
        </div>
        <LiveSpecMeters inst={inst} />
        <div className="mt-auto flex items-center gap-2 pt-2">
          {onToggle && <ToggleButton inst={inst} busy={busy} onToggle={onToggle} />}
          <IconLink href={`${href}?tab=console`} label={t("打开控制台")}>
            <SquareTerminal className="h-4 w-4" />
          </IconLink>
          {onDelete && (
            <div className="ml-auto">
              <MoreMenu
                items={[
                  {
                    label: t("删除服务器"),
                    danger: true,
                    icon: <Trash2 className="h-4 w-4" />,
                    onSelect: () => onDelete(inst),
                  },
                ]}
              />
            </div>
          )}
        </div>
      </div>
    </Card>
  );
}

export function NewServerCard() {
  const { t } = useWebI18n();
  const { tenant } = useConsole();
  return (
    <Link
      href={tenantRoute(tenant, "/new")}
      className={cx(
        "flex min-h-[84px] flex-row items-center justify-center gap-3 rounded-2xl border-2 border-dashed border-[#D5DAEE] bg-white/50 py-5 text-[#5B6075] transition-colors hover:border-[#2B3AE8] hover:bg-white hover:text-[#2B3AE8] sm:min-h-[280px] sm:flex-col",
        focusRing,
      )}
    >
      <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#EEF1FF] text-[#2B3AE8]">
        <Plus className="h-5 w-5" />
      </span>
      <span className="text-[15px] font-medium">{t("新建服务器")}</span>
    </Link>
  );
}

export function ServerCardSkeleton() {
  return (
    <Card>
      <Skeleton className="aspect-[16/9] w-full rounded-b-none rounded-t-[15px]" />
      <div className="space-y-3 p-5">
        <Skeleton className="h-5 w-2/3" />
        <Skeleton className="h-4 w-1/2" />
        <Skeleton className="h-4 w-1/3" />
        <div className="flex gap-2 pt-2">
          <Skeleton className="h-9 w-9 rounded-lg" />
          <Skeleton className="h-9 w-9 rounded-lg" />
        </div>
      </div>
    </Card>
  );
}

export function ServerTable({
  items,
  nodes,
  busy,
  onToggle,
  onDelete,
}: {
  items: InstanceItem[];
  nodes: NodeItem[];
  busy: Record<string, ServerBusy | undefined>;
  onToggle?: (inst: InstanceItem) => void;
  onDelete?: (inst: InstanceItem) => void;
}) {
  const { t } = useWebI18n();
  const { apps, tenant } = useConsole();
  return (
    <Card className="overflow-visible">
      {/* Mobile Uniform Compact List Cards */}
      <div className="divide-y divide-[#EEF0F7] md:hidden">
        {items.map((inst) => {
          const name = inst.metadata.name;
          const href = serverHref(inst.metadata.tenant || tenant, name);
          const game = gameOf(inst, apps);
          return (
            <div key={name} className="space-y-2.5 px-4 py-3.5">
              <div className="flex h-8 items-center justify-between gap-2">
                <div className="flex min-w-0 items-center gap-2">
                  <Link
                    href={href}
                    className={cx("truncate font-semibold text-[#14161F] hover:text-[#2B3AE8]", focusRing, "rounded")}
                  >
                    {name}
                  </Link>
                  <StatusPill phase={phaseOf(inst)} />
                </div>
                <div className="flex shrink-0 items-center gap-1.5">
                  {onToggle && <ToggleButton inst={inst} busy={busy[name]} onToggle={onToggle} />}
                  <IconLink href={`${href}?tab=console`} label={t("打开控制台")}>
                    <SquareTerminal className="h-4 w-4" />
                  </IconLink>
                  {onDelete && (
                    <MoreMenu
                      items={[
                        {
                          label: t("删除服务器"),
                          danger: true,
                          icon: <Trash2 className="h-4 w-4" />,
                          onSelect: () => onDelete(inst),
                        },
                      ]}
                    />
                  )}
                </div>
              </div>
              <div className="flex h-6 items-center justify-between gap-2 text-xs">
                <span className="min-w-0 truncate text-[#8A90A6]">{game.title}</span>
                <div className="shrink-0">
                  <Address inst={inst} nodes={nodes} />
                </div>
              </div>
              <LiveSpecMeters inst={inst} />
            </div>
          );
        })}
      </div>

      {/* Desktop 5-Column Server Table */}
      <div className="hidden overflow-x-auto md:block">
        <table className="w-full min-w-[680px] text-left text-sm">
          <thead>
            <tr className="border-b border-[#EEF0F7] text-[13px] text-[#8A90A6]">
              <th className="px-6 py-3.5 font-medium">{t("服务器")}</th>
              <th className="whitespace-nowrap px-4 py-3.5 font-medium">{t("状态")}</th>
              <th className="px-4 py-3.5 font-medium">{t("连接地址")}</th>
              <th className="w-72 min-w-[260px] px-4 py-3.5 font-medium">{t("配置")}</th>
              <th className="px-6 py-3.5 text-right font-medium">{t("操作")}</th>
            </tr>
          </thead>
          <tbody>
            {items.map((inst) => {
              const name = inst.metadata.name;
              const href = serverHref(inst.metadata.tenant || tenant, name);
              const game = gameOf(inst, apps);
              return (
                <tr
                  key={name}
                  className="border-b border-[#EEF0F7] transition-colors last:border-0 hover:bg-[#F6F8FF]"
                >
                  <td className="px-6 py-4">
                    <Link
                      href={href}
                      className={cx("font-semibold text-[#14161F] hover:text-[#2B3AE8]", focusRing, "rounded")}
                    >
                      {name}
                    </Link>
                    <div className="mt-0.5 text-xs text-[#8A90A6]">{game.title}</div>
                  </td>
                  <td className="whitespace-nowrap px-4 py-4">
                    <StatusPill phase={phaseOf(inst)} />
                  </td>
                  <td className="px-4 py-4">
                    <Address inst={inst} nodes={nodes} />
                  </td>
                  <td className="px-4 py-3">
                    <LiveSpecMeters inst={inst} />
                  </td>
                  <td className="px-6 py-4">
                    <div className="flex items-center justify-end gap-2">
                      {onToggle && <ToggleButton inst={inst} busy={busy[name]} onToggle={onToggle} />}
                      <IconLink href={`${href}?tab=console`} label={t("打开控制台")}>
                        <SquareTerminal className="h-4 w-4" />
                      </IconLink>
                      {onDelete && (
                        <MoreMenu
                          items={[
                            {
                              label: t("删除服务器"),
                              danger: true,
                              icon: <Trash2 className="h-4 w-4" />,
                              onSelect: () => onDelete(inst),
                            },
                          ]}
                        />
                      )}
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </Card>
  );
}
