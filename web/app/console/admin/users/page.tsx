"use client";

import { FormEvent, useCallback, useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { useRouter } from "next/navigation";
import { Ban, Bell, CheckCircle2, Cpu, Pencil, Plus, Search, ShieldCheck, Trash2, X } from "lucide-react";
import { useConsole } from "../../ConsoleProvider";
import { useWebI18n, trWeb, trfWeb } from "../../../lib/i18n";
import { isSameDisplayIdentifier } from "../../lib/format";
import { errorMessage } from "../../lib/session";
import type { GlobalRoleItem, PolicyRule, UserItem } from "../../lib/types";
import { validateEmail, validateName } from "../../../components/console/admin/validation";
import { Avatar } from "../../../components/console/TopBar";
import {
  Badge,
  Button,
  Card,
  ConfirmDialog,
  EmptyState,
  Field,
  IconButton,
  Input,
  Modal,
  MoreMenu,
  PageHeader,
  PageTabs,
  Segmented,
  Select,
  Skeleton,
  Textarea,
} from "../../../components/console/ui";

type RoleCategory = "human" | "system";

const ROLE_META: Record<string, { title: string; desc: string; category: RoleCategory }> = {
  "platform-admin": {
    title: "平台管理员",
    desc: "拥有平台内所有集群级与工作区级资源的完整管理权限",
    category: "human",
  },
  "authenticated-user": {
    title: "平台认证用户",
    desc: "所有已登录账号的基础权限，允许查看所属工作区、应用市场与制品目录",
    category: "human",
  },
  "node-agent": {
    title: "计算节点代理",
    desc: "供宿主机节点代理使用，上报节点状态、执行预热任务并同步调度到本节点的服务器",
    category: "system",
  },
  "registry-worker": {
    title: "制品同步代理",
    desc: "供无状态制品同步工作节点使用，负责拉取游戏服务端与创意工坊模组并写入对象存储",
    category: "system",
  },
  "gateway-agent": {
    title: "边缘网关代理",
    desc: "供公网转发网关节点使用，同步转发配置并上报实时流量指标",
    category: "system",
  },
};

const BASE_RESOURCE_LABELS: Record<string, string> = {
  "*": "全部资源",
  nodes: "计算节点",
  gateways: "网络接入",
  exposures: "端口映射",
  prewarmjobs: "节点预热任务",
  tasks: "后台任务",
  runtimeclasses: "运行环境",
  apps: "应用市场",
  tenants: "工作区",
  instances: "游戏服务器",
  edgenodes: "本地设备",
  saves: "云存档",
  savearchives: "云存档",
  events: "操作审计",
  alerts: "监控告警",
  metering: "用量计量",
  quotachanges: "配额变更记录",
  resourceplans: "套餐规格",
  redeemcodes: "订阅兑换码",
  orders: "权益订单",
  redeem: "兑换激活",
  reclaim: "回收过期资源",
  logs: "运行日志",
  users: "平台用户",
  sessions: "登录会话",
  globalroles: "全局角色",
  globalrolebindings: "全局角色绑定",
  tenantroles: "工作区角色",
  tenantrolebindings: "工作区成员绑定",
  upstreams: "上游镜像源",
  repositories: "制品仓库",
  packages: "制品包目录",
  artifacts: "制品版本",
  blobs: "对象存储块",
  blobuploads: "对象上传会话",
  replicationpolicies: "同步策略",
};

const SUBRESOURCE_LABELS: Record<string, string> = {
  "*": "全部子资源",
  status: "状态",
  metrics: "监控指标",
  exec: "终端",
  log: "日志",
  files: "文件与备份",
  state: "启停控制",
  invites: "邀请",
  messages: "站内信",
  icon: "图标",
  "relay-metrics": "转发指标",
};

type CapabilityLabel = "完全控制" | "查看" | "创建" | "修改" | "删除";

interface GroupedModulePermission {
  key: string;
  module: string;
  subText: string;
  caps: CapabilityLabel[];
}

function verbsToCapabilities(verbs?: string[]): CapabilityLabel[] {
  const list = verbs || [];
  if (list.includes("*")) return ["完全控制"];
  const caps: CapabilityLabel[] = [];
  if (list.some((v) => v === "get" || v === "list" || v === "watch")) caps.push("查看");
  if (list.includes("create")) caps.push("创建");
  if (list.some((v) => v === "update" || v === "patch")) caps.push("修改");
  if (list.includes("delete")) caps.push("删除");
  return caps.length > 0 ? caps : ["查看"];
}

function mergeCapabilities(a: CapabilityLabel[], b: CapabilityLabel[]): CapabilityLabel[] {
  if (a.includes("完全控制") || b.includes("完全控制")) return ["完全控制"];
  const set = new Set<CapabilityLabel>([...a, ...b]);
  const order: CapabilityLabel[] = ["查看", "创建", "修改", "删除"];
  return order.filter((c) => set.has(c));
}

function groupRoleRulesByModule(rules?: PolicyRule[]): GroupedModulePermission[] {
  const list = rules || [];
  const map = new Map<
    string,
    { module: string; subs: Set<string>; scopedNames: Set<string>; caps: CapabilityLabel[] }
  >();

  for (const rule of list) {
    const caps = verbsToCapabilities(rule.verbs);
    const scoped = (rule.resourceNames || []).filter(Boolean);
    for (const rawRes of rule.resources || []) {
      if (!rawRes) continue;
      if (rawRes === "*") {
        const apiKey =
          !rule.apiGroups || rule.apiGroups.includes("*")
            ? "全平台全部资源"
            : rule.apiGroups.includes("registry.gamepanel.io")
              ? "制品仓库全部资源"
              : "全部资源";
        const key = `*:${apiKey}`;
        const prev = map.get(key) || {
          module: trWeb(apiKey),
          subs: new Set<string>(),
          scopedNames: new Set<string>(),
          caps: [],
        };
        prev.caps = mergeCapabilities(prev.caps, caps);
        map.set(key, prev);
        continue;
      }
      const [base, sub] = rawRes.split("/", 2);
      const moduleName = BASE_RESOURCE_LABELS[base] ? trWeb(BASE_RESOURCE_LABELS[base]) : base;
      const prev = map.get(base) || {
        module: moduleName,
        subs: new Set<string>(),
        scopedNames: new Set<string>(),
        caps: [],
      };
      if (sub) {
        prev.subs.add(SUBRESOURCE_LABELS[sub] ? trWeb(SUBRESOURCE_LABELS[sub]) : sub);
      }
      for (const n of scoped) prev.scopedNames.add(n);
      prev.caps = mergeCapabilities(prev.caps, caps);
      map.set(base, prev);
    }
  }

  return Array.from(map.entries()).map(([key, item]) => {
    const parts: string[] = [];
    if (item.subs.size > 0) parts.push(trfWeb("含{items}", { items: Array.from(item.subs).join(trWeb("、")) }));
    if (item.scopedNames.size > 0) parts.push(trfWeb("仅限 {items}", { items: Array.from(item.scopedNames).join(", ") }));
    return {
      key,
      module: item.module,
      subText: parts.join(" · "),
      caps: item.caps,
    };
  });
}

function classifyRoleAccess(rules?: PolicyRule[]): {
  label: string;
  tone: "accent" | "warning" | "neutral";
} {
  const allVerbs = (rules || []).flatMap((r) => r.verbs || []);
  if (allVerbs.includes("*")) return { label: trWeb("完全控制"), tone: "accent" };
  if (allVerbs.some((v) => v === "create" || v === "update" || v === "patch" || v === "delete")) {
    return { label: trWeb("读写变更"), tone: "warning" };
  }
  return { label: trWeb("只读访问"), tone: "neutral" };
}

function summarizeRoleScope(rules?: PolicyRule[]): string {
  const grouped = groupRoleRulesByModule(rules);
  if (grouped.length === 0) return trWeb("无权限策略");
  if (grouped.some((g) => g.key.startsWith("*:"))) {
    return grouped[0].key === "*:全平台全部资源" ? trWeb("全部资源") : grouped[0].module;
  }
  return trfWeb("覆盖 {count} 个模块", { count: grouped.length });
}

const USER_STATE: Record<string, { label: string; tone: "success" | "warning" | "danger" | "neutral" }> = {
  Active: { label: "正常", tone: "success" },
  Disabled: { label: "已停用", tone: "neutral" },
  Locked: { label: "已锁定", tone: "danger" },
};

function RolePolicyDrawer({
  role,
  onClose,
}: {
  role: GlobalRoleItem | null;
  onClose: () => void;
}) {
  const { t } = useWebI18n();
  const [mode, setMode] = useState<"readable" | "raw">("readable");

  useEffect(() => {
    if (!role) return;
    setMode("readable");
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [role, onClose]);

  if (!role || typeof document === "undefined") return null;

  const meta = ROLE_META[role.metadata.name];
  const category: RoleCategory =
    meta?.category || (role.metadata.name.includes("agent") || role.metadata.name.includes("worker") ? "system" : "human");
  const rules = role.rules || [];
  const grouped = groupRoleRulesByModule(rules);
  const scopeText = summarizeRoleScope(rules);

  const capBadgeCls = (cap: CapabilityLabel) => {
    if (cap === "完全控制") return "border-[#C7D2FE] bg-[#EEF1FF] text-[#2B3AE8]";
    if (cap === "创建" || cap === "修改") return "border-[#DCE2FF] bg-[#EEF1FF]/75 text-[#2B3AE8]";
    if (cap === "删除") return "border-[#FECDCA] bg-[#FEF3F2] text-[#B42318]";
    return "border-[#E3E6F2] bg-[#F4F6FB] text-[#4B556B]";
  };

  return createPortal(
    <div
      className="gp-fade-in fixed inset-0 z-50 flex justify-end bg-[#14161F]/22 backdrop-blur-[1px]"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={meta ? t(meta.title) : role.metadata.name}
        onClick={(e) => e.stopPropagation()}
        className="gp-drawer-in flex h-full w-[min(480px,100vw)] flex-col border-l border-[#E3E6F2] bg-[#FAFBFD] shadow-2xl"
      >
        <div className="flex h-13 shrink-0 items-center justify-between gap-3 border-b border-[#E6E8F0] bg-white px-5">
          <div className="flex min-w-0 items-center gap-2">
            <h3 className="truncate text-sm font-semibold text-[#14161F]">
              {meta ? t(meta.title) : role.metadata.name}
            </h3>
            <span className="shrink-0 rounded bg-[#F1F3FB] px-1.5 py-0.5 font-mono text-[11px] text-[#5B6075]">
              {role.metadata.name}
            </span>
          </div>
          <button
            type="button"
            aria-label={t("关闭角色详情")}
            onClick={onClose}
            className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-[#697089] transition-colors hover:bg-[#F1F3F9] hover:text-[#14161F]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex-1 space-y-4 overflow-y-auto p-5 text-xs">
          <div className="rounded-xl border border-[#EEF0F7] bg-white p-4">
            <div className="flex flex-wrap items-center gap-2">
              <span
                className={`rounded px-1.5 py-0.5 text-[11px] font-medium ${
                  category === "human"
                    ? "bg-[var(--gp-accent-soft)] text-[var(--gp-accent)]"
                    : "bg-[#F1F5F9] text-[#475569]"
                }`}
              >
                {category === "human" ? t("用户角色") : t("系统组件")}
              </span>
              <span className="rounded bg-[#F4F6FB] px-1.5 py-0.5 text-[11px] font-medium text-[#5B6075]">
                {t("系统内置 · 只读")}
              </span>
              <span className="ml-auto tabular-nums text-[#8A90A6]">{scopeText}</span>
            </div>
            <p className="mt-2.5 leading-relaxed text-[#4B556B]">
              {meta ? t(meta.desc) : role.description || t("暂无角色用途说明。")}
            </p>
          </div>

          <div className="flex items-center justify-between">
            <span className="font-semibold text-[#3D4258]">{t("权限明细")}</span>
            <div className="inline-flex rounded-lg bg-[#EEF0F7]/90 p-0.5 text-[11px]">
              <button
                type="button"
                onClick={() => setMode("readable")}
                className={`rounded-md px-2.5 py-1 font-medium transition-colors ${
                  mode === "readable"
                    ? "bg-white text-[#14161F] shadow-xs"
                    : "text-[#697089] hover:text-[#14161F]"
                }`}
              >
                {t("按模块视图")}
              </button>
              <button
                type="button"
                onClick={() => setMode("raw")}
                className={`rounded-md px-2.5 py-1 font-medium transition-colors ${
                  mode === "raw"
                    ? "bg-white text-[#14161F] shadow-xs"
                    : "text-[#697089] hover:text-[#14161F]"
                }`}
              >
                {t("原始 RBAC")}
              </button>
            </div>
          </div>

          {rules.length === 0 ? (
            <div className="rounded-xl border border-[#EEF0F7] bg-white p-6 text-center text-[#8A90A6]">
              {t("该角色暂未配置任何权限策略")}
            </div>
          ) : mode === "readable" ? (
            <div className="divide-y divide-[#EEF0F7] overflow-hidden rounded-xl border border-[#EEF0F7] bg-white">
              {grouped.map((g) => (
                <div
                  key={g.key}
                  className="flex items-center justify-between gap-3 px-4 py-3"
                >
                  <div className="min-w-0">
                    <div className="text-[13px] font-medium text-[#14161F]">{g.module}</div>
                    {g.subText && (
                      <div className="mt-0.5 truncate text-[11.5px] text-[#8A90A6]">
                        {g.subText}
                      </div>
                    )}
                  </div>
                  <div className="flex shrink-0 flex-wrap justify-end gap-1">
                    {g.caps.map((cap) => (
                      <span
                        key={cap}
                        className={`rounded-md border px-2 py-0.5 text-[11px] font-medium ${capBadgeCls(cap)}`}
                      >
                        {t(cap)}
                      </span>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <div className="space-y-2.5">
              {rules.map((r, idx) => (
                <div
                  key={idx}
                  className="rounded-xl border border-[#EEF0F7] bg-white p-3.5 font-mono text-[11.5px]"
                >
                  <div className="mb-1.5 flex items-center justify-between text-[#8A90A6]">
                    <span>Rule #{idx + 1}</span>
                    <span>{(r.apiGroups || ["*"]).join(", ")}</span>
                  </div>
                  <div className="break-words text-[#14161F]">
                    <span className="text-[#8A90A6]">resources: </span>
                    {(r.resources || []).join(", ") || "*"}
                  </div>
                  <div className="mt-1 break-words text-[var(--gp-accent)]">
                    <span className="text-[#8A90A6]">verbs: </span>
                    {(r.verbs || []).join(", ") || "*"}
                  </div>
                  {r.resourceNames && r.resourceNames.length > 0 && (
                    <div className="mt-1 break-words text-[#5B6075]">
                      <span className="text-[#8A90A6]">resourceNames: </span>
                      {r.resourceNames.join(", ")}
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>,
    document.body,
  );
}

export default function AdminUsersPage() {
  const { users, globalRoles, globalRoleBindings, userName, loading, apiFetch, toast, reload, capabilities } = useConsole();
  const { t, tf } = useWebI18n();
  const router = useRouter();
  const hasMultiTenant = Boolean(capabilities.features.multiTenant);
  const hasAlerts = Boolean(capabilities.features.alerts);
  const [activeTab, setActiveTab] = useState<"users" | "roles">("users");

  useEffect(() => {
    if (typeof window === "undefined") return;
    const t = new URLSearchParams(window.location.search).get("tab");
    if (t === "roles") setActiveTab("roles");
  }, []);
  const [searchQuery, setSearchQuery] = useState("");
  const [roleFilter, setRoleFilter] = useState<"all" | "admin" | "member">("all");
  const [roleCategoryFilter, setRoleCategoryFilter] = useState<"all" | RoleCategory>("all");
  const [selectedRole, setSelectedRole] = useState<GlobalRoleItem | null>(null);

  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [touched, setTouched] = useState(false);
  const [busy, setBusy] = useState(false);
  const [stateBusy, setStateBusy] = useState<string | null>(null);
  const [roleBusy, setRoleBusy] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<UserItem | null>(null);
  const [deleting, setDeleting] = useState(false);

  const [editUser, setEditUser] = useState<UserItem | null>(null);
  const [editDisplayName, setEditDisplayName] = useState("");
  const [editEmail, setEditEmail] = useState("");
  const [editNewPassword, setEditNewPassword] = useState("");
  const [editTouched, setEditTouched] = useState(false);
  const [editBusy, setEditBusy] = useState(false);

  const [notifyOpen, setNotifyOpen] = useState(false);
  const [notifyTarget, setNotifyTarget] = useState<string>("*");
  const [notifyCategory, setNotifyCategory] = useState<string>("system");
  const [notifyTitle, setNotifyTitle] = useState("");
  const [notifyContent, setNotifyContent] = useState("");
  const [notifyActionUrl, setNotifyActionUrl] = useState("");
  const [notifyBusy, setNotifyBusy] = useState(false);

  function openSendNotify(targetUser = "*") {
    setNotifyTarget(targetUser);
    setNotifyCategory("system");
    setNotifyTitle("");
    setNotifyContent("");
    setNotifyActionUrl("");
    setNotifyOpen(true);
  }

  function closeSendNotify() {
    if (notifyBusy) return;
    setNotifyOpen(false);
  }

  async function submitSendNotify(e: FormEvent) {
    e.preventDefault();
    const title = notifyTitle.trim();
    const content = notifyContent.trim();
    if (!title || !content) {
      toast("error", t("请填写通知标题与通知内容"));
      return;
    }
    setNotifyBusy(true);
    try {
      const endpointUser = notifyTarget === "*" ? userName || "admin" : notifyTarget;
      const actionLabelMap: Record<string, string> = {
        "/console": t("前往服务器列表"),
        "/console?to=usage": t("查看用量配额"),
        "/console?to=events": t("查看审计告警"),
        "/console/settings": t("前往个人设置"),
      };
      const res = await apiFetch(
        `/apis/iam.gamepanel.io/v1/users/${encodeURIComponent(endpointUser)}/messages`,
        {
          method: "POST",
          body: JSON.stringify({
            action: "send",
            ids: notifyTarget === "*" ? ["*"] : [notifyTarget],
            category: notifyCategory,
            title,
            content,
            actionUrl: notifyActionUrl || undefined,
            actionLabel: notifyActionUrl ? actionLabelMap[notifyActionUrl] || t("前往查看") : undefined,
          }),
        },
      );
      if (!res.ok) throw new Error(await errorMessage(res, t("发送消息通知失败")));
      toast(
        "success",
        notifyTarget === "*" ? t("已向全体用户发送消息通知") : tf("已向用户 {user} 发送消息通知", { user: notifyTarget }),
      );
      if (typeof window !== "undefined") {
        window.dispatchEvent(new CustomEvent("gp:messages-updated"));
      }
      setNotifyBusy(false);
      setNotifyOpen(false);
    } catch (err) {
      toast("error", err instanceof Error ? err.message : t("发送消息通知失败"));
      setNotifyBusy(false);
    }
  }

  const editEmailError = validateEmail(editEmail);
  const editPasswordError = editNewPassword && editNewPassword.length < 8 ? t("新密码至少 8 位") : "";

  const visibleRoles = useMemo(() => {
    const order = ["platform-admin", "authenticated-user", "node-agent", "registry-worker", "gateway-agent"];
    return globalRoles
      .filter((r) => !r.metadata.name.startsWith("user-self-"))
      .sort((a, b) => {
        const ia = order.indexOf(a.metadata.name);
        const ib = order.indexOf(b.metadata.name);
        if (ia !== -1 && ib !== -1) return ia - ib;
        if (ia !== -1) return -1;
        if (ib !== -1) return 1;
        return a.metadata.name.localeCompare(b.metadata.name);
      });
  }, [globalRoles]);

  const filteredRoles = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return visibleRoles.filter((r) => {
      const meta = ROLE_META[r.metadata.name];
      const cat: RoleCategory =
        meta?.category ||
        (r.metadata.name.includes("agent") || r.metadata.name.includes("worker")
          ? "system"
          : "human");
      if (roleCategoryFilter !== "all" && cat !== roleCategoryFilter) return false;
      if (!q) return true;
      const title = (meta ? t(meta.title) : "").toLowerCase();
      const desc = (meta ? t(meta.desc) : r.description || "").toLowerCase();
      return (
        r.metadata.name.toLowerCase().includes(q) ||
        title.includes(q) ||
        desc.includes(q)
      );
    });
  }, [visibleRoles, roleCategoryFilter, searchQuery, t]);

  const adminBindingsByUser = useCallback(
    (uname: string) =>
      globalRoleBindings.filter(
        (b) =>
          b.roleRef?.name === "platform-admin" &&
          (b.subjects || []).some((s) => s.kind === "User" && s.name === uname),
      ),
    [globalRoleBindings],
  );

  const filteredUsers = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return users.filter((u) => {
      const uname = u.metadata.name;
      const isBuiltInAdmin = uname === "admin";
      const isPlatformAdmin = isBuiltInAdmin || adminBindingsByUser(uname).length > 0;
      if (roleFilter === "admin" && !isPlatformAdmin) return false;
      if (roleFilter === "member" && isPlatformAdmin) return false;
      if (!q) return true;
      const dname = (u.spec?.displayName || "").toLowerCase();
      const mail = (u.spec?.email || "").toLowerCase();
      return uname.toLowerCase().includes(q) || dname.includes(q) || mail.includes(q);
    });
  }, [users, searchQuery, roleFilter, adminBindingsByUser]);

  function openEditUser(u: UserItem) {
    setEditUser(u);
    setEditDisplayName(u.spec?.displayName || "");
    setEditEmail(u.spec?.email || "");
    setEditNewPassword("");
    setEditTouched(false);
  }

  const editUserDirty =
    !!editUser &&
    (editDisplayName.trim() !== (editUser.spec?.displayName || "").trim() ||
      editEmail.trim() !== (editUser.spec?.email || "").trim() ||
      editNewPassword.trim().length > 0);

  function closeEditUser() {
    if (editBusy) return;
    setEditUser(null);
    setEditDisplayName("");
    setEditEmail("");
    setEditNewPassword("");
    setEditTouched(false);
  }

  async function submitEditUser(e: FormEvent) {
    e.preventDefault();
    if (!editUser) return;
    setEditTouched(true);
    if (editEmailError || editPasswordError) return;
    const uname = editUser.metadata.name;
    setEditBusy(true);
    try {
      const specPatch: Record<string, string> = {
        displayName: editDisplayName.trim(),
        email: editEmail.trim(),
      };
      if (editNewPassword.trim()) {
        specPatch.password = editNewPassword;
      }
      const res = await apiFetch(`/apis/iam.gamepanel.io/v1/users/${encodeURIComponent(uname)}`, {
        method: "PATCH",
        body: JSON.stringify({ spec: specPatch }),
      });
      if (!res.ok) throw new Error(await errorMessage(res, t("保存用户资料失败")));
      toast(
        "success",
        editNewPassword.trim()
          ? tf("已更新用户 {user} 的资料并重置密码", { user: uname })
          : tf("已更新用户 {user} 的资料", { user: uname }),
      );
      setEditBusy(false);
      closeEditUser();
      await reload();
    } catch (err) {
      toast("error", err instanceof Error ? err.message : t("保存用户资料失败"));
      setEditBusy(false);
    }
  }

  async function togglePlatformAdmin(u: UserItem) {
    const uname = u.metadata.name;
    const matched = adminBindingsByUser(uname);
    setRoleBusy(uname);
    try {
      if (matched.length > 0) {
        for (const b of matched) {
          const rest = (b.subjects || []).filter((s) => !(s.kind === "User" && s.name === uname));
          if (rest.length === 0) {
            const res = await apiFetch(
              `/apis/iam.gamepanel.io/v1/globalrolebindings/${encodeURIComponent(b.metadata.name)}`,
              {
                method: "DELETE",
              },
            );
            if (!res.ok) throw new Error(await errorMessage(res, t("取消管理员权限失败")));
          } else {
            const res = await apiFetch(
              `/apis/iam.gamepanel.io/v1/globalrolebindings/${encodeURIComponent(b.metadata.name)}`,
              {
                method: "PUT",
                body: JSON.stringify({ ...b, subjects: rest }),
              },
            );
            if (!res.ok) throw new Error(await errorMessage(res, t("取消管理员权限失败")));
          }
        }
        toast("success", tf("已取消 {user} 的平台管理员权限", { user: uname }));
      } else {
        const bindingName = `${uname}-platform-admin`;
        const res = await apiFetch("/apis/iam.gamepanel.io/v1/globalrolebindings", {
          method: "POST",
          body: JSON.stringify({
            apiVersion: "iam.gamepanel.io/v1",
            kind: "GlobalRoleBinding",
            metadata: { name: bindingName },
            roleRef: { name: "platform-admin" },
            subjects: [{ kind: "User", name: uname }],
          }),
        });
        if (!res.ok) throw new Error(await errorMessage(res, t("授予管理员权限失败")));
        toast("success", tf("已将 {user} 设为平台管理员", { user: uname }));
      }
      await reload();
    } catch (err) {
      toast("error", err instanceof Error ? err.message : t("修改管理员权限失败"));
    } finally {
      setRoleBusy(null);
    }
  }

  const errors = {
    name: validateName(name, t("用户名")),
    email: validateEmail(email),
    password: !password ? t("请设置初始密码") : password.length < 8 ? t("密码至少 8 位") : "",
  };
  const hasErrors = Object.values(errors).some(Boolean);

  function close() {
    if (busy) return;
    setOpen(false);
    setName("");
    setEmail("");
    setPassword("");
    setTouched(false);
  }

  async function toggleUserState(u: UserItem) {
    const nextState = u.spec?.state === "Disabled" ? "Active" : "Disabled";
    setStateBusy(u.metadata.name);
    try {
      const res = await apiFetch(`/apis/iam.gamepanel.io/v1/users/${encodeURIComponent(u.metadata.name)}`, {
        method: "PUT",
        body: JSON.stringify({
          ...u,
          spec: { ...u.spec, state: nextState },
        }),
      });
      if (!res.ok) throw new Error(await errorMessage(res, t("更新用户状态失败")));
      toast(
        "success",
        nextState === "Active"
          ? tf("用户 {user} 已启用", { user: u.metadata.name })
          : tf("用户 {user} 已停用", { user: u.metadata.name }),
      );
      await reload();
    } catch (err) {
      toast("error", err instanceof Error ? err.message : t("更新用户状态失败"));
    } finally {
      setStateBusy(null);
    }
  }

  async function confirmDelete() {
    if (!deleteTarget) return;
    const uname = deleteTarget.metadata.name;
    setDeleting(true);
    try {
      const res = await apiFetch(`/apis/iam.gamepanel.io/v1/users/${encodeURIComponent(uname)}`, { method: "DELETE" });
      if (!res.ok) throw new Error(await errorMessage(res, t("删除用户失败")));
      toast("success", tf("用户 {user} 已删除", { user: uname }));
      setDeleteTarget(null);
      await reload();
    } catch (err) {
      toast("error", err instanceof Error ? err.message : t("删除用户失败"));
    } finally {
      setDeleting(false);
    }
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    setTouched(true);
    if (hasErrors) return;
    const username = name.trim();
    setBusy(true);
    try {
      const res = await apiFetch("/apis/iam.gamepanel.io/v1/users", {
        method: "POST",
        body: JSON.stringify({
          apiVersion: "iam.gamepanel.io/v1",
          kind: "User",
          metadata: { name: username },
          spec: { email: email.trim(), password, state: "Active" },
        }),
      });
      if (!res.ok) throw new Error(await errorMessage(res, t("创建用户失败，请检查填写内容后重试")));
      toast("success", tf("用户 {user} 已创建", { user: username }));
      setBusy(false);
      close();
      await reload();
    } catch (err) {
      toast("error", err instanceof Error ? err.message : t("创建用户失败"));
      setBusy(false);
    }
  }

  return (
    <div>
      {/* Locked PageHeader: exact same structure across both tabs */}
      <PageHeader
        mobileStackActions={hasAlerts}
        title={hasMultiTenant ? t("用户与组织") : t("用户权限")}
        description={
          <span className="inline-flex flex-wrap items-center gap-x-3 gap-y-1 tabular-nums">
            <span>
              {t("平台账号")} <strong className="font-semibold text-[#14161F]">{users.length}</strong>
            </span>
            <span className="h-3 w-px bg-[#DDE1EE]" aria-hidden="true" />
            <span>
              {t("全局角色")}{" "}
              <strong className="font-semibold text-[#14161F]">{visibleRoles.length}</strong>
            </span>
          </span>
        }
        actions={
          <div className="flex flex-wrap items-center gap-2">
            {hasAlerts && (
              <Button variant="secondary" icon={<Bell className="h-4 w-4" />} onClick={() => openSendNotify("*")}>
                {t("发送通知")}
              </Button>
            )}
            <Button variant="primary" icon={<Plus className="h-4 w-4" />} onClick={() => setOpen(true)}>
              {t("新建用户")}
            </Button>
          </div>
        }
      />

      <PageTabs<"users" | "roles" | "tenants" | "metering">
        className="mb-5"
        label={t("用户与组织视图切换")}
        value={activeTab}
        onChange={(nextTab) => {
          if (nextTab === "tenants") {
            router.push("/console/admin/tenants");
            return;
          }
          if (nextTab === "metering") {
            router.push("/console/admin/tenants?tab=metering");
            return;
          }
          setActiveTab(nextTab);
          setSearchQuery("");
          if (typeof window !== "undefined") {
            const sp = new URLSearchParams(window.location.search);
            if (nextTab === "users") sp.delete("tab");
            else sp.set("tab", nextTab);
            const qs = sp.toString();
            window.history.replaceState(
              window.history.state,
              "",
              qs ? `${window.location.pathname}?${qs}` : window.location.pathname,
            );
          }
        }}
        items={[
          { value: "users", label: t("平台用户") },
          { value: "roles", label: t("全局角色") },
          ...(hasMultiTenant
            ? [
                { value: "tenants" as const, label: t("工作区") },
                { value: "metering" as const, label: t("用量计量") },
              ]
            : []),
        ]}
      />

      <search aria-label={t("用户与角色筛选")} className="mb-5 flex min-h-10 flex-wrap items-center justify-between gap-2.5 sm:gap-3">
        <div className="order-2 max-w-full overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden sm:order-1">
          {activeTab === "users" ? (
            <Segmented
              label={t("按角色筛选用户")}
              value={roleFilter}
              onChange={(v) => setRoleFilter(v as "all" | "admin" | "member")}
              items={[
                { value: "all", label: t("全部") },
                { value: "admin", label: t("平台管理员") },
                { value: "member", label: t("普通用户") },
              ]}
            />
          ) : (
            <Segmented
              label={t("按分类筛选角色")}
              value={roleCategoryFilter}
              onChange={(v) => setRoleCategoryFilter(v as "all" | RoleCategory)}
              items={[
                { value: "all", label: t("全部") },
                { value: "human", label: t("用户角色") },
                { value: "system", label: t("系统组件") },
              ]}
            />
          )}
        </div>

        <div className="order-1 relative w-full sm:order-2 sm:w-72">
          <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[#8A90A6]" />
          <Input
            type="search"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder={
              activeTab === "users"
                ? t("搜索用户名、显示名或邮箱...")
                : t("搜索角色名称、标识或用途...")
            }
            className="pl-10"
          />
        </div>
      </search>

      <Card className="flex flex-col overflow-hidden sm:min-h-[460px]">

        {activeTab === "users" ? (
          loading && users.length === 0 ? (
            <div className="space-y-3 p-6">
              {[0, 1, 2].map((i) => (
                <Skeleton key={i} className="h-14" />
              ))}
            </div>
          ) : filteredUsers.length === 0 ? (
            <div className="flex flex-1 items-center justify-center sm:min-h-[380px]">
              <EmptyState
                image={null}
                title={users.length === 0 ? t("还没有用户") : t("没有匹配的用户")}
                body={
                  users.length === 0
                    ? t("创建账号后，用户即可登录控制台。")
                    : t("请尝试调整搜索关键词或角色筛选条件。")
                }
              />
            </div>
          ) : (
            <div className="gp-content-in flex-1">
              <div className="hidden border-b border-[#EEF0F7] bg-[#FAFBFD]/70 px-5 py-2.5 text-xs font-medium text-[#697089] md:grid md:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)_110px_220px] md:items-center md:gap-4">
                <span>{t("账号信息")}</span>
                <span>{t("平台角色")}</span>
                <span>{t("状态")}</span>
                <span className="text-right">{t("操作")}</span>
              </div>
              <ul className="divide-y divide-[#EEF0F7]">
                {filteredUsers.map((u) => {
                  const st = USER_STATE[u.spec?.state || "Active"] ?? {
                    label: u.spec?.state || "—",
                    tone: "neutral" as const,
                  };
                  const isSelf = u.metadata.name === userName;
                  const isBuiltInAdmin = u.metadata.name === "admin";
                  const isPlatformAdmin = isBuiltInAdmin || adminBindingsByUser(u.metadata.name).length > 0;
                  const disabled = u.spec?.state === "Disabled";

                  return (
                    <li
                      key={u.metadata.name}
                      className="flex flex-col gap-3 px-4 py-4 transition-colors hover:bg-[#FAFBFD] sm:px-5 md:grid md:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)_110px_220px] md:items-center md:gap-4"
                    >
                      <div className="flex min-w-0 items-center justify-between gap-3 md:contents">
                        <div className="flex min-w-0 items-center gap-3">
                          <Avatar name={u.metadata.name} size={38} round />
                          <div className="min-w-0">
                            <div className="flex flex-wrap items-baseline gap-1.5">
                              <span className="truncate text-[13.5px] font-semibold text-[#14161F]">
                                {u.spec?.displayName?.trim() &&
                                !isSameDisplayIdentifier(u.spec.displayName, u.metadata.name)
                                  ? `${u.spec.displayName.trim()} (${u.metadata.name})`
                                  : u.spec?.displayName?.trim() || u.metadata.name}
                              </span>
                              {isSelf && <span className="text-xs text-[#8A90A6]">· {t("当前账号")}</span>}
                            </div>
                            <div className="truncate text-xs text-[#8A90A6]">
                              {u.spec?.email || t("未填写邮箱")}
                            </div>
                          </div>
                        </div>

                        <div className="shrink-0 md:order-3">
                          <Badge tone={st.tone}>{t(st.label)}</Badge>
                        </div>
                      </div>

                      <div className="flex items-center justify-between gap-2 border-t border-[#F1F3FA] pt-2.5 md:contents">
                        <div className="flex items-center gap-1.5 text-[13px] md:order-2">
                          {isPlatformAdmin ? (
                            <>
                              <ShieldCheck className="h-4 w-4 shrink-0 text-[var(--gp-accent)]" />
                              <span className="font-medium text-[#14161F]">
                                {isBuiltInAdmin ? t("内置管理员") : t("平台管理员")}
                              </span>
                            </>
                          ) : (
                            <span className="text-[#5B6075]">{t("普通用户")}</span>
                          )}
                        </div>

                        <div className="flex items-center justify-end gap-1.5 md:order-4">
                        {!isSelf && !isBuiltInAdmin && (
                          <Button
                            size="sm"
                            variant="secondary"
                            disabled={roleBusy === u.metadata.name}
                            onClick={() => void togglePlatformAdmin(u)}
                          >
                            {isPlatformAdmin ? t("取消管理员") : t("设为管理员")}
                          </Button>
                        )}
                        <IconButton
                          label={tf("编辑用户 {user} 资料与密码", { user: u.metadata.name })}
                          onClick={() => openEditUser(u)}
                        >
                          <Pencil className="h-4 w-4" />
                        </IconButton>
                        <MoreMenu
                          label={tf("更多操作 ({user})", { user: u.metadata.name })}
                          items={[
                            {
                              label: t("发送消息通知"),
                              icon: <Bell className="h-4 w-4" />,
                              onSelect: () => openSendNotify(u.metadata.name),
                            },
                            ...(!isSelf && !isBuiltInAdmin
                              ? [
                                  {
                                    label: disabled ? t("启用账号") : t("停用账号"),
                                    icon: disabled ? (
                                      <CheckCircle2 className="h-4 w-4 text-[#1F9D55]" />
                                    ) : (
                                      <Ban className="h-4 w-4" />
                                    ),
                                    disabled: stateBusy === u.metadata.name,
                                    onSelect: () => void toggleUserState(u),
                                  },
                                  {
                                    label: t("删除用户"),
                                    icon: <Trash2 className="h-4 w-4" />,
                                    danger: true,
                                    onSelect: () => setDeleteTarget(u),
                                  },
                                ]
                              : []),
                          ]}
                        />
                        </div>
                      </div>
                    </li>
                  );
                })}
              </ul>
            </div>
          )
        ) : loading && visibleRoles.length === 0 ? (
          <div className="space-y-3 p-6">
            {[0, 1, 2].map((i) => (
              <Skeleton key={i} className="h-16" />
            ))}
          </div>
        ) : filteredRoles.length === 0 ? (
          <div className="flex flex-1 items-center justify-center sm:min-h-[380px]">
            <EmptyState
              image={null}
              title={visibleRoles.length === 0 ? t("还没有全局角色") : t("没有匹配的全局角色")}
              body={t("请尝试切换身份类型筛选或更换搜索关键词。")}
            />
          </div>
        ) : (
          <div className="gp-content-in flex-1">
            <div className="hidden grid-cols-[minmax(0,1.9fr)_100px_104px_124px_72px] items-center gap-4 border-b border-[#EEF0F7] bg-[#FAFBFD]/70 px-5 py-2.5 text-xs font-medium text-[#697089] lg:grid">
              <span>{t("角色名称")}</span>
              <span>{t("身份类型")}</span>
              <span>{t("最高权限")}</span>
              <span>{t("覆盖范围")}</span>
              <span className="text-right">{t("操作")}</span>
            </div>
            <div className="divide-y divide-[#EEF0F7]">
              {filteredRoles.map((r) => {
                const meta = ROLE_META[r.metadata.name];
                const category: RoleCategory =
                  meta?.category ||
                  (r.metadata.name.includes("agent") || r.metadata.name.includes("worker")
                    ? "system"
                    : "human");
                const access = classifyRoleAccess(r.rules);
                const scopeSummary = summarizeRoleScope(r.rules);

                return (
                  <div
                    key={r.metadata.name}
                    onClick={() => setSelectedRole(r)}
                    className="group grid cursor-pointer grid-cols-1 items-center gap-3 px-5 py-4 transition-colors hover:bg-[#FAFBFD] lg:grid-cols-[minmax(0,1.9fr)_100px_104px_124px_72px] lg:gap-4"
                  >
                    <div className="flex min-w-0 items-center gap-3.5">
                      <span
                        className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl ${
                          category === "human"
                            ? "bg-[var(--gp-accent-soft)] text-[var(--gp-accent)]"
                            : "bg-[#F1F5F9] text-[#475569]"
                        }`}
                      >
                        {category === "human" ? (
                          <ShieldCheck className="h-4 w-4" />
                        ) : (
                          <Cpu className="h-4 w-4" />
                        )}
                      </span>
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <span className="truncate text-[13.5px] font-semibold text-[#14161F]">
                            {meta ? t(meta.title) : r.metadata.name}
                          </span>
                          <span className="shrink-0 font-mono text-xs text-[#8A90A6]">
                            {r.metadata.name}
                          </span>
                        </div>
                        <p className="mt-0.5 truncate text-xs text-[#697089]">
                          {meta ? t(meta.desc) : r.description || t("暂无描述")}
                        </p>
                        <div className="mt-1.5 flex flex-wrap items-center gap-1.5 text-[11px] lg:hidden">
                          <span className="rounded bg-[#F2F4FA] px-1.5 py-0.5 text-[#4B556B]">
                            {category === "human" ? t("用户角色") : t("系统组件")}
                          </span>
                          <Badge tone={access.tone}>{access.label}</Badge>
                          <span className="text-[#5B6075]">{scopeSummary}</span>
                        </div>
                      </div>
                    </div>

                    <div className="hidden whitespace-nowrap text-xs text-[#4B556B] lg:block">
                      {category === "human" ? t("用户角色") : t("系统组件")}
                    </div>

                    <div className="hidden lg:block">
                      <Badge tone={access.tone}>{access.label}</Badge>
                    </div>

                    <div className="hidden whitespace-nowrap text-xs tabular-nums text-[#5B6075] lg:block">
                      {scopeSummary}
                    </div>

                    <div className="text-right text-xs font-medium text-[#697089] transition-colors group-hover:text-[var(--gp-accent)]">
                      {t("详情")} →
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </Card>

      <RolePolicyDrawer role={selectedRole} onClose={() => setSelectedRole(null)} />

      <Modal
        open={open}
        onClose={close}
        title={t("新建用户")}
        footer={
          <>
            <Button variant="ghost" onClick={close}>
              {t("取消")}
            </Button>
            <Button variant="primary" type="submit" form="create-user" loading={busy}>
              {t("创建")}
            </Button>
          </>
        }
      >
        <form id="create-user" onSubmit={submit} noValidate className="space-y-4">
          <Field label={t("用户名")} htmlFor="u-name" error={touched ? errors.name : ""} hint={t("小写字母、数字和短横线")}>
            <Input
              id="u-name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              autoComplete="off"
              placeholder="alice"
            />
          </Field>
          <Field label={t("邮箱")} htmlFor="u-email" error={touched ? errors.email : ""}>
            <Input
              id="u-email"
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              autoComplete="off"
              placeholder="alice@example.com"
            />
          </Field>
          <Field label={t("初始密码")} htmlFor="u-pass" error={touched ? errors.password : ""} hint={t("至少 8 位")}>
            <Input
              id="u-pass"
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              autoComplete="new-password"
            />
          </Field>
        </form>
      </Modal>

      <Modal
        open={!!editUser}
        onClose={closeEditUser}
        title={tf("编辑用户「{user}」", { user: editUser?.metadata.name || "" })}
        footer={
          <>
            <Button variant="ghost" onClick={closeEditUser} disabled={editBusy}>
              {t("取消")}
            </Button>
            <Button
              variant="primary"
              type="submit"
              form="edit-user-form"
              loading={editBusy}
              disabled={editBusy || !editUserDirty}
            >
              {t("保存修改")}
            </Button>
          </>
        }
      >
        <form id="edit-user-form" onSubmit={(e) => void submitEditUser(e)} noValidate className="space-y-4">
          <Field label={t("用户名")} htmlFor="eu-name">
            <Input id="eu-name" value={editUser?.metadata.name || ""} disabled />
          </Field>
          <Field label={t("显示名称（选填）")} htmlFor="eu-display">
            <Input
              id="eu-display"
              value={editDisplayName}
              onChange={(e) => setEditDisplayName(e.target.value)}
              placeholder={editUser?.metadata.name || t("例如：张三")}
              autoComplete="off"
            />
          </Field>
          <Field label={t("邮箱")} htmlFor="eu-email" error={editTouched ? editEmailError : ""}>
            <Input
              id="eu-email"
              type="email"
              value={editEmail}
              onChange={(e) => setEditEmail(e.target.value)}
              placeholder="name@example.com"
              autoComplete="off"
            />
          </Field>
          <Field
            label={t("重置新密码（选填）")}
            htmlFor="eu-pass"
            error={editTouched ? editPasswordError : ""}
            hint={t("至少 8 位；重置后该用户需重新登录")}
          >
            <Input
              id="eu-pass"
              type="password"
              value={editNewPassword}
              onChange={(e) => setEditNewPassword(e.target.value)}
              placeholder={t("留空不修改密码")}
              autoComplete="new-password"
            />
          </Field>
        </form>
      </Modal>

      <Modal
        open={notifyOpen}
        onClose={closeSendNotify}
        title={t("发送消息通知")}
        footer={
          <>
            <Button variant="ghost" onClick={closeSendNotify} disabled={notifyBusy}>
              {t("取消")}
            </Button>
            <Button
              variant="primary"
              type="submit"
              form="send-notify-form"
              loading={notifyBusy}
              disabled={notifyBusy || !notifyTitle.trim() || !notifyContent.trim()}
            >
              {t("立即发送")}
            </Button>
          </>
        }
      >
        <form id="send-notify-form" onSubmit={(e) => void submitSendNotify(e)} noValidate className="space-y-4">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Field label={t("接收对象")} htmlFor="sn-target">
              <Select id="sn-target" value={notifyTarget} onChange={(e) => setNotifyTarget(e.target.value)}>
                <option value="*">{t("全体用户（全员广播）")}</option>
                {users.map((u) => (
                  <option key={u.metadata.name} value={u.metadata.name}>
                    {u.spec?.displayName?.trim() && !isSameDisplayIdentifier(u.spec.displayName, u.metadata.name)
  ? `${u.spec.displayName.trim()} (${u.metadata.name})`
  : u.spec?.displayName?.trim() || u.metadata.name}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label={t("通知类型")} htmlFor="sn-category">
              <Select id="sn-category" value={notifyCategory} onChange={(e) => setNotifyCategory(e.target.value)}>
                <option value="system">{t("系统通知")}</option>
                <option value="quota">{t("配额通知")}</option>
                <option value="member">{t("成员权限")}</option>
                <option value="backup">{t("备份任务")}</option>
              </Select>
            </Field>
          </div>
          <Field label={t("通知标题")} htmlFor="sn-title">
            <Input
              id="sn-title"
              value={notifyTitle}
              onChange={(e) => setNotifyTitle(e.target.value)}
              placeholder={t("例如：今晚 23:00 节点例行维护通知")}
              autoComplete="off"
            />
          </Field>
          <Field label={t("通知内容")} htmlFor="sn-content">
            <Textarea
              id="sn-content"
              rows={3}
              value={notifyContent}
              onChange={(e) => setNotifyContent(e.target.value)}
              placeholder={t("请填写需要告知用户的详细说明...")}
            />
          </Field>
          <Field label={t("引导跳转页面（选填）")} htmlFor="sn-url">
            <Select id="sn-url" value={notifyActionUrl} onChange={(e) => setNotifyActionUrl(e.target.value)}>
              <option value="">{t("不设置跳转按钮")}</option>
              <option value="/console">{t("前往服务器列表 (/console)")}</option>
              <option value="/console?to=usage">{t("查看用量配额 (/console?to=usage)")}</option>
              <option value="/console?to=events">{t("查看审计告警 (/console?to=events)")}</option>
              <option value="/console/settings">{t("前往个人设置 (/console/settings)")}</option>
            </Select>
          </Field>
        </form>
      </Modal>

      <ConfirmDialog
        open={!!deleteTarget}
        title={tf("删除用户 {user}？", { user: deleteTarget?.metadata.name || "" })}
        body={t("删除后该账号无法再登录控制台，且无法恢复。")}
        confirmLabel={t("删除用户")}
        danger
        loading={deleting}
        onConfirm={() => void confirmDelete()}
        onClose={() => !deleting && setDeleteTarget(null)}
      />
    </div>
  );
}
