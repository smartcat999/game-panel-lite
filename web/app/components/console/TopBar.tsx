"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { ReactNode, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { motion } from "motion/react";
import {
  Activity,
  Archive,
  Bell,
  Box,
  Building2,
  Check,
  ChevronsUpDown,
  Cloud,
  Cpu,
  Gauge,
  Globe,
  Info,
  Laptop,
  LayoutGrid,
  LogOut,
  MoreHorizontal,
  Network,
  Plus,
  Search,
  Send,
  Server,
  Settings,
  Shield,
  SlidersHorizontal,
  User,
  Users,
  Wrench,
  X,
} from "lucide-react";
import LogoMark from "../landing/LogoMark";
import { useAppearance } from "./AppearanceProvider";
import { openFloatingToolbox } from "./FloatingToolbox";
import { isSameDisplayIdentifier } from "../../console/lib/format";
import { useConsole } from "../../console/ConsoleProvider";
import { phaseLabel, phaseOf, relativeTime as relTime } from "../../console/lib/format";
import { parseTenantSubpath, tenantRoute, tenantServerRoute } from "../../console/lib/routes";
import type { PlatformFeatureFlags, Tenant, UserMessageItem } from "../../console/lib/types";
import { TaskActivityMenu } from "./TaskActivityMenu";
import { Input, Segmented, focusRing } from "./ui";
import { trWeb, useWebI18n } from "../../lib/i18n";

const cx = (...c: Array<string | false | null | undefined>) => c.filter(Boolean).join(" ");

function useClickOutside(ref: React.RefObject<HTMLElement | null>, onOutside: () => void, active: boolean) {
  useEffect(() => {
    if (!active) return;
    const handler = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) onOutside();
    };
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onOutside();
    document.addEventListener("mousedown", handler);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", handler);
      document.removeEventListener("keydown", onKey);
    };
  }, [ref, onOutside, active]);
}

const AVATAR_COLORS = ["#2B3AE8", "#1F9D55", "#C2410C", "#7C3AED", "#0E7490", "#BE185D"];
function avatarColor(name: string) {
  let h = 0;
  for (const ch of name) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return AVATAR_COLORS[h % AVATAR_COLORS.length];
}

export function Avatar({ name, size = 28, round }: { name: string; size?: number; round?: boolean }) {
  return (
    <span
      aria-hidden="true"
      className={cx(
        "inline-flex shrink-0 items-center justify-center font-semibold text-white",
        round ? "rounded-full" : "rounded-lg",
      )}
      style={{ width: size, height: size, background: avatarColor(name || "?"), fontSize: size * 0.42 }}
    >
      {(name || "?").slice(0, 1).toUpperCase()}
    </span>
  );
}

/** Strips redundant trailing "Personal" when a personal workspace already shows the "个人" badge. */
function cleanWorkspaceName(t?: Tenant, fallback?: string): string {
  const raw = (t?.spec.displayName || t?.metadata.name || fallback || trWeb("选择工作区")).trim();
  if (t?.spec.type !== "Organization" && /\s+personal$/i.test(raw)) {
    return raw.replace(/\s+personal$/i, "").trim() || raw;
  }
  return raw;
}

const ADMIN_OBSERVABILITY_PATHS = [
  "/console/admin/observability",
  "/console/admin/alerts",
  "/console/admin/audits",
  "/console/admin/logs",
];

const ADMIN_SECTIONS: Array<{
  href: string;
  label: string;
  liteLabel?: string;
  feature?: keyof PlatformFeatureFlags;
  match?: (pathname: string) => boolean;
}> = [
  {
    href: "/console/admin/nodes",
    label: "节点网络",
    liteLabel: "计算节点",
    match: (p) =>
      p === "/console/admin/nodes" ||
      p.startsWith("/console/admin/nodes/") ||
      p === "/console/admin/gateways" ||
      p.startsWith("/console/admin/gateways/"),
  },
  { href: "/console/admin/registry", label: "镜像站", feature: "registry" },
  { href: "/console/admin/runtimes", label: "应用市场" },
  {
    href: "/console/admin/users",
    label: "用户与组织",
    liteLabel: "用户权限",
    match: (p) =>
      p === "/console/admin/users" ||
      p.startsWith("/console/admin/users/") ||
      p === "/console/admin/tenants" ||
      p.startsWith("/console/admin/tenants/"),
  },
  {
    href: "/console/admin/observability",
    label: "观测中心",
    feature: "alerts",
    match: (p) => ADMIN_OBSERVABILITY_PATHS.some((base) => p === base || p.startsWith(`${base}/`)),
  },
];

