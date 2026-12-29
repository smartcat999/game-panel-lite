"use client";

import { useEffect, useMemo, useState } from "react";
import { LayoutGrid, List, Plus, Search } from "lucide-react";
import { useConsole } from "../../ConsoleProvider";
import { EmptyState, Input, LinkButton, PageHeader, Segmented, Card } from "../../../components/console/ui";
import { phaseOf } from "../../lib/format";
import { tenantRoute } from "../../lib/routes";
import type { InstanceItem } from "../../lib/types";
import { useServerActions } from "../../../components/console/servers/api";
import { DeleteServerDialog, gameOf } from "../../../components/console/servers/shared";
import {
  NewServerCard,
  ServerCard,
  ServerCardSkeleton,
  ServerTable,
} from "../../../components/console/servers/ServerViews";
import { useWebI18n } from "@/app/lib/i18n";

type StatusFilter = "all" | "running" | "stopped";
type ViewMode = "cards" | "table";
const VIEW_KEY = "gp_console_server_view";

const fmt = (n: number) => (Number.isInteger(n) ? String(n) : n.toFixed(1));

export default function ServersPage() {
  const { t, tf } = useWebI18n();
  const { tenant, instances, instancesLoading, nodes, apps, quota, loading, canManageTenant, canOperateInstances } = useConsole();
  const { busy, setState, remove } = useServerActions();

  const [query, setQuery] = useState("");
  const [status, setStatus] = useState<StatusFilter>("all");
  const [view, setView] = useState<ViewMode>("cards");
  const [toDelete, setToDelete] = useState<InstanceItem | null>(null);

  useEffect(() => {
    const saved = localStorage.getItem(VIEW_KEY);
    if (saved === "cards" || saved === "table") setView(saved);
    if (typeof window !== "undefined") {
      const sp = new URLSearchParams(window.location.search);
      const urlStatus = sp.get("status");
      if (urlStatus === "running" || urlStatus === "stopped") setStatus(urlStatus);
      const urlView = sp.get("view");
      if (urlView === "cards" || urlView === "table") setView(urlView);
    }
  }, []);

  const changeStatus = (next: StatusFilter) => {
    setStatus(next);
    if (typeof window === "undefined") return;
    const sp = new URLSearchParams(window.location.search);
    if (next === "all") sp.delete("status");
    else sp.set("status", next);
    const qs = sp.toString();
    window.history.replaceState(
      window.history.state,
      "",
      qs ? `${window.location.pathname}?${qs}` : window.location.pathname,
    );
  };

  const changeView = (v: ViewMode) => {
    setView(v);
    localStorage.setItem(VIEW_KEY, v);
    if (typeof window === "undefined") return;
    const sp = new URLSearchParams(window.location.search);
    if (v === "cards") sp.delete("view");
    else sp.set("view", v);
    const qs = sp.toString();
    window.history.replaceState(
      window.history.state,
      "",
      qs ? `${window.location.pathname}?${qs}` : window.location.pathname,
    );
  };

  const running = instances.filter((i) => phaseOf(i) === "Running").length;

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return instances
      .filter((inst) => {
        if (status === "running" && phaseOf(inst) !== "Running") return false;
        if (status === "stopped" && !(inst.spec.state === "Stopped" || phaseOf(inst) === "Stopped")) return false;
        if (!q) return true;
        const game = gameOf(inst, apps);
        const rawDisplay = apps.find((a) => a.metadata.name === game.id)?.displayName || "";
        return (
          inst.metadata.name.toLowerCase().includes(q) ||
          game.title.toLowerCase().includes(q) ||
          rawDisplay.toLowerCase().includes(q) ||
          (inst.spec.image || "").toLowerCase().includes(q)
        );
      })
      .sort((a, b) => a.metadata.name.localeCompare(b.metadata.name));
  }, [apps, instances, query, status]);

  const onToggle = (inst: InstanceItem) =>
    void setState(inst, inst.spec.state === "Stopped" ? "Running" : "Stopped");

  const confirmDelete = async () => {
    if (!toDelete) return;
    const ok = await remove(toDelete);
    if (ok) setToDelete(null);
  };

  const initialLoading = (loading && apps.length === 0) || (instancesLoading && instances.length === 0);
  const empty = !loading && !instancesLoading && instances.length === 0;

  const description = initialLoading ? (
    t("正在读取服务器列表…")
  ) : (
    <span className="inline-flex flex-wrap items-center gap-x-4 gap-y-1 tabular-nums">
      {instances.length === 0 ? (
        <span>{t("暂无服务器")}</span>
      ) : (
        <span>
          {t("运行中")} <strong className="font-semibold text-[#14161F]">{running}</strong>
          <span className="text-[#8A90A6]"> / {instances.length} {t("台")}</span>
        </span>
      )}
      <span className="h-3 w-px bg-[#DDE1EE]" aria-hidden />
      <span className="text-[#8A90A6]">
        CPU <strong className="ml-0.5 font-semibold text-[#14161F]">{fmt(quota.cpu.used)}</strong>
        {quota.cpu.unlimited ? t(" 核") : tf("/{v0} 核", { v0: fmt(quota.cpu.max) })}
      </span>
      <span className="text-[#8A90A6]">
        {t("内存")} <strong className="ml-0.5 font-semibold text-[#14161F]">{fmt(quota.memory.used)}</strong>
        {quota.memory.unlimited ? " GB" : `/${fmt(quota.memory.max)} GB`}
      </span>
      <span className="text-[#8A90A6]">
        {t("存储")} <strong className="ml-0.5 font-semibold text-[#14161F]">{fmt(quota.storage.used)}</strong>
        {quota.storage.unlimited ? " GB" : `/${fmt(quota.storage.max)} GB`}
      </span>
    </span>
  );

  return (
    <>
      <PageHeader
        title={t("我的服务器")}
        description={description}
        actions={
          canManageTenant ? (
            <LinkButton href={tenantRoute(tenant, "/new")} variant="primary" icon={<Plus className="h-4 w-4" />}>
              {t("新建服务器")}
            </LinkButton>
          ) : undefined
        }
      />

      {empty ? (
        <Card>
          <EmptyState
            image="/landing/features/connect.jpg"
            title={t("还没有服务器")}
            body={
              canManageTenant
                ? t("选一个游戏和配置，我们会帮你把服务器开好，并给你一个可以直接分享给朋友的连接地址。")
                : t("这个工作区还没有创建服务器，请联系工作区管理员新建服务器。")
            }
            action={
              canManageTenant ? (
                <LinkButton href={tenantRoute(tenant, "/new")} variant="primary" icon={<Plus className="h-4 w-4" />}>
                  {t("新建服务器")}
                </LinkButton>
              ) : undefined
            }
          />
        </Card>
      ) : (
        <>
          <div className="mb-5 flex flex-wrap items-center gap-2.5 sm:mb-6 sm:gap-3">
            <div className="order-1 flex w-full items-center gap-2 sm:w-auto">
              <div className="relative min-w-0 flex-1 sm:w-64 sm:flex-none">
                <Search
                  className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#8A90A6]"
                  aria-hidden
                />
                <Input
                  type="search"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder={t("搜索服务器名称或游戏")}
                  aria-label={t("搜索服务器")}
                  className="pl-9"
                />
              </div>
              <button
                type="button"
                onClick={() => changeView(view === "cards" ? "table" : "cards")}
                aria-label={view === "cards" ? t("切换为列表视图") : t("切换为卡片视图")}
                title={view === "cards" ? t("切换为列表视图") : t("切换为卡片视图")}
                className="inline-flex h-9 w-9 shrink-0 cursor-pointer items-center justify-center rounded-lg border border-[#D5DAEE] bg-white text-[#5B6075] transition-colors hover:border-[#B8C0E6] hover:text-[#14161F] sm:hidden"
              >
                {view === "cards" ? (
                  <List className="h-4 w-4" aria-hidden />
                ) : (
                  <LayoutGrid className="h-4 w-4" aria-hidden />
                )}
              </button>
            </div>
            <div className="order-2 max-w-full overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
              <Segmented<StatusFilter>
                label={t("按状态筛选")}
                value={status}
                onChange={changeStatus}
                items={[
                  { value: "all", label: t("全部") },
                  { value: "running", label: t("运行中") },
                  { value: "stopped", label: t("已停止") },
                ]}
              />
            </div>
            <div className="hidden sm:order-3 sm:ml-auto sm:block">
              <Segmented<ViewMode>
                label={t("显示方式")}
                value={view}
                onChange={changeView}
                items={[
                  {
                    value: "cards",
                    label: (
                      <>
                        <LayoutGrid className="h-4 w-4" aria-hidden />
                        <span className="sr-only">{t("卡片视图")}</span>
                      </>
                    ),
                  },
                  {
                    value: "table",
                    label: (
                      <>
                        <List className="h-4 w-4" aria-hidden />
                        <span className="sr-only">{t("表格视图")}</span>
                      </>
                    ),
                  },
                ]}
              />
            </div>
          </div>

          {initialLoading ? (
            <div className="grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-3">
              {[0, 1, 2].map((i) => (
                <ServerCardSkeleton key={i} />
              ))}
            </div>
          ) : filtered.length === 0 ? (
            <Card>
              <EmptyState
                image={null}
                title={t("没有符合条件的服务器")}
                body={t("换个关键词，或者切回「全部」看看。")}
              />
            </Card>
          ) : view === "cards" ? (
            <div className="grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-3">
              {filtered.map((inst) => (
                <ServerCard
                  key={inst.metadata.name}
                  inst={inst}
                  nodes={nodes}
                  busy={busy[inst.metadata.name]}
                  onToggle={canOperateInstances ? onToggle : undefined}
                  onDelete={canManageTenant ? setToDelete : undefined}
                />
              ))}
              {canManageTenant && <NewServerCard />}
            </div>
          ) : (
            <ServerTable
              items={filtered}
              nodes={nodes}
              busy={busy}
              onToggle={canOperateInstances ? onToggle : undefined}
              onDelete={canManageTenant ? setToDelete : undefined}
            />
          )}
        </>
      )}

      <DeleteServerDialog
        inst={toDelete}
        loading={!!toDelete && busy[toDelete.metadata.name] === "delete"}
        onConfirm={() => void confirmDelete()}
        onClose={() => setToDelete(null)}
      />
    </>
  );
}