// ------------------------------------------------------- unified scope / workspace switcher
function WorkspaceSwitcher() {
  const { tenants, tenant, tenantObj, setTenant, isAdmin, capabilities, toast } = useConsole();
  const { t, tf } = useWebI18n();
  const router = useRouter();
  const pathname = usePathname();
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const ref = useRef<HTMLDivElement>(null);
  const close = useCallback(() => setOpen(false), []);
  useClickOutside(ref, close, open);

  const inAdmin = pathname?.startsWith("/console/admin");

  const list = tenants.filter((t) => {
    const s = q.trim().toLowerCase();
    return !s || t.metadata.name.toLowerCase().includes(s) || (t.spec.displayName || "").toLowerCase().includes(s);
  });

  const pickWorkspace = (name: string) => {
    setOpen(false);
    setQ("");
    const target = tenants.find((x) => x.metadata.name === name);
    const changed = name !== tenant;
    if (changed) {
      setTenant(name);
      toast("info", tf("已切换到工作区「{name}」", { name: cleanWorkspaceName(target, name) }));
    }
    const sub = parseTenantSubpath(pathname);
    const targetIsOrg = target?.spec.type === "Organization";
    if (sub === null || sub.startsWith("/servers/") || (sub === "/members" && !targetIsOrg)) {
      router.push(tenantRoute(name));
    } else if (changed) {
      router.push(tenantRoute(name, sub));
    }
  };

  const enterAdmin = () => {
    setOpen(false);
    setQ("");
    if (!inAdmin) {
      router.push("/console/admin/nodes");
    }
  };

  const label = cleanWorkspaceName(tenantObj, tenant);
  const isOrg = tenantObj?.spec.type === "Organization";
  const workspaceInitial = (label || tenant || "?").trim().slice(0, 1).toUpperCase();

  return (
    <div className="relative min-w-0 shrink lg:w-[168px] lg:shrink-0" ref={ref}>
      <button
        type="button"
        aria-haspopup="listbox"
        aria-expanded={open}
        title={inAdmin ? t("平台管理（全局）") : `${label} (${isOrg ? t("团队") : t("个人")} · ${tenant})`}
        onClick={() => setOpen((v) => !v)}
        className={cx(
          "inline-flex h-8 w-full max-w-[144px] items-center justify-between gap-1.5 rounded-lg px-2 text-[13px] transition-colors sm:max-w-[168px] sm:gap-2",
          open
            ? "bg-[#EEF1FA] text-[#14161F]"
            : "bg-transparent text-[#14161F] hover:bg-[#F1F3FB]",
          focusRing,
        )}
      >
        <span className="flex min-w-0 items-center gap-1.5">
          {inAdmin ? (
            <Shield className="h-3.5 w-3.5 shrink-0 text-[#2B3AE8]" />
          ) : (
            <span
              aria-hidden
              className="flex h-5 w-5 shrink-0 items-center justify-center rounded-[5px] bg-[#EEF1FF] text-[11px] font-semibold text-[#2B3AE8]"
            >
              {isOrg ? <Building2 className="h-3 w-3" /> : workspaceInitial}
            </span>
          )}
          <span className="truncate font-semibold">{inAdmin ? t("平台管理") : label}</span>
        </span>
        <ChevronsUpDown className="h-3.5 w-3.5 shrink-0 text-[#8A90A6]" />
      </button>

      {open && (
        <div className="gp-popover-in fixed inset-x-3 top-[60px] z-50 overflow-clip rounded-2xl border border-[#E3E6F2] bg-white whitespace-normal shadow-[0_24px_60px_-24px_rgba(20,22,31,0.35)] sm:absolute sm:inset-x-auto sm:left-0 sm:top-10 sm:w-72">
          {isAdmin && (
            <div className="border-b border-[#EEF0F7] p-1.5">
              <div className="px-2.5 pb-1 pt-1.5 text-[11px] font-semibold tracking-wider text-[#8A90A6]">
                {t("全局控制面")}
              </div>
              <button
                type="button"
                onClick={enterAdmin}
                className={cx(
                  "flex w-full items-center gap-3 rounded-xl px-2.5 py-2 text-left transition-colors hover:bg-[#F5F7FD]",
                  inAdmin && "bg-[#EEF1FF]",
                  focusRing,
                )}
              >
                <span
                  className={cx(
                    "flex h-8 w-8 shrink-0 items-center justify-center rounded-lg",
                    inAdmin ? "bg-[#2B3AE8] text-white" : "bg-[#EEF1FF] text-[#2B3AE8]",
                  )}
                >
                  <Shield className="h-4 w-4" />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-medium text-[#14161F]">{t("平台管理")}</span>
                  <span className="block truncate text-xs text-[#8A90A6]">{t("计算节点、镜像站与应用市场治理")}</span>
                </span>
                {inAdmin && <Check className="h-4 w-4 shrink-0 text-[#2B3AE8]" />}
              </button>
            </div>
          )}

          <div className="px-3.5 pb-1.5 pt-2.5 text-[11px] font-semibold tracking-wider text-[#8A90A6]">
            {t("工作区")}
          </div>
          {tenants.length > 5 && (
            <div className="border-b border-[#EEF0F7] px-2.5 pb-2">
              <div className="relative">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#8A90A6]" aria-hidden />
                <Input
                  autoFocus
                  type="search"
                  autoCorrect="off"
                  autoCapitalize="none"
                  spellCheck={false}
                  value={q}
                  onChange={(e) => setQ(e.target.value)}
                  placeholder={t("搜索工作区")}
                  aria-label={t("搜索工作区")}
                  className="h-8 bg-[#F5F7FD] pl-8 text-xs focus:bg-white [&::-webkit-search-cancel-button]:hidden"
                />
              </div>
            </div>
          )}
          <div role="listbox" aria-label={t("工作区")} className="max-h-72 overflow-y-auto overscroll-contain p-1.5">
            {list.map((ws) => {
              const active = !inAdmin && ws.metadata.name === tenant;
              const name = cleanWorkspaceName(ws, ws.metadata.name);
              const org = ws.spec.type === "Organization";
              return (
                <button
                  key={ws.metadata.name}
                  type="button"
                  role="option"
                  aria-selected={active}
                  onClick={() => pickWorkspace(ws.metadata.name)}
                  className={cx(
                    "flex w-full items-center gap-3 rounded-xl px-2.5 py-2 text-left transition-colors hover:bg-[#F5F7FD]",
                    active && "bg-[#EEF1FF]",
                    focusRing,
                  )}
                >
                  <span
                    className={cx(
                      "flex h-8 w-8 shrink-0 items-center justify-center rounded-lg",
                      active ? "bg-[#2B3AE8] text-white" : "bg-[#F1F3FB] text-[#5B6075]",
                    )}
                  >
                    {org ? <Building2 className="h-4 w-4" /> : <User className="h-4 w-4" />}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-medium text-[#14161F]">{name}</span>
                    <span className="block truncate text-xs text-[#8A90A6]">
                      {org ? t("团队工作区") : t("个人工作区")}
                      {!isSameDisplayIdentifier(name, ws.metadata.name) && ` · ${ws.metadata.name}`}
                    </span>
                  </span>
                  {active && <Check className="h-4 w-4 shrink-0 text-[#2B3AE8]" />}
                </button>
              );
            })}
            {!list.length && <p className="px-3 py-6 text-center text-sm text-[#8A90A6]">{t("没有匹配的工作区")}</p>}
          </div>
          {isOrg && !inAdmin && (
            <div className="border-t border-[#EEF0F7] p-1.5">
              <Link
                href={tenantRoute(tenant, "/members")}
                onClick={() => setOpen(false)}
                className={cx(
                  "flex items-center gap-3 rounded-xl px-2.5 py-2 text-sm text-[#3D4258] hover:bg-[#F5F7FD]",
                  focusRing,
                )}
              >
                <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-[#F1F3FB] text-[#5B6075]">
                  <Users className="h-4 w-4" />
                </span>
                {t("管理成员")}
              </Link>
            </div>
          )}
          {isAdmin && capabilities.features.multiTenant && (
            <div className="border-t border-[#EEF0F7] p-1.5">
              <Link
                href="/console/admin/tenants?new=1"
                onClick={() => setOpen(false)}
                className={cx(
                  "flex items-center gap-3 rounded-xl px-2.5 py-2 text-sm text-[#3D4258] hover:bg-[#F5F7FD]",
                  focusRing,
                )}
              >
                <span className="flex h-8 w-8 items-center justify-center rounded-lg border border-dashed border-[#B8C0E6] text-[#2B3AE8]">
                  <Plus className="h-4 w-4" />
                </span>
                {t("新建工作区")}
              </Link>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

// ------------------------------------------------------------ command menu
interface Command {
  id: string;
  group: string;
  label: string;
  hint?: string;
  icon: ReactNode;
  href?: string;
  run?: () => void;
}

function CommandMenu({ open, onClose }: { open: boolean; onClose: () => void }) {
  const router = useRouter();
  const { instances, isAdmin, canManageTenant, tenantObj, tenant, capabilities } = useConsole();
  const { t, tf } = useWebI18n();
  const [q, setQ] = useState("");
  const [cursor, setCursor] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (open) {
      setQ("");
      setCursor(0);
      setTimeout(() => inputRef.current?.focus(), 0);
    }
  }, [open]);

  const commands = useMemo<Command[]>(() => {
    const ws = cleanWorkspaceName(tenantObj, tenant);
    const { features } = capabilities;
    const wsGroup = tf("工作区 {name}", { name: ws });
    const list: Command[] = [
      { id: "servers", group: wsGroup, label: t("我的服务器"), icon: <Server className="h-4 w-4" />, href: tenantRoute(tenant) },
      { id: "saves", group: wsGroup, label: t("云存档"), icon: <Cloud className="h-4 w-4" />, href: tenantRoute(tenant, "/saves") },
      ...(features.edgeNodes
        ? [{ id: "devices", group: wsGroup, label: t("我的设备"), icon: <Laptop className="h-4 w-4" />, href: tenantRoute(tenant, "/devices") }]
        : []),
      ...(features.billing
        ? [{ id: "usage", group: wsGroup, label: t("用量配额"), icon: <Gauge className="h-4 w-4" />, href: tenantRoute(tenant, "/usage") }]
        : []),
      ...(features.alerts
        ? [{ id: "events", group: wsGroup, label: t("审计告警"), icon: <Bell className="h-4 w-4" />, href: tenantRoute(tenant, "/events") }]
        : []),
      ...(features.multiTenant && tenantObj?.spec.type === "Organization"
        ? [{ id: "members", group: wsGroup, label: t("成员"), icon: <Users className="h-4 w-4" />, href: tenantRoute(tenant, "/members") }]
        : []),
      ...(canManageTenant
        ? [{ id: "new", group: t("快捷操作"), label: t("新建服务器"), icon: <Plus className="h-4 w-4" />, href: tenantRoute(tenant, "/new") }]
        : []),
      ...(isAdmin && features.multiTenant
        ? [
            {
              id: "new-ws",
              group: t("快捷操作"),
              label: t("新建工作区"),
              icon: <Building2 className="h-4 w-4" />,
              href: "/console/admin/tenants?new=1",
            },
          ]
        : []),
      { id: "settings", group: t("快捷操作"), label: t("个人设置"), icon: <Settings className="h-4 w-4" />, href: "/console/settings" },
      ...instances.map((i) => ({
        id: `srv-${i.metadata.name}`,
        group: t("跳转到服务器"),
        label: i.metadata.name,
        hint: phaseLabel(phaseOf(i)),
        icon: <Box className="h-4 w-4" />,
        href: tenantServerRoute(i.metadata.tenant || tenant, i.metadata.name),
      })),
    ];
    if (isAdmin) {
      const adminGroup = t("平台管理");
      list.push(
        { id: "a-nodes", group: adminGroup, label: t("计算节点"), icon: <Cpu className="h-4 w-4" />, href: "/console/admin/nodes" },
        ...(features.gateways
          ? [{ id: "a-gateways", group: adminGroup, label: t("网络接入"), icon: <Network className="h-4 w-4" />, href: "/console/admin/gateways" }]
          : []),
        { id: "a-registry", group: adminGroup, label: t("镜像站"), icon: <Globe className="h-4 w-4" />, href: "/console/admin/registry" },
        { id: "a-rt", group: adminGroup, label: t("应用市场"), icon: <LayoutGrid className="h-4 w-4" />, href: "/console/admin/runtimes" },
        ...(features.multiTenant
          ? [{ id: "a-ws", group: adminGroup, label: t("工作区管理"), icon: <Building2 className="h-4 w-4" />, href: "/console/admin/tenants" }]
          : []),
        { id: "a-users", group: adminGroup, label: t("用户权限"), icon: <Users className="h-4 w-4" />, href: "/console/admin/users" },
        ...(features.alerts
          ? [
              { id: "a-obs-alerts", group: adminGroup, label: t("观测中心 · 监控告警"), icon: <Bell className="h-4 w-4" />, href: "/console/admin/observability?tab=alerts" },
              { id: "a-obs-channels", group: adminGroup, label: t("观测中心 · 通知渠道"), icon: <Send className="h-4 w-4" />, href: "/console/admin/observability?tab=channels" },
            ]
          : []),
        { id: "a-settings", group: adminGroup, label: t("系统设置"), icon: <Settings className="h-4 w-4" />, href: "/console/admin/settings" },
        ...(features.cloudBinding
          ? [{ id: "a-cloud", group: adminGroup, label: t("系统设置 · 云端连接"), icon: <Cloud className="h-4 w-4" />, href: "/console/admin/settings?tab=cloud" }]
          : []),
      );
    }
    return list;
  }, [instances, isAdmin, canManageTenant, tenantObj, tenant, capabilities, t, tf]);

  const filtered = commands.filter((c) => {
    const s = q.trim().toLowerCase();
    return !s || c.label.toLowerCase().includes(s) || c.group.toLowerCase().includes(s);
  });

  const go = (c: Command) => {
    onClose();
    if (c.href) router.push(c.href);
    c.run?.();
  };

  if (!open) return null;
  let lastGroup = "";
  return (
    <div className="fixed inset-0 z-[95] flex items-start justify-center px-3 pt-4 sm:px-4 sm:pt-[12vh]">
      <div className="absolute inset-0 bg-[#14161F]/30 backdrop-blur-[2px]" onClick={onClose} />
      <div
        role="dialog"
        aria-modal="true"
        aria-label={t("搜索")}
        className="gp-modal-in relative w-full max-w-[560px] overflow-hidden rounded-2xl bg-white shadow-[0_40px_80px_-30px_rgba(20,22,31,0.5)]"
        onKeyDown={(e) => {
          if (e.key === "Escape") onClose();
          if (e.key === "ArrowDown") {
            e.preventDefault();
            setCursor((c) => Math.min(filtered.length - 1, c + 1));
          }
          if (e.key === "ArrowUp") {
            e.preventDefault();
            setCursor((c) => Math.max(0, c - 1));
          }
          if (e.key === "Enter" && filtered[cursor]) go(filtered[cursor]);
        }}
      >
        <div className="flex items-center gap-3 border-b border-[#EEF0F7] px-5 focus-within:bg-[#FAFBFD]">
          <Search className="h-5 w-5 text-[#8A90A6]" />
          <Input
            ref={inputRef}
            variant="bare"
            type="search"
            autoCorrect="off"
            autoCapitalize="none"
            spellCheck={false}
            value={q}
            onChange={(e) => {
              setQ(e.target.value);
              setCursor(0);
            }}
            placeholder={t("搜索页面、服务器或操作")}
            aria-label={t("搜索")}
            className="h-14 w-full text-[15px] [&::-webkit-search-cancel-button]:hidden"
          />
          <kbd className="rounded-md border border-[#E3E6F2] px-1.5 py-0.5 text-[11px] text-[#8A90A6]">Esc</kbd>
        </div>
        <div className="max-h-[60vh] overflow-y-auto p-2">
          {filtered.map((c, idx) => {
            const header = c.group !== lastGroup ? c.group : null;
            lastGroup = c.group;
            return (
              <div key={c.id}>
                {header && <div className="px-3 pb-1.5 pt-3 text-xs font-medium text-[#8A90A6]">{header}</div>}
                <button
                  type="button"
                  onMouseEnter={() => setCursor(idx)}
                  onClick={() => go(c)}
                  className={cx(
                    "flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left text-sm",
                    idx === cursor ? "bg-[#EEF1FF] text-[#2B3AE8]" : "text-[#14161F]",
                  )}
                >
                  <span className={idx === cursor ? "text-[#2B3AE8]" : "text-[#5B6075]"}>{c.icon}</span>
                  <span className="flex-1 truncate">{c.label}</span>
                  {c.hint && <span className="text-xs text-[#8A90A6]">{c.hint}</span>}
                </button>
              </div>
            );
          })}
          {!filtered.length && (
            <p className="px-3 py-10 text-center text-sm text-[#8A90A6]">
              {tf("没有找到「{query}」", { query: q })}
            </p>
          )}
        </div>
      </div>
    </div>
  );
}

// --------------------------------------------------------- in-app message center (站内信)
function isResolvedAlertTitle(title?: string): boolean {
  if (!title) return false;
  return title.startsWith("[告警恢复]") || title.startsWith("[已恢复]");
}

function isTaskFailureTitle(title?: string): boolean {
  if (!title) return false;
  return (
    title.startsWith("[备份异常]") ||
    title.startsWith("[备份受阻]") ||
    title.startsWith("[定时任务异常]") ||
    title.includes("异常中断") ||
    title.includes("恢复失败")
  );
}

function isUrgentMessage(m: UserMessageItem): boolean {
  if (m.category === "alert") return !isResolvedAlertTitle(m.title);
  if (m.category === "backup") return isTaskFailureTitle(m.title);
  return false;
}

function messageCategoryMeta(category: string, title?: string) {
  switch (category) {
    case "alert":
      if (isResolvedAlertTitle(title)) {
        return { label: "告警恢复", pill: "bg-[#ECFDF3] text-[#15803D]" };
      }
      return { label: "监控告警", pill: "bg-[#FEF2F2] text-[#B42318]" };
    case "member":
      return { label: "成员权限", pill: "bg-[#EEF1FF] text-[#2B3AE8]" };
    case "quota":
      return { label: "配额通知", pill: "bg-[#ECFDF3] text-[#15803D]" };
    case "backup":
      if (title?.startsWith("[定时任务异常]")) {
        return { label: "定时任务异常", pill: "bg-[#FEF2F2] text-[#B42318]" };
      }
      if (isTaskFailureTitle(title)) {
        return { label: "备份异常", pill: "bg-[#FEF2F2] text-[#B42318]" };
      }
      return { label: "备份任务", pill: "bg-[#FFF7ED] text-[#C2410C]" };
    default:
      return { label: "系统通知", pill: "bg-[#F1F3FB] text-[#5B6075]" };
  }
}

function NotificationMenu() {
  const { userName, tenant, setTenant, apiFetch } = useConsole();
  const { t, tf } = useWebI18n();
  const [open, setOpen] = useState(false);
  const [messages, setMessages] = useState<UserMessageItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [filter, setFilter] = useState<"all" | "unread" | "alert" | "member" | "task">("all");
  const [activeId, setActiveId] = useState<string | null>(null);
  const ref = useRef<HTMLDivElement>(null);
  const close = useCallback(() => {
    setOpen(false);
    setActiveId(null);
  }, []);
  useClickOutside(ref, close, open);

  const loadMessages = useCallback(async () => {
    if (!userName) return;
    setLoading(true);
    try {
      const resp = await apiFetch(
        `/apis/iam.gamepanel.io/v1/users/${encodeURIComponent(userName)}/messages`,
      );
      if (resp.ok) {
        const res = (await resp.json()) as { items?: UserMessageItem[] };
        setMessages(res.items || []);
      }
    } catch {
      /* ignore transient fetch errors */
    } finally {
      setLoading(false);
    }
  }, [userName, apiFetch]);

  useEffect(() => {
    void loadMessages();
  }, [loadMessages, tenant]);

  useEffect(() => {
    if (open) void loadMessages();
  }, [open, loadMessages]);

  useEffect(() => {
    if (!userName || typeof window === "undefined") return;
    const onRefresh = () => void loadMessages();
    const timer = window.setInterval(onRefresh, 15000);
    window.addEventListener("focus", onRefresh);
    window.addEventListener("gp:messages-updated", onRefresh);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("focus", onRefresh);
      window.removeEventListener("gp:messages-updated", onRefresh);
    };
  }, [userName, loadMessages]);

  const markRead = useCallback(
    async (ids: string[]) => {
      if (!userName || !ids.length) return;
      setMessages((prev) => prev.map((m) => (ids.includes(m.metadata.name) ? { ...m, read: true } : m)));
      try {
        const resp = await apiFetch(
          `/apis/iam.gamepanel.io/v1/users/${encodeURIComponent(userName)}/messages`,
          { method: "POST", body: JSON.stringify({ action: "mark_read", ids }) },
        );
        if (resp.ok) {
          const res = (await resp.json()) as { items?: UserMessageItem[] };
          if (res.items) setMessages(res.items);
        }
      } catch {
        /* keep optimistic read state */
      }
    },
    [userName, apiFetch],
  );

  const markAllRead = useCallback(async () => {
    if (!userName) return;
    setMessages((prev) => prev.map((m) => ({ ...m, read: true })));
    try {
      const resp = await apiFetch(
        `/apis/iam.gamepanel.io/v1/users/${encodeURIComponent(userName)}/messages`,
        { method: "POST", body: JSON.stringify({ action: "mark_all_read" }) },
      );
      if (resp.ok) {
        const res = (await resp.json()) as { items?: UserMessageItem[] };
        if (res.items) setMessages(res.items);
      }
    } catch {
      /* keep optimistic read state */
    }
  }, [userName, apiFetch]);

  const unreadCount = useMemo(() => messages.filter((m) => !m.read).length, [messages]);
  const hasUnread = unreadCount > 0;
  const hasUnreadFiringAlert = useMemo(
    () => messages.some((m) => !m.read && isUrgentMessage(m)),
    [messages],
  );

  const filteredMessages = useMemo(() => {
    return messages.filter((m) => {
      if (filter === "unread") return !m.read;
      if (filter === "alert") return m.category === "alert";
      if (filter === "member") return m.category === "member" || m.category === "system";
      if (filter === "task") return m.category === "quota" || m.category === "backup";
      return true;
    });
  }, [messages, filter]);

  const activeMessage = useMemo(
    () => (activeId ? messages.find((m) => m.metadata.name === activeId) || null : null),
    [messages, activeId],
  );

  const openMessage = (m: UserMessageItem) => {
    setActiveId(m.metadata.name);
    if (!m.read) void markRead([m.metadata.name]);
  };

  const handleActionNavigate = (m: UserMessageItem) => {
    if (m.workspace && m.workspace !== tenant) {
      setTenant(m.workspace);
    }
    close();
  };

  return (
    <div className="relative" ref={ref}>
      <button
        type="button"
        aria-label={t("消息通知")}
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        className={cx(
          "relative inline-flex h-8.5 w-8.5 items-center justify-center rounded-lg border border-transparent text-[#5B6075] transition-colors hover:border-[#E3E6F2] hover:bg-[#F5F7FD] hover:text-[#14161F]",
          open && "border-[#C7D0FE] bg-[#EEF1FF] text-[#2B3AE8]",
          focusRing,
        )}
      >
        <Bell className="h-4 w-4" />
        {hasUnread && (
          <span aria-hidden className="absolute right-1.5 top-1.5 inline-flex h-2 w-2">
            {hasUnreadFiringAlert && (
              <span className="gp-dot-halo absolute inset-0 rounded-full bg-[#D92D20]" />
            )}
            <span
              className={cx(
                "relative h-2 w-2 rounded-full ring-2 ring-white",
                hasUnreadFiringAlert ? "bg-[#D92D20]" : "bg-[#2B3AE8]",
              )}
            />
          </span>
        )}
      </button>

      {open && (
        <div
          role="dialog"
          aria-label={t("消息通知")}
          className="gp-popover-in fixed inset-x-3 top-[60px] z-50 flex max-h-[calc(100dvh-5.5rem)] flex-col overflow-hidden rounded-2xl border border-[#E3E6F2] bg-white whitespace-normal shadow-[0_24px_60px_-24px_rgba(20,22,31,0.35)] sm:absolute sm:inset-x-auto sm:right-0 sm:top-10 sm:max-h-none sm:w-[384px]"
        >
          {activeMessage ? (
            <div className="flex flex-col">
              <div className="flex items-center justify-between gap-2 border-b border-[#EEF0F7] px-4 py-3">
                <button
                  type="button"
                  onClick={() => setActiveId(null)}
                  className="inline-flex shrink-0 items-center gap-1 text-xs font-medium text-[#5B6075] hover:text-[#14161F]"
                >
                  {t("← 返回消息列表")}
                </button>
                <span
                  className={cx(
                    "shrink-0 rounded-md px-2 py-0.5 text-[11px] font-medium",
                    messageCategoryMeta(activeMessage.category, activeMessage.title).pill,
                  )}
                >
                  {t(messageCategoryMeta(activeMessage.category, activeMessage.title).label)}
                </span>
              </div>
              <div className="min-w-0 space-y-3 px-4 py-4">
                <div className="min-w-0">
                  <div className="text-sm font-semibold leading-snug text-[#14161F] [overflow-wrap:anywhere]">
                    {activeMessage.title}
                  </div>
                  <div className="mt-1 flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-[#8A90A6]">
                    <span className="shrink-0">{relTime(activeMessage.timestamp)}</span>
                    {activeMessage.workspace && (
                      <>
                        <span>·</span>
                        <span className="min-w-0 truncate">{tf("工作区 {name}", { name: activeMessage.workspace })}</span>
                      </>
                    )}
                  </div>
                </div>
                <p className="max-h-60 overflow-y-auto overscroll-contain rounded-xl bg-[#F7F8FC] p-3 text-xs leading-relaxed whitespace-pre-wrap text-[#464B5E] [overflow-wrap:anywhere]">
                  {activeMessage.content}
                </p>
                {activeMessage.actionUrl && (
                  <Link
                    href={
                      activeMessage.actionUrl === "/console" && activeMessage.workspace
                        ? tenantRoute(activeMessage.workspace)
                        : activeMessage.actionUrl
                    }
                    onClick={() => handleActionNavigate(activeMessage)}
                    className={cx(
                      "flex w-full items-center justify-center rounded-xl bg-[#2B3AE8] px-3 py-2 text-xs font-medium text-white transition-colors hover:bg-[#2330C4]",
                      focusRing,
                    )}
                  >
                    {activeMessage.actionLabel ? t(activeMessage.actionLabel) : t("前往查看")}
                  </Link>
                )}
              </div>
            </div>
          ) : (
            <>
              <div className="flex items-center justify-between border-b border-[#EEF0F7] px-4 py-3">
                <div className="flex items-center gap-2">
                  <span className="text-sm font-semibold text-[#14161F]">{t("消息通知")}</span>
                  {hasUnread && (
                    <span
                      className={cx(
                        "rounded-md px-2 py-0.5 text-[11px] font-semibold",
                        hasUnreadFiringAlert ? "bg-[#FEF2F2] text-[#B42318]" : "bg-[#EEF1FF] text-[#2B3AE8]",
                      )}
                    >
                      {tf("{count} 未读", { count: unreadCount })}
                    </span>
                  )}
                </div>
                {hasUnread && (
                  <button
                    type="button"
                    onClick={() => void markAllRead()}
                    className="text-xs font-medium text-[#2B3AE8] hover:underline"
                  >
                    {t("全部标为已读")}
                  </button>
                )}
              </div>

              <div className="border-b border-[#EEF0F7] bg-[#FAFBFD] px-3 py-2">
                <Segmented
                  size="sm"
                  label={t("消息分类筛选")}
                  value={filter}
                  onChange={setFilter}
                  className="w-full"
                  items={[
                    { value: "all", label: t("全部") },
                    { value: "unread", label: t("未读") },
                    { value: "alert", label: t("监控告警") },
                    { value: "member", label: t("成员系统") },
                    { value: "task", label: t("任务配额") },
                  ]}
                />
              </div>

              <div className="min-h-0 flex-1 divide-y divide-[#F1F3FB] overflow-y-auto overscroll-contain p-1.5 sm:max-h-80">
                {filteredMessages.length > 0 ? (
                  filteredMessages.map((n) => {
                    const cat = messageCategoryMeta(n.category, n.title);
                    const isUrgent = isUrgentMessage(n);
                    return (
                      <button
                        key={n.metadata.name}
                        type="button"
                        onClick={() => openMessage(n)}
                        className="flex w-full items-start gap-3 rounded-xl px-3 py-2.5 text-left transition-colors hover:bg-[#F5F7FD]"
                      >
                        <span
                          className={cx(
                            "mt-1.5 h-2 w-2 shrink-0 rounded-full",
                            n.read ? "bg-[#CBD0E6]" : isUrgent ? "bg-[#D92D20]" : "bg-[#2B3AE8]",
                          )}
                        />
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center justify-between gap-2">
                            <span
                              className={cx(
                                "truncate text-[13px]",
                                n.read ? "font-normal text-[#5B6075]" : "font-semibold text-[#14161F]",
                              )}
                            >
                              {n.title}
                            </span>
                            <span className="shrink-0 text-[11px] text-[#8A90A6]">{relTime(n.timestamp)}</span>
                          </div>
                          <div className="mt-0.5 truncate text-xs text-[#8A90A6]">{n.content}</div>
                          <div className="mt-1.5 flex items-center gap-1.5">
                            <span className={cx("rounded px-1.5 py-0.5 text-[10px] font-medium", cat.pill)}>
                              {t(cat.label)}
                            </span>
                            {n.workspace && (
                              <span className="truncate text-[11px] text-[#8A90A6]">
                                {tf("工作区 {name}", { name: n.workspace })}
                              </span>
                            )}
                          </div>
                        </div>
                      </button>
                    );
                  })
                ) : (
                  <div className="px-4 py-10 text-center text-xs text-[#8A90A6]">
                    {loading
                      ? t("正在加载消息...")
                      : filter === "unread"
                        ? t("暂无未读消息")
                        : filter === "alert"
                          ? t("暂无监控告警通知")
                          : t("暂无消息通知")}
                  </div>
                )}
              </div>

              <div className="flex items-center justify-between border-t border-[#EEF0F7] bg-[#FAFBFD] px-4 py-2 text-[11px] text-[#8A90A6]">
                <span>{tf("共 {count} 条消息", { count: messages.length })}</span>
                <button
                  type="button"
                  onClick={() => void loadMessages()}
                  className="font-medium text-[#5B6075] hover:text-[#14161F]"
                >
                  {loading ? t("刷新中...") : t("刷新")}
                </button>
              </div>
            </>
          )}
        </div>
      )}
    </div>
  );
}

// --------------------------------------------------------------- user menu
function UserMenu() {
  const { userName, me, isAdmin, logout, capabilities, releaseInfo } = useConsole();
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const close = useCallback(() => setOpen(false), []);
  useClickOutside(ref, close, open);
  const { t } = useWebI18n();
  const showAbout = isAdmin && Boolean(capabilities.features.releaseCheck);

  const item = "flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left text-sm text-[#14161F] hover:bg-[#F5F7FD]";
  return (
    <div className="relative" ref={ref}>
      <button
        type="button"
        aria-label={t("账号菜单")}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        className={cx("rounded-full", focusRing)}
      >
        <Avatar name={userName} size={32} round />
      </button>
      {open && (
        <div
          role="menu"
          className="gp-popover-in absolute right-0 top-10 z-50 w-[min(16.25rem,calc(100dvw-1.5rem))] overflow-clip rounded-2xl border border-[#E3E6F2] bg-white p-1.5 whitespace-normal shadow-[0_24px_60px_-24px_rgba(20,22,31,0.35)]"
        >
          <div className="flex items-center gap-3 px-3 py-3">
            <Avatar name={userName} size={36} round />
            <div className="min-w-0">
              <div className="truncate text-sm font-semibold text-[#14161F]">{me?.spec.displayName || userName}</div>
              <div className="truncate text-xs text-[#8A90A6]">{me?.spec.email || (isAdmin ? t("平台管理员") : "")}</div>
            </div>
          </div>
          <div className="my-1 h-px bg-[#EEF0F7]" />
          <Link role="menuitem" href="/console/settings" onClick={close} className={item}>
            <Settings className="h-4 w-4 text-[#5B6075]" />
            {t("个人设置")}
          </Link>
          {isAdmin && (
            <Link role="menuitem" href="/console/admin/settings" onClick={close} className={item}>
              <SlidersHorizontal className="h-4 w-4 text-[#5B6075]" />
              {t("系统设置")}
            </Link>
          )}
          {showAbout && (
            <Link
              role="menuitem"
              href="/console/admin/settings?tab=about"
              onClick={() => {
                close();
                if (typeof window !== "undefined") {
                  window.dispatchEvent(new CustomEvent("gp-settings-tab", { detail: "about" }));
                }
              }}
              className={cx(item, "justify-between")}
            >
              <span className="flex items-center gap-3">
                <Info className="h-4 w-4 text-[#5B6075]" />
                {t("关于")}
              </span>
              {releaseInfo?.hasUpdate ? (
                <span className="font-mono text-xs font-medium text-[#2E5BFF]">
                  ↑ v{releaseInfo.latestVersion}
                </span>
              ) : releaseInfo?.currentVersion ? (
                <span className="font-mono text-xs text-[#8A90A6]">
                  v{releaseInfo.currentVersion}
                </span>
              ) : null}
            </Link>
          )}
          <div className="my-1 h-px bg-[#EEF0F7]" />
          <button role="menuitem" type="button" onClick={() => void logout()} className={cx(item, "text-[#B42318]")}>
            <LogOut className="h-4 w-4" />
            {t("退出登录")}
          </button>
        </div>
      )}
    </div>
  );
}

// ------------------------------------------------------------------ topbar
export default function TopBar() {
  const pathname = usePathname() || "";
  const { tenant, tenantObj, toast, capabilities, isLite } = useConsole();
  const { showWinterHat, triggerConfetti } = useAppearance();
  const { t } = useWebI18n();
  const logoClicksRef = useRef(0);
  const [cmdOpen, setCmdOpen] = useState(false);
  const inAdmin = pathname.startsWith("/console/admin");
  const isOrg = tenantObj?.spec.type === "Organization";
  const adminSections = useMemo(
    () => ADMIN_SECTIONS.filter((s) => !s.feature || capabilities.features[s.feature]),
    [capabilities.features],
  );

  const workspaceSections = useMemo(
    () => [
      {
        id: "servers",
        href: tenantRoute(tenant),
        label: "服务器",
        match: (p: string) => {
          const s = parseTenantSubpath(p);
          return s === "" || Boolean(s?.startsWith("/servers/")) || Boolean(s?.startsWith("/new"));
        },
      },
      {
        id: "saves",
        href: tenantRoute(tenant, "/saves"),
        label: "云存档",
        match: (p: string) => Boolean(parseTenantSubpath(p)?.startsWith("/saves")),
      },
      ...(capabilities.features.edgeNodes
        ? [
            {
              id: "devices",
              href: tenantRoute(tenant, "/devices"),
              label: "本地设备",
              match: (p: string) => Boolean(parseTenantSubpath(p)?.startsWith("/devices")),
            },
          ]
        : []),
      ...(capabilities.features.billing
        ? [
            {
              id: "usage",
              href: tenantRoute(tenant, "/usage"),
              label: "用量配额",
              match: (p: string) => Boolean(parseTenantSubpath(p)?.startsWith("/usage")),
            },
          ]
        : []),
      ...(capabilities.features.alerts
        ? [
            {
              id: "events",
              href: tenantRoute(tenant, "/events"),
              label: "审计告警",
              match: (p: string) => Boolean(parseTenantSubpath(p)?.startsWith("/events")),
            },
          ]
        : []),
      ...(capabilities.features.multiTenant && isOrg
        ? [
            {
              id: "members",
              href: tenantRoute(tenant, "/members"),
              label: "成员",
              match: (p: string) => Boolean(parseTenantSubpath(p)?.startsWith("/members")),
            },
          ]
        : []),
    ],
    [capabilities.features, isOrg, tenant],
  );

  const [moreNavOpen, setMoreNavOpen] = useState(false);

  const mobileNavItems = useMemo(() => {
    if (inAdmin) {
      return adminSections.map((s) => {
        const shortLabel =
          s.href === "/console/admin/nodes"
            ? isLite
              ? "节点"
              : "节点"
            : s.href === "/console/admin/registry"
              ? "镜像站"
              : s.href === "/console/admin/runtimes"
                ? "应用"
                : s.href === "/console/admin/users"
                  ? isLite
                    ? "权限"
                    : "用户"
                  : "观测";
        const icon =
          s.href === "/console/admin/nodes" ? (
            <Cpu className="h-[18px] w-[18px]" />
          ) : s.href === "/console/admin/registry" ? (
            <Globe className="h-[18px] w-[18px]" />
          ) : s.href === "/console/admin/runtimes" ? (
            <LayoutGrid className="h-[18px] w-[18px]" />
          ) : s.href === "/console/admin/users" ? (
            <Users className="h-[18px] w-[18px]" />
          ) : (
            <Activity className="h-[18px] w-[18px]" />
          );
        const active = s.match ? s.match(pathname) : pathname === s.href || pathname.startsWith(`${s.href}/`);
        return { id: s.href, href: s.href, label: shortLabel, fullLabel: isLite && s.liteLabel ? s.liteLabel : s.label, icon, active };
      });
    }
    return workspaceSections.map((s) => {
      const icon =
        s.id === "servers" ? (
          <Server className="h-[18px] w-[18px]" />
        ) : s.id === "saves" ? (
          <Archive className="h-[18px] w-[18px]" />
        ) : s.id === "devices" ? (
          <Laptop className="h-[18px] w-[18px]" />
        ) : s.id === "usage" ? (
          <Gauge className="h-[18px] w-[18px]" />
        ) : s.id === "events" ? (
          <Bell className="h-[18px] w-[18px]" />
        ) : (
          <Users className="h-[18px] w-[18px]" />
        );
      const shortLabel =
        s.id === "devices" ? "设备" : s.id === "usage" ? "用量" : s.id === "events" ? "告警" : s.label;
      return { id: s.id, href: s.href, label: shortLabel, fullLabel: s.label, icon, active: s.match(pathname) };
    });
  }, [adminSections, inAdmin, isLite, pathname, workspaceSections]);

  const primaryMobileNav = mobileNavItems.length > 5 ? mobileNavItems.slice(0, 4) : mobileNavItems;
  const overflowMobileNav = mobileNavItems.length > 5 ? mobileNavItems.slice(4) : [];
  const overflowActive = overflowMobileNav.some((it) => it.active);

  useEffect(() => {
    setMoreNavOpen(false);
  }, [pathname]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setCmdOpen((v) => !v);
      }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, []);

  return (
    <>
      <header className="gp-console-topbar sticky top-0 z-50 border-b border-[#E3E6F2] bg-white/90 backdrop-blur-xl">
        <div className="mx-auto flex h-14 max-w-[1320px] items-center gap-1.5 px-3 sm:gap-2 sm:px-6">
          {/* Left: Brand + Breadcrumb Slash + Borderless Scope/Workspace Switcher */}
          <Link
            href={tenantRoute(tenant)}
            onClick={() => {
              logoClicksRef.current += 1;
              if (logoClicksRef.current >= 5) {
                logoClicksRef.current = 0;
                triggerConfetti(52);
                toast("success", t("彩蛋触发！祝开服大吉"));
              }
            }}
            className={cx("flex shrink-0 items-center gap-2 rounded-lg pr-0.5 transition-transform active:scale-[0.98]", focusRing)}
          >
            <LogoMark seasonalHat={showWinterHat} />
            <span className="hidden text-[14px] font-semibold tracking-tight text-[#14161F] sm:inline">
              {isLite ? "GamePanel Lite" : "GamePanel Cloud"}
            </span>
          </Link>

          <span className="text-[15px] font-light text-[#D5D9EA] select-none" aria-hidden>
            /
          </span>

          <WorkspaceSwitcher />

          {/* Center: Inline Primary Navigation (Admin sections or Workspace sections) */}
          <span className="mx-1 hidden h-4 w-px shrink-0 bg-[#E3E6F2] lg:inline-block" aria-hidden />

          <nav
            aria-label={inAdmin ? t("平台管理导航") : t("工作区导航")}
            className="hidden shrink-0 items-center gap-0.5 lg:flex"
          >
            {inAdmin
              ? adminSections.map((s) => {
                  const active = s.match ? s.match(pathname) : pathname === s.href || pathname.startsWith(`${s.href}/`);
                  const label = t(isLite && s.liteLabel ? s.liteLabel : s.label);
                  return (
                    <Link
                      key={s.href}
                      href={s.href}
                      aria-current={active ? "page" : undefined}
                      className={cx(
                        "relative inline-flex h-14 shrink-0 items-center whitespace-nowrap px-2.5 text-[13px] transition-colors",
                        active ? "font-semibold text-[#14161F]" : "font-medium text-[#5B6075] hover:text-[#14161F]",
                        focusRing,
                      )}
                    >
                      <span className={cx("rounded-md px-1.5 py-1 transition-colors", !active && "hover:bg-[#F1F3FB]")}>
                        {label}
                      </span>
                      {active && (
                        <motion.span
                          layoutId="gp-topbar-admin-nav"
                          transition={{ type: "spring", stiffness: 520, damping: 38 }}
                          aria-hidden
                          className="absolute inset-x-2.5 bottom-0 h-[2px] rounded-t-full bg-[var(--gp-accent)]"
                        />
                      )}
                    </Link>
                  );
                })
              : workspaceSections.map((s) => {
                  const active = s.match(pathname);
                  return (
                    <Link
                      key={s.id}
                      href={s.href}
                      aria-current={active ? "page" : undefined}
                      className={cx(
                        "relative inline-flex h-14 shrink-0 items-center whitespace-nowrap px-2.5 text-[13px] transition-colors",
                        active ? "font-semibold text-[#14161F]" : "font-medium text-[#5B6075] hover:text-[#14161F]",
                        focusRing,
                      )}
                    >
                      <span className={cx("rounded-md px-1.5 py-1 transition-colors", !active && "hover:bg-[#F1F3FB]")}>
                        {t(s.label)}
                      </span>
                      {active && (
                        <motion.span
                          layoutId="gp-topbar-ws-nav"
                          transition={{ type: "spring", stiffness: 520, damping: 38 }}
                          aria-hidden
                          className="absolute inset-x-2.5 bottom-0 h-[2px] rounded-t-full bg-[var(--gp-accent)]"
                        />
                      )}
                    </Link>
                  );
                })}
          </nav>

          {/* Right: Search (⌘K) + Language + Mobile Toolbox + Tasks + Notifications + User Avatar */}
          <div className="ml-auto flex shrink-0 items-center gap-1.5 sm:gap-2.5">
            <button
              type="button"
              aria-label={t("全局搜索")}
              onClick={() => setCmdOpen(true)}
              className={cx(
                "inline-flex h-8.5 w-8.5 shrink-0 items-center justify-center gap-2 whitespace-nowrap rounded-lg border border-[#E3E6F2] bg-[#F7F8FC] px-0 text-[13px] font-medium text-[#5B6075] transition-colors hover:border-[#B8C0E6] hover:bg-white hover:text-[#14161F] sm:w-auto sm:px-3",
                focusRing,
              )}
            >
              <Search className="h-3.5 w-3.5 shrink-0 text-[#5B6075]" aria-hidden="true" />
              <span className="hidden sm:inline">{t("搜索")}</span>
              <kbd className="hidden rounded border border-[#E3E6F2] bg-white px-1.5 py-0.5 font-mono text-[10px] font-medium text-[#8A90A6] md:inline">
                ⌘K
              </kbd>
            </button>

            <button
              type="button"
              aria-label={t("打开工具箱")}
              title={t("打开工具箱")}
              onClick={() => openFloatingToolbox({ menu: true })}
              className={cx(
                "inline-flex h-8.5 w-8.5 shrink-0 items-center justify-center rounded-lg border border-[#E3E6F2] bg-[#F7F8FC] text-[#5B6075] transition-colors hover:border-[#B8C0E6] hover:bg-white hover:text-[#14161F] lg:hidden",
                focusRing,
              )}
            >
              <Wrench className="h-3.5 w-3.5" aria-hidden="true" />
            </button>

            <TaskActivityMenu />

            {capabilities.features.alerts && <NotificationMenu />}

            <UserMenu />
          </div>
        </div>
      </header>

      {/* Mobile Bottom TabBar (< lg) */}
      <nav
        aria-label={inAdmin ? t("移动端平台管理导航") : t("移动端工作区导航")}
        className="fixed inset-x-0 bottom-0 z-40 border-t border-[#E3E6F2] bg-white/95 pb-[env(safe-area-inset-bottom)] backdrop-blur-xl lg:hidden"
      >
        <div
          className="mx-auto grid h-14 max-w-[640px] items-center px-1"
          style={{
            gridTemplateColumns: `repeat(${primaryMobileNav.length + (overflowMobileNav.length > 0 ? 1 : 0)}, minmax(0, 1fr))`,
          }}
        >
          {primaryMobileNav.map((item) => (
            <Link
              key={item.id}
              href={item.href}
              aria-current={item.active ? "page" : undefined}
              className={cx(
                "flex h-full flex-col items-center justify-center gap-0.5 rounded-lg text-[11px] transition-colors",
                item.active ? "font-semibold text-[var(--gp-accent)]" : "font-medium text-[#5B6075]",
                focusRing,
              )}
            >
              {item.icon}
              <span className="truncate">{t(item.label)}</span>
            </Link>
          ))}
          {overflowMobileNav.length > 0 && (
            <button
              type="button"
              aria-expanded={moreNavOpen}
              onClick={() => setMoreNavOpen((v) => !v)}
              className={cx(
                "flex h-full flex-col items-center justify-center gap-0.5 rounded-lg text-[11px] transition-colors",
                moreNavOpen || overflowActive ? "font-semibold text-[var(--gp-accent)]" : "font-medium text-[#5B6075]",
                focusRing,
              )}
            >
              <MoreHorizontal className="h-[18px] w-[18px]" />
              <span>{t("更多")}</span>
            </button>
          )}
        </div>
      </nav>

      {/* Mobile Bottom Overflow Sheet */}
      {moreNavOpen && overflowMobileNav.length > 0 && (
        <div className="fixed inset-0 z-50 lg:hidden">
          <div className="absolute inset-0 bg-[#14161F]/30 backdrop-blur-[2px]" onClick={() => setMoreNavOpen(false)} />
          <div
            role="dialog"
            aria-label={t("更多导航")}
            className="gp-modal-in fixed inset-x-0 bottom-0 rounded-t-2xl border-t border-[#E3E6F2] bg-white px-4 pb-[calc(1rem+env(safe-area-inset-bottom))] pt-3 shadow-[0_-16px_40px_-16px_rgba(20,22,31,0.3)]"
          >
            <div className="mb-3 flex items-center justify-between">
              <span className="text-sm font-semibold text-[#14161F]">{t("更多页面")}</span>
              <button
                type="button"
                aria-label={t("关闭")}
                onClick={() => setMoreNavOpen(false)}
                className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-[#5B6075] hover:bg-[#F2F4FA]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="grid grid-cols-2 gap-2">
              {overflowMobileNav.map((item) => (
                <Link
                  key={item.id}
                  href={item.href}
                  onClick={() => setMoreNavOpen(false)}
                  className={cx(
                    "flex items-center gap-2.5 rounded-xl border px-3 py-3 text-sm font-medium transition-colors",
                    item.active
                      ? "border-[var(--gp-accent)] bg-[var(--gp-accent-soft)] text-[var(--gp-accent)]"
                      : "border-[#E3E6F2] bg-[#FAFBFD] text-[#14161F] hover:bg-[#F2F4FA]",
                    focusRing,
                  )}
                >
                  {item.icon}
                  <span className="truncate">{t(item.fullLabel)}</span>
                </Link>
              ))}
            </div>
          </div>
        </div>
      )}

      <CommandMenu open={cmdOpen} onClose={() => setCmdOpen(false)} />
    </>
  );
}
