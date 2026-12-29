"use client";

import { FormEvent, Suspense, useCallback, useEffect, useMemo, useState } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { Archive, Building2, ChevronDown, Download, Gift, Pencil, Plus, Search, Ticket, Trash2 } from "lucide-react";
import { useConsole } from "../../ConsoleProvider";
import { useWebI18n, trWeb } from "../../../lib/i18n";
import { formatCpu, formatGB, isSameDisplayIdentifier, parseNumericQuantity } from "../../lib/format";
import { errorMessage } from "../../lib/session";
import { patchUrlParams } from "../../lib/urlState";
import type { ReclaimTenantResponse, Tenant, TenantBillingMode, TenantMeteringItem } from "../../lib/types";
import {
  RedeemCodeBatchModal,
  TenantOrdersModal,
} from "../../../components/console/admin/TenantBillingModals";
import { SUBSCRIPTION_STATE_META } from "../../../components/console/usage/subscription-format";
import {
  validateName,
  validatePositiveInt,
  validateQuantity,
} from "../../../components/console/admin/validation";
import {
  Badge,
  Button,
  Card,
  ConfirmDialog,
  CopyButton,
  EmptyState,
  Field,
  IconButton,
  Input,
  Modal,
  Mono,
  PageHeader,
  PageTabs,
  Segmented,
  Select,
  Skeleton,
} from "../../../components/console/ui";

const PHASE: Record<string, { label: string; tone: "success" | "warning" | "danger" | "neutral" }> = {
  Active: { label: "正常", tone: "success" },
  Suspended: { label: "已停用", tone: "warning" },
  Terminating: { label: "删除中", tone: "danger" },
};

interface FormState {
  name: string;
  displayName: string;
  type: "Personal" | "Organization";
  billingMode: TenantBillingMode;
  owner: string;
  cpu: string;
  memory: string;
  storage: string;
  instances: string;
  backups: string;
  backupStorage: string;
}

const emptyForm = (owner: string): FormState => ({
  name: "",
  displayName: "",
  type: "Organization",
  billingMode: "Subscription",
  owner,
  cpu: "0",
  memory: "0",
  storage: "0",
  instances: "0",
  backups: "0",
  backupStorage: "0",
});

function stripGi(raw: string | undefined, fallback: string): string {
  const s = (raw || fallback).trim();
  const m = /^(\d+(?:\.\d+)?)\s*Gi?$/i.exec(s);
  if (m) return m[1];
  const parsed = parseNumericQuantity(s);
  if (parsed > 0) {
    return Number.isInteger(parsed) ? String(parsed) : String(Math.round(parsed * 10) / 10);
  }
  return s;
}

function ensureGi(raw: string): string {
  const s = raw.trim();
  if (!s) return "";
  if (/^\d+(?:\.\d+)?$/.test(s)) return `${s}Gi`;
  if (/^\d+(?:\.\d+)?G$/i.test(s)) return `${s.slice(0, -1)}Gi`;
  return s;
}

const QUOTA_PRESETS: Array<{
  id: string;
  label: string;
  summary: string;
  cpu: string;
  memory: string;
  storage: string;
  instances: string;
  backups: string;
  backupStorage: string;
}> = [
  {
    id: "starter",
    label: "轻量规格",
    summary: "4核 · 8G · 50G",
    cpu: "4",
    memory: "8",
    storage: "50",
    instances: "3",
    backups: "5",
    backupStorage: "20",
  },
  {
    id: "standard",
    label: "标准规格",
    summary: "8核 · 16G · 100G",
    cpu: "8",
    memory: "16",
    storage: "100",
    instances: "10",
    backups: "10",
    backupStorage: "50",
  },
  {
    id: "pro",
    label: "进阶规格",
    summary: "16核 · 32G · 200G",
    cpu: "16",
    memory: "32",
    storage: "200",
    instances: "20",
    backups: "20",
    backupStorage: "100",
  },
  {
    id: "ultra",
    label: "旗舰规格",
    summary: "32核 · 64G · 500G",
    cpu: "32",
    memory: "64",
    storage: "500",
    instances: "50",
    backups: "50",
    backupStorage: "250",
  },
];

function validate(f: FormState): Partial<Record<keyof FormState, string>> {
  const errs: Partial<Record<keyof FormState, string>> = {
    name: validateName(f.name, trWeb("标识")),
    owner: f.owner.trim() ? "" : trWeb("请填写所有者用户名"),
    ...(f.billingMode === "Manual"
      ? {
          cpu: validateQuantity(f.cpu, trWeb("8 或 500m")),
          memory: validateQuantity(ensureGi(f.memory), "16"),
          storage: validateQuantity(ensureGi(f.storage), "100"),
          instances: validatePositiveInt(f.instances),
          backups: validatePositiveInt(f.backups),
          backupStorage: validateQuantity(ensureGi(f.backupStorage), "50"),
        }
      : {}),
  };
  (Object.keys(errs) as Array<keyof FormState>).forEach((k) => !errs[k] && delete errs[k]);
  return errs;
}

function TenantsInner() {
  const { tenants, users, userName, loading, apiFetch, toast, reload } = useConsole();
  const { t, tf } = useWebI18n();
  const searchParams = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();

  const [activeView, setActiveView] = useState<"tenants" | "past-grace" | "metering">(() => {
    const tab = searchParams.get("tab");
    if (tab === "metering") return "metering";
    if (tab === "past-grace") return "past-grace";
    return "tenants";
  });
  const [tenantTypeFilter, setTenantTypeFilter] = useState<"all" | "Organization" | "Personal">(() => {
    const type = searchParams.get("type");
    return type === "Organization" || type === "Personal" ? type : "all";
  });
  const [tenantSearch, setTenantSearch] = useState("");
  const [windowPeriod, setWindowPeriod] = useState<"30d" | "7d" | "24h">(() => {
    const w = searchParams.get("window");
    return w === "30d" || w === "7d" || w === "24h" ? w : "30d";
  });

  function updateTenantsUrl(patch: Record<string, string | null>) {
    patchUrlParams(patch);
  }
  const [meteringSearch, setMeteringSearch] = useState("");
  const [meteringItems, setMeteringItems] = useState<TenantMeteringItem[]>([]);
  const [meteringLoading, setMeteringLoading] = useState(false);
  const [expandedTenant, setExpandedTenant] = useState<string | null>(null);
  const [expandTab, setExpandTab] = useState<"instances" | "openmeter" | "lago">("instances");

  const [open, setOpen] = useState(false);
  const [editingTenant, setEditingTenant] = useState<Tenant | null>(null);
  const [form, setForm] = useState<FormState>(() => emptyForm(userName));
  const [touched, setTouched] = useState(false);
  const [busy, setBusy] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<Tenant | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [reclaimTarget, setReclaimTarget] = useState<Tenant | null>(null);
  const [reclaiming, setReclaiming] = useState(false);
  const [redeemModalOpen, setRedeemModalOpen] = useState(false);
  const [ordersTarget, setOrdersTarget] = useState<Tenant | null>(null);

  const loadMetering = useCallback(async () => {
    setMeteringLoading(true);
    try {
      const res = await apiFetch(`/apis/core.gamepanel.io/v1/metering?window=${windowPeriod}`);
      if (res.ok) {
        const data = await res.json();
        setMeteringItems(Array.isArray(data?.items) ? data.items : []);
      }
    } catch {
      /* ignore */
    } finally {
      setMeteringLoading(false);
    }
  }, [apiFetch, windowPeriod]);

  useEffect(() => {
    if (activeView === "metering") {
      void loadMetering();
    }
  }, [activeView, loadMetering]);

  const filteredMetering = useMemo(() => {
    const q = meteringSearch.trim().toLowerCase();
    return meteringItems.filter(
      (m) =>
        !q ||
        m.metadata.name.toLowerCase().includes(q) ||
        (m.displayName || "").toLowerCase().includes(q) ||
        (m.owner || "").toLowerCase().includes(q),
    );
  }, [meteringItems, meteringSearch]);

  const filteredTenants = useMemo(() => {
    const q = tenantSearch.trim().toLowerCase();
    const nowMs = Date.now();
    return tenants.filter((tenant) => {
      if (activeView === "past-grace") {
        if (tenant.spec?.billingMode !== "Subscription" || tenant.status?.subscription?.state !== "Suspended") {
          return false;
        }
        const graceUntil = tenant.status.subscription.graceUntil;
        if (graceUntil && new Date(graceUntil).getTime() > nowMs) return false;
      }
      const tType = tenant.spec?.type === "Personal" ? "Personal" : "Organization";
      if (tenantTypeFilter !== "all" && tType !== tenantTypeFilter) return false;
      if (!q) return true;
      return (
        tenant.metadata.name.toLowerCase().includes(q) ||
        (tenant.spec?.displayName || "").toLowerCase().includes(q) ||
        (tenant.spec?.owner || "").toLowerCase().includes(q)
      );
    });
  }, [tenants, activeView, tenantTypeFilter, tenantSearch]);

  const orgCount = useMemo(
    () => tenants.filter((tenant) => tenant.spec?.type !== "Personal").length,
    [tenants],
  );
  const personalCount = tenants.length - orgCount;

  function exportMeteringCsv() {
    const header = ["tenant", "displayName", "type", "owner", "window", "cpuCoreHours", "memoryGiBHours", "storageGiBHours", "runningInstances", "totalInstances", "cloudEventsCount"];
    const rows = filteredMetering.map((m) => [
      m.metadata.name,
      m.displayName || m.metadata.name,
      m.type || "Organization",
      m.owner || "",
      m.window || windowPeriod,
      String(m.cpuCoreHours ?? 0),
      String(m.memoryGiBHours ?? 0),
      String(m.storageGiBHours ?? 0),
      String(m.activeInstances ?? 0),
      String(m.totalInstances ?? 0),
      String(m.cloudEventsCount ?? 0),
    ]);
    const csv = [header.join(","), ...rows.map((r) => r.map((c) => `"${c.replaceAll('"', '""')}"`).join(","))].join("\n");
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `gamepanel-metering-${windowPeriod}.csv`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  useEffect(() => {
    if (searchParams.get("new") === "1") {
      setEditingTenant(null);
      setForm(emptyForm(userName));
      setTouched(false);
      setOpen(true);
    }
  }, [searchParams, userName]);

  const errors = validate(form);
  const set = <K extends keyof FormState>(k: K, v: FormState[K]) => setForm((f) => ({ ...f, [k]: v }));
  const err = (k: keyof FormState) => (touched ? errors[k] : undefined);

  function openCreate() {
    setEditingTenant(null);
    setForm(emptyForm(userName));
    setTouched(false);
    setOpen(true);
  }

  function openEdit(tenant: Tenant) {
    const q = tenant.spec?.quota || {};
    const mode: TenantBillingMode = tenant.spec?.billingMode === "Subscription" ? "Subscription" : "Manual";
    const fb = mode === "Subscription" ? "0" : undefined;
    setEditingTenant(tenant);
    setForm({
      name: tenant.metadata.name,
      displayName: tenant.spec?.displayName || tenant.metadata.name,
      type: tenant.spec?.type === "Personal" ? "Personal" : "Organization",
      billingMode: mode,
      owner: tenant.spec?.owner || userName,
      cpu: String(parseNumericQuantity(String(q.cpu || fb || "8")) || (mode === "Subscription" ? 0 : 8)),
      memory: stripGi(q.memory, fb || "16"),
      storage: stripGi(q.storage, fb || "50"),
      instances: String(q.instances || fb || "10"),
      backups: String(q.backups || fb || "10"),
      backupStorage: stripGi(q.backupStorage, fb || "50"),
    });
    setTouched(false);
    setOpen(true);
  }

  const editingMode: TenantBillingMode = editingTenant?.spec?.billingMode === "Subscription" ? "Subscription" : "Manual";
  const tenantDirty = !editingTenant
    ? Boolean(form.name.trim())
    : form.displayName.trim() !== (editingTenant.spec?.displayName || editingTenant.metadata.name).trim() ||
      form.type !== (editingTenant.spec?.type === "Personal" ? "Personal" : "Organization") ||
      form.billingMode !== editingMode ||
      form.owner.trim() !== (editingTenant.spec?.owner || userName).trim() ||
      (form.billingMode === "Manual" && (
        form.cpu.trim() !== String(editingTenant.spec?.quota?.cpu || "8") ||
        ensureGi(form.memory) !== ensureGi(String(editingTenant.spec?.quota?.memory || "16Gi")) ||
        ensureGi(form.storage) !== ensureGi(String(editingTenant.spec?.quota?.storage || "50Gi")) ||
        form.instances.trim() !== String(editingTenant.spec?.quota?.instances || "10") ||
        form.backups.trim() !== String(editingTenant.spec?.quota?.backups || "10") ||
        ensureGi(form.backupStorage) !== ensureGi(String(editingTenant.spec?.quota?.backupStorage || "50Gi"))
      ));

  function close() {
    if (busy) return;
    setOpen(false);
    setEditingTenant(null);
    if (searchParams.get("new")) router.replace(pathname || "/console/admin/tenants");
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    setTouched(true);
    if (Object.keys(errors).length) return;
    const name = form.name.trim();
    setBusy(true);
    try {
      const manualQuota = {
        cpu: form.cpu.trim(),
        memory: ensureGi(form.memory),
        storage: ensureGi(form.storage),
        instances: form.instances.trim(),
        backups: form.backups.trim(),
        backupStorage: ensureGi(form.backupStorage),
      };
      const payload = {
        ...(editingTenant || {}),
        apiVersion: "core.gamepanel.io/v1",
        kind: "Tenant",
        metadata: { ...(editingTenant?.metadata || {}), name },
        spec: {
          ...(editingTenant?.spec || {}),
          displayName: form.displayName.trim() || name,
          type: form.type,
          billingMode: form.billingMode,
          owner: form.owner.trim(),
          ...(form.billingMode === "Manual"
            ? { quota: manualQuota }
            : editingTenant
              ? { quota: editingTenant.spec?.quota }
              : {}),
        },
      };
      const res = await apiFetch(
        editingTenant
          ? `/apis/core.gamepanel.io/v1/tenants/${encodeURIComponent(name)}`
          : "/apis/core.gamepanel.io/v1/tenants",
        {
          method: editingTenant ? "PUT" : "POST",
          body: JSON.stringify(payload),
        },
      );
      if (!res.ok) {
        throw new Error(
          await errorMessage(
            res,
            editingTenant ? t("更新工作区配额失败，请稍后重试") : t("创建工作区失败，请检查填写内容后重试"),
          ),
        );
      }
      toast(
        "success",
        editingTenant
          ? tf("工作区 {name} 已更新", { name: form.displayName.trim() || name })
          : tf("工作区 {name} 已创建", { name: form.displayName.trim() || name }),
      );
      setBusy(false);
      setOpen(false);
      setEditingTenant(null);
      if (searchParams.get("new")) router.replace(pathname || "/console/admin/tenants");
      await reload();
    } catch (e2) {
      toast("error", e2 instanceof Error ? e2.message : editingTenant ? t("更新工作区失败") : t("创建工作区失败"));
      setBusy(false);
    }
  }

  async function confirmDelete() {
    if (!deleteTarget) return;
    const name = deleteTarget.metadata.name;
    setDeleting(true);
    try {
      const res = await apiFetch(`/apis/core.gamepanel.io/v1/tenants/${encodeURIComponent(name)}`, { method: "DELETE" });
      if (!res.ok) throw new Error(await errorMessage(res, t("删除工作区失败，请稍后重试")));
      toast("success", tf("工作区 {name} 已删除", { name: deleteTarget.spec?.displayName || name }));
      setDeleteTarget(null);
      await reload();
    } catch (e2) {
      toast("error", e2 instanceof Error ? e2.message : t("删除工作区失败"));
    } finally {
      setDeleting(false);
    }
  }

  async function confirmReclaim() {
    if (!reclaimTarget) return;
    const name = reclaimTarget.metadata.name;
    setReclaiming(true);
    try {
      const res = await apiFetch(`/apis/core.gamepanel.io/v1/tenants/${encodeURIComponent(name)}/reclaim`, { method: "POST" });
      if (!res.ok) throw new Error(await errorMessage(res, t("回收过期实例失败，请稍后重试")));
      const data = (await res.json()) as ReclaimTenantResponse;
      toast("success", tf("已触发回收 {count} 台过期实例", { count: data.reclaimedCount ?? 0 }));
      setReclaimTarget(null);
      await reload();
    } catch (e2) {
      toast("error", e2 instanceof Error ? e2.message : t("回收过期实例失败"));
    } finally {
      setReclaiming(false);
    }
  }

  return (
    <div>
      <PageHeader
        mobileStackActions={activeView !== "metering"}
        title={t("用户与组织")}
        description={tf("共 {total} 个工作区（{org} 个团队 · {personal} 个个人）", {
          total: tenants.length,
          org: orgCount,
          personal: personalCount,
        })}
        actions={
          activeView !== "metering" ? (
            <div className="flex flex-wrap items-center gap-2.5">
              <Button variant="secondary" icon={<Ticket className="h-4 w-4" />} onClick={() => setRedeemModalOpen(true)}>
                {t("生成兑换码")}
              </Button>
              <Button variant="primary" icon={<Plus className="h-4 w-4" />} onClick={openCreate}>
                {t("新建工作区")}
              </Button>
            </div>
          ) : (
            <Button variant="secondary" icon={<Download className="h-4 w-4" />} onClick={exportMeteringCsv}>
              {t("导出 CSV")}
            </Button>
          )
        }
      />

      <PageTabs<"users" | "roles" | "tenants" | "metering">
        className="mb-5"
        label={t("用户与组织视图切换")}
        value={activeView === "metering" ? "metering" : "tenants"}
        onChange={(v) => {
          if (v === "users") {
            router.push("/console/admin/users");
            return;
          }
          if (v === "roles") {
            router.push("/console/admin/users?tab=roles");
            return;
          }
          setActiveView(v);
          updateTenantsUrl({
            tab: v === "tenants" ? null : v,
            ...(v === "metering" ? { type: null } : { window: null }),
          });
        }}
        items={[
          { value: "users", label: t("平台用户") },
          { value: "roles", label: t("全局角色") },
          { value: "tenants", label: t("工作区") },
          { value: "metering", label: t("用量计量") },
        ]}
      />

      <search aria-label={t("工作区筛选")} className="mb-5 flex min-h-10 flex-wrap items-center justify-between gap-3">
        {activeView !== "metering" ? (
          <>
            <Segmented<"tenants" | "past-grace">
              label={t("工作区状态筛选")}
              value={activeView === "past-grace" ? "past-grace" : "tenants"}
              onChange={(v) => {
                setActiveView(v);
                updateTenantsUrl({ tab: v === "tenants" ? null : v, window: null });
              }}
              items={[
                { value: "tenants", label: t("全部") },
                { value: "past-grace", label: t("已过宽限期") },
              ]}
            />
            {tenants.length > 0 ? (
              <div className="flex flex-wrap items-center gap-2.5">
                <div className="w-36 shrink-0">
                  <Select
                    aria-label={t("工作区类型筛选")}
                    value={tenantTypeFilter}
                    onChange={(e) => {
                      const nextType = e.target.value as "all" | "Organization" | "Personal";
                      setTenantTypeFilter(nextType);
                      updateTenantsUrl({ type: nextType === "all" ? null : nextType });
                    }}
                  >
                    <option value="all">{t("全部类型")}</option>
                    <option value="Organization">{t("团队工作区")}</option>
                    <option value="Personal">{t("个人工作区")}</option>
                  </Select>
                </div>
                <div className="relative w-60 shrink-0">
                  <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[#8A90A6]" />
                  <Input
                    value={tenantSearch}
                    onChange={(e) => setTenantSearch(e.target.value)}
                    placeholder={t("搜索工作区或所有者...")}
                    className="pl-10"
                  />
                </div>
              </div>
            ) : null}
          </>
        ) : (
          <>
            <Segmented<"30d" | "7d" | "24h">
              label={t("统计周期")}
              value={windowPeriod}
              onChange={(w) => {
                setWindowPeriod(w);
                updateTenantsUrl({ window: w === "30d" ? null : w });
              }}
              items={[
                { value: "30d", label: t("近 30 天") },
                { value: "7d", label: t("近 7 天") },
                { value: "24h", label: t("近 24 小时") },
              ]}
            />
            <div className="relative w-64 shrink-0">
              <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[#8A90A6]" />
              <Input
                placeholder={t("搜索工作区名称或所有者…")}
                value={meteringSearch}
                onChange={(e) => setMeteringSearch(e.target.value)}
                className="pl-10"
              />
            </div>
          </>
        )}
      </search>

      {activeView === "metering" ? (
        <Card className="overflow-hidden">
          {meteringLoading && filteredMetering.length === 0 ? (
              <div className="space-y-3 p-6">
                {[0, 1, 2].map((i) => (
                  <Skeleton key={i} className="h-14" />
                ))}
              </div>
            ) : filteredMetering.length === 0 ? (
              <EmptyState
                image="/landing/features/console.jpg"
                title={t("暂无计量记录")}
                body={t("当前统计周期内没有匹配的工作区资源计量数据。")}
              />
            ) : (
              <ul className="divide-y divide-[#EEF0F7]">
                {filteredMetering.map((m) => {
                  const display = m.displayName || m.metadata.name;
                  const expanded = expandedTenant === m.metadata.name;
                  const insts = m.instances || [];
                  return (
                    <li key={m.metadata.name}>
                      <div
                        className="flex cursor-pointer flex-wrap items-center gap-x-6 gap-y-3 px-4 py-4 transition-colors hover:bg-[#FAFBFE] sm:px-6"
                        onClick={() => setExpandedTenant(expanded ? null : m.metadata.name)}
                      >
                        <div className="flex min-w-[200px] flex-1 items-center gap-3">
                          <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-[#EEF1FF] text-[#2B3AE8]">
                            <Building2 className="h-5 w-5" />
                          </span>
                          <div className="min-w-0">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="truncate font-semibold text-[#14161F]">{display}</span>
                              <Badge tone="success">{t("计量中")}</Badge>
                            </div>
                            <div className="mt-0.5 truncate text-[13px] text-[#8A90A6]">
                              {tf("标识 {name} · 所有者 {owner}", { name: m.metadata.name, owner: m.owner || "—" })}
                            </div>
                          </div>
                        </div>

                        <dl className="grid w-full grid-cols-2 gap-x-4 gap-y-2 text-[13px] sm:w-[360px] sm:shrink-0 sm:grid-cols-4 sm:gap-x-6 sm:gap-y-1">
                          <div>
                            <dt className="text-[#8A90A6]">{t("CPU 核时")}</dt>
                            <dd className="tabular-nums text-[#14161F]">
                              <span className="font-semibold">{(m.cpuCoreHours ?? 0).toFixed(1)}</span>
                              <span className="text-[#8A90A6]"> {t("核时")}</span>
                            </dd>
                          </div>
                          <div>
                            <dt className="text-[#8A90A6]">{t("内存计量")}</dt>
                            <dd className="tabular-nums text-[#14161F]">
                              <span className="font-semibold">{(m.memoryGiBHours ?? 0).toFixed(1)}</span>
                              <span className="text-[#8A90A6]"> GiB·h</span>
                            </dd>
                          </div>
                          <div>
                            <dt className="text-[#8A90A6]">{t("存储计量")}</dt>
                            <dd className="tabular-nums text-[#14161F]">
                              <span className="font-semibold">{(m.storageGiBHours ?? 0).toFixed(1)}</span>
                              <span className="text-[#8A90A6]"> GiB·h</span>
                            </dd>
                          </div>
                          <div>
                            <dt className="text-[#8A90A6]">{t("服务器（运行 / 总数）")}</dt>
                            <dd className="tabular-nums text-[#14161F]">
                              <span className="font-semibold">{m.activeInstances ?? 0}</span>
                              <span className="text-[#8A90A6]"> / {tf("{count} 台", { count: m.totalInstances ?? 0 })}</span>
                            </dd>
                          </div>
                        </dl>

                        <ChevronDown
                          className={`h-4 w-4 text-[#8A90A6] transition-transform ${expanded ? "rotate-180" : ""}`}
                        />
                      </div>

                      {expanded && (
                        <div className="bg-[#F7F8FC] px-6 py-4">
                          <div className="mb-3 flex flex-wrap items-center justify-between gap-2 text-[12px] text-[#5B6075]">
                            <Segmented
                              label={t("计量详情与开源流水线格式切换")}
                              value={expandTab}
                              onChange={(v) => setExpandTab(v as "instances" | "openmeter" | "lago")}
                              items={[
                                { value: "instances", label: t("服务器明细") },
                                { value: "openmeter", label: t("OpenMeter 格式") },
                                { value: "lago", label: t("Lago 格式") },
                              ]}
                            />
                            <Mono>
                              {tf("billing.v1.metering · CloudEvents {count} 条 · 备份存储 {gib} GiB", {
                                count: m.cloudEventsCount ?? 0,
                                gib: ((m.backupStorageBytes ?? 0) / (1024 * 1024 * 1024)).toFixed(2),
                              })}
                            </Mono>
                          </div>

                          {expandTab === "instances" ? (
                            insts.length === 0 ? (
                              <p className="text-[13px] text-[#8A90A6]">{t("该工作区暂无游戏服务器。")}</p>
                            ) : (
                              <dl className="divide-y divide-[#E7EAF5] text-[13px]">
                                {insts.map((inst) => (
                                  <div
                                    key={inst.name}
                                    className="grid grid-cols-1 gap-2 py-2.5 sm:grid-cols-5 sm:items-center"
                                  >
                                    <div>
                                      <Mono className="font-semibold text-[#14161F]">{inst.name}</Mono>
                                      <div className="text-[11px] text-[#8A90A6]">
                                        {inst.game || "custom"}
                                        {" · "}
                                        {inst.phase === "Deleted" ? t("已删除") : inst.phase === "Running" ? t("运行中") : t("已停止")}
                                      </div>
                                    </div>
                                    <div>
                                      <span className="text-[#8A90A6]">{t("规格：")}</span>
                                      <span className="font-medium text-[#14161F]">
                                        {formatCpu(inst.cpu)} / {formatGB(inst.memory)}
                                      </span>
                                    </div>
                                    <div>
                                      <span className="text-[#8A90A6]">{t("CPU：")}</span>
                                      <span className="font-semibold tabular-nums text-[#14161F]">
                                        {tf("{value} 核时", { value: inst.cpuCoreHours.toFixed(1) })}
                                      </span>
                                    </div>
                                    <div>
                                      <span className="text-[#8A90A6]">{t("内存：")}</span>
                                      <span className="font-semibold tabular-nums text-[#14161F]">
                                        {inst.memoryGiBHours.toFixed(1)} GiB·h
                                      </span>
                                    </div>
                                    <div>
                                      <span className="text-[#8A90A6]">{t("存储：")}</span>
                                      <span className="font-semibold tabular-nums text-[#14161F]">
                                        {inst.storageGiBHours.toFixed(1)} GiB·h
                                      </span>
                                    </div>
                                  </div>
                                ))}
                              </dl>
                            )
                          ) : expandTab === "openmeter" ? (
                            <div className="space-y-2.5 text-xs">
                              <div className="flex flex-wrap items-center justify-between gap-2 text-[#5B6075]">
                                <span>
                                  {t("CNCF CloudEvents 1.0 格式（")}
                                  <Mono>application/cloudevents-batch+json</Mono>
                                  {t("），可直接推送至 OpenMeter ")}
                                  <Mono>POST /api/v1/events</Mono>
                                  {t("：")}
                                </span>
                                <CopyButton
                                  text={`curl -s "${typeof window !== "undefined" ? window.location.origin : "https://your-panel.example.com"}/apis/core.gamepanel.io/v1/tenants/${m.metadata.name}/metering?window=${m.window || windowPeriod}&format=openmeter" -H "Authorization: Bearer $TOKEN"`}
                                  label={t("复制 API 拉取命令")}
                                />
                              </div>
                              <pre className="max-h-56 overflow-x-auto rounded-xl bg-[#14161F] p-3.5 font-mono text-[11px] leading-relaxed text-[#E4E7F5]">
                                {JSON.stringify(
                                  (insts.length > 0
                                    ? insts
                                    : [
                                        {
                                          name: "sample-server-01",
                                          phase: "Running",
                                          cpuCores: 4,
                                          memoryGiB: 8,
                                          storageGiB: 40,
                                          durationHours: 24,
                                          cpuCoreHours: m.cpuCoreHours ?? 96,
                                          memoryGiBHours: m.memoryGiBHours ?? 192,
                                          storageGiBHours: m.storageGiBHours ?? 960,
                                        },
                                      ]
                                  ).map((inst) => ({
                                    specversion: "1.0",
                                    id: `om-${m.metadata.name}-${inst.name}-${m.window || windowPeriod}`,
                                    source: "urn:gamepanel:apiserver:metering",
                                    type: "io.gamepanel.metering.instance.usage.v1",
                                    subject: m.metadata.name,
                                    datacontenttype: "application/json",
                                    data: {
                                      tenant: m.metadata.name,
                                      instance: inst.name,
                                      window: m.window || windowPeriod,
                                      cpuCoreHours: Number(inst.cpuCoreHours.toFixed(2)),
                                      memoryGiBHours: Number(inst.memoryGiBHours.toFixed(2)),
                                      storageGiBHours: Number(inst.storageGiBHours.toFixed(2)),
                                    },
                                  })),
                                  null,
                                  2,
                                )}
                              </pre>
                            </div>
                          ) : (
                            <div className="space-y-2.5 text-xs">
                              <div className="flex flex-wrap items-center justify-between gap-2 text-[#5B6075]">
                                <span>
                                  {t("Lago Events Batch 格式，可直接推送至 Lago ")}
                                  <Mono>POST /api/v1/events/batch</Mono>
                                  {t("：")}
                                </span>
                                <CopyButton
                                  text={`curl -s "http://127.0.0.1:8080/apis/core.gamepanel.io/v1/tenants/${m.metadata.name}/metering?window=${m.window || windowPeriod}&format=lago" -H "Authorization: Bearer $TOKEN"`}
                                  label={t("复制 API 拉取命令")}
                                />
                              </div>
                              <pre className="max-h-56 overflow-x-auto rounded-xl bg-[#14161F] p-3.5 font-mono text-[11px] leading-relaxed text-[#E4E7F5]">
                                {JSON.stringify(
                                  {
                                    events: (insts.length > 0
                                      ? insts
                                      : [
                                          {
                                            name: "sample-server-01",
                                            cpuCoreHours: m.cpuCoreHours ?? 96,
                                            memoryGiBHours: m.memoryGiBHours ?? 192,
                                            storageGiBHours: m.storageGiBHours ?? 960,
                                          },
                                        ]
                                    ).map((inst) => ({
                                      transaction_id: `lago-${m.metadata.name}-${inst.name}-${m.window || windowPeriod}`,
                                      external_subscription_id: m.metadata.name,
                                      code: "gamepanel_instance_usage",
                                      properties: {
                                        instance: inst.name,
                                        window: m.window || windowPeriod,
                                        cpu_core_hours: inst.cpuCoreHours.toFixed(2),
                                        memory_gib_hours: inst.memoryGiBHours.toFixed(2),
                                        storage_gib_hours: inst.storageGiBHours.toFixed(2),
                                      },
                                    })),
                                  },
                                  null,
                                  2,
                                )}
                              </pre>
                            </div>
                          )}
                        </div>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
        </Card>
      ) : (
      <Card className="overflow-hidden">
        {loading && tenants.length === 0 ? (
          <div className="space-y-3 p-6">
            {[0, 1, 2].map((i) => (
              <Skeleton key={i} className="h-14" />
            ))}
          </div>
        ) : tenants.length === 0 ? (
          <EmptyState
            image="/landing/features/console.jpg"
            title={t("还没有工作区")}
            body={t("创建一个工作区，为用户或团队分配资源配额。")}
            action={
              <Button variant="primary" icon={<Plus className="h-4 w-4" />} onClick={openCreate}>
                {t("新建工作区")}
              </Button>
            }
          />
        ) : filteredTenants.length === 0 ? (
          <div className="px-6 py-12 text-center text-sm text-[#8A90A6]">
            {activeView === "past-grace"
              ? t("当前没有超过订阅宽限期的工作区。")
              : t("没有匹配的工作区，请尝试调整筛选条件或搜索关键词。")}
          </div>
        ) : (
          <ul className="divide-y divide-[#EEF0F7]">
            {filteredTenants.map((tenant) => {
              const q = tenant.spec?.quota || {};
              const u = tenant.status?.usage || {};
              const r = tenant.status?.reserved || {};
              const hasHeldReservation = Boolean(r.instances && r.instances !== u.instances && r.instances !== "0");
              const phase = PHASE[tenant.status?.phase || "Active"] ?? { label: tenant.status?.phase || "—", tone: "neutral" as const };
              const rawDisplay = tenant.spec?.displayName || tenant.metadata.name;
              const display =
                tenant.spec?.type === "Personal" ? rawDisplay.replace(/\s+personal$/i, "").trim() || rawDisplay : rawDisplay;
              const isBuiltInAdminTenant = tenant.metadata.name === "admin";
              const subStateLabel = SUBSCRIPTION_STATE_META[tenant.status?.subscription?.state || ""]?.label;
              return (
                <li key={tenant.metadata.name} className="flex flex-wrap items-center gap-x-6 gap-y-3 px-4 py-4 hover:bg-[#FAFBFE] sm:px-6">
                  <div className="flex min-w-[200px] flex-1 items-center gap-3">
                    <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-[#EEF1FF] text-[#2B3AE8]">
                      <Building2 className="h-5 w-5" />
                    </span>
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="truncate font-semibold text-[#14161F]">{display}</span>
                        <Badge tone={phase.tone}>{t(phase.label)}</Badge>
                      </div>
                      <div className="mt-0.5 text-[13px] text-[#8A90A6] sm:truncate">
                        {tenant.spec?.type === "Personal" ? t("个人工作区") : t("团队工作区")} ·{" "}
                        {tenant.spec?.billingMode === "Subscription" ? t("订阅制") : t("手动配额")}
                        {!isSameDisplayIdentifier(display, tenant.metadata.name) && <> · {tenant.metadata.name}</>}
                        {!(tenant.spec?.type === "Personal" && isSameDisplayIdentifier(display, tenant.spec?.owner)) && (
                          <> · {tf("所有者 {owner}", { owner: tenant.spec?.owner || "—" })}</>
                        )}
                        {tenant.spec?.billingMode === "Subscription" && tenant.status?.subscription?.planName && (
                          <>
                            {" "}·{" "}
                            {tf("套餐 {plan} ({state})", {
                              plan: tenant.status.subscription.planDisplayName || tenant.status.subscription.planName,
                              state: subStateLabel ? t(subStateLabel) : tenant.status.subscription.state || "",
                            })}
                          </>
                        )}
                        {hasHeldReservation && <> · {tf("预留占用 {count} 台", { count: r.instances || "0" })}</>}
                      </div>
                    </div>
                  </div>
                  <dl className="grid w-full grid-cols-2 gap-x-4 gap-y-2 rounded-xl bg-[#F7F8FC] p-3 text-[13px] sm:w-[360px] sm:shrink-0 sm:grid-cols-4 sm:gap-x-6 sm:gap-y-1 sm:rounded-none sm:bg-transparent sm:p-0">
                    <div>
                      <dt className="text-[#8A90A6]">CPU</dt>
                      <dd className="tabular-nums text-[#14161F]">
                        <span className="font-semibold">{formatCpu(u.cpu || "0").replace(" 核", "")}</span>
                        <span className="text-[#8A90A6]"> / {q.cpu ? formatCpu(q.cpu) : "—"}</span>
                      </dd>
                    </div>
                    <div>
                      <dt className="text-[#8A90A6]">{t("内存")}</dt>
                      <dd className="tabular-nums text-[#14161F]">
                        <span className="font-semibold">{formatGB(u.memory || "0").replace(" GB", "")}</span>
                        <span className="text-[#8A90A6]"> / {q.memory ? formatGB(q.memory) : "—"}</span>
                      </dd>
                    </div>
                    <div>
                      <dt className="text-[#8A90A6]">{t("存储")}</dt>
                      <dd className="tabular-nums text-[#14161F]">
                        <span className="font-semibold">{formatGB(u.storage || "0").replace(" GB", "")}</span>
                        <span className="text-[#8A90A6]"> / {q.storage ? formatGB(q.storage) : "—"}</span>
                      </dd>
                    </div>
                    <div>
                      <dt className="text-[#8A90A6]">{t("服务器")}</dt>
                      <dd className="tabular-nums text-[#14161F]">
                        <span className="font-semibold">{u.instances || "0"}</span>
                        <span className="text-[#8A90A6]"> / {q.instances ? tf("{count} 台", { count: q.instances }) : "—"}</span>
                      </dd>
                    </div>
                  </dl>
                  <div className="ml-auto flex w-full shrink-0 items-center justify-end gap-1 sm:w-[140px]">
                    {tenant.spec?.billingMode === "Subscription" && (
                      <IconButton label={tf("管理权益订单 {name}", { name: display })} onClick={() => setOrdersTarget(tenant)}>
                        <Gift className="h-4 w-4" />
                      </IconButton>
                    )}
                    {tenant.spec?.billingMode === "Subscription" && tenant.status?.subscription?.state === "Suspended" && (
                      <IconButton
                        label={tf("回收过期实例 {name}", { name: display })}
                        onClick={() => setReclaimTarget(tenant)}
                        className="hover:!bg-[#FFFAEB] hover:!text-[#B54708]"
                      >
                        <Archive className="h-4 w-4" />
                      </IconButton>
                    )}
                    <IconButton label={tf("编辑工作区 {name}", { name: display })} onClick={() => openEdit(tenant)}>
                      <Pencil className="h-4 w-4" />
                    </IconButton>
                    {!isBuiltInAdminTenant && tenant.spec?.type !== "Personal" && (
                      <IconButton label={tf("删除工作区 {name}", { name: display })} onClick={() => setDeleteTarget(tenant)} className="hover:!bg-[#FEF3F2] hover:!text-[#D92D20]">
                        <Trash2 className="h-4 w-4" />
                      </IconButton>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </Card>
      )}

      <Modal
        open={open}
        onClose={close}
        title={
          editingTenant
            ? tf("编辑工作区 · {name}", { name: editingTenant.spec?.displayName || editingTenant.metadata.name })
            : t("新建团队工作区")
        }
        width="max-w-2xl"
        footer={
          <>
            <Button variant="ghost" onClick={close}>
              {t("取消")}
            </Button>
            <Button
              variant="primary"
              type="submit"
              form="create-tenant"
              loading={busy}
              disabled={busy || !tenantDirty}
            >
              {editingTenant ? t("保存修改") : t("创建工作区")}
            </Button>
          </>
        }
      >
        <form id="create-tenant" onSubmit={submit} noValidate className="space-y-5">
          {editingTenant ? (
            <div className="space-y-4">
              {/* Compact Identity Summary Strip */}
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-[#F7F8FC] px-4 py-2.5 text-xs">
                <div className="flex flex-wrap items-center gap-2.5">
                  <span className="text-[#5B6075]">{t("工作区标识")}</span>
                  <Mono className="font-semibold text-[#14161F]">
                    {editingTenant.metadata.name}
                  </Mono>
                  <Badge tone="neutral">
                    {editingTenant.spec?.type === "Personal" ? t("个人工作区") : t("团队工作区")}
                  </Badge>
                </div>
                {editingTenant.spec?.type === "Personal" && (
                  <div className="text-[#5B6075]">
                    {t("所属账号：")}<span className="font-semibold text-[#14161F]">{form.owner}</span>
                  </div>
                )}
              </div>

              <div
                className={
                  editingTenant.spec?.type === "Personal"
                    ? "grid grid-cols-1 gap-4"
                    : "grid gap-4 sm:grid-cols-2"
                }
              >
                <Field label={t("显示名称")} htmlFor="t-display">
                  <Input
                    id="t-display"
                    value={form.displayName}
                    onChange={(e) => set("displayName", e.target.value)}
                    placeholder={editingTenant.metadata.name}
                  />
                </Field>
                {editingTenant.spec?.type !== "Personal" && (
                  <Field label={t("工作区所有者")} htmlFor="t-owner" error={err("owner")}>
                    <Input
                      id="t-owner"
                      list="t-owner-users"
                      value={form.owner}
                      onChange={(e) => set("owner", e.target.value)}
                      autoComplete="off"
                    />
                  </Field>
                )}
              </div>
            </div>
          ) : (
            <div className="grid gap-4 sm:grid-cols-3">
              <Field label={t("工作区标识")} htmlFor="t-name" error={err("name")} hint={t("小写字母、数字和短横线")}>
                <Input
                  id="t-name"
                  value={form.name}
                  onChange={(e) => set("name", e.target.value)}
                  placeholder="team-alpha"
                  autoComplete="off"
                />
              </Field>
              <Field label={t("显示名称")} htmlFor="t-display">
                <Input
                  id="t-display"
                  value={form.displayName}
                  onChange={(e) => set("displayName", e.target.value)}
                  placeholder={t("Alpha 战队")}
                />
              </Field>
              <Field label={t("所有者账号")} htmlFor="t-owner" error={err("owner")}>
                <Input
                  id="t-owner"
                  list="t-owner-users"
                  value={form.owner}
                  onChange={(e) => set("owner", e.target.value)}
                  autoComplete="off"
                />
              </Field>
            </div>
          )}

          <datalist id="t-owner-users">
            {users.map((u) => (
              <option key={u.metadata.name} value={u.metadata.name} />
            ))}
          </datalist>

          <Field
            label={t("计费模式")}
            htmlFor="t-billing-mode"
            hint={
              form.billingMode === "Subscription"
                ? t("订阅制工作区由套餐订单与兑换码自动收敛配额，不允许手动篡改。")
                : t("手动配额模式由管理员直接设置资源配额上限。")
            }
          >
            <Select
              id="t-billing-mode"
              value={form.billingMode}
              onChange={(e) => {
                const mode = e.target.value as TenantBillingMode;
                if (mode === "Manual" && form.cpu === "0" && form.memory === "0") {
                  setForm((f) => ({ ...f, billingMode: mode, cpu: "8", memory: "16", storage: "100", instances: "10", backups: "10", backupStorage: "50" }));
                } else {
                  set("billingMode", mode);
                }
              }}
            >
              <option value="Subscription">{t("订阅制（Subscription · 订单与兑换码驱动）")}</option>
              <option value="Manual">{t("手动配额（Manual · 管理员静态配置）")}</option>
            </Select>
          </Field>

          {form.billingMode === "Subscription" ? (
            <div className="rounded-2xl border border-[#DCE1EE] bg-[#F7F8FC] p-4 text-[13px] text-[#5B6075]">
              {t("当前选择订阅制：新建组织工作区将从 0 配额起步；编辑时请通过「权益订单管理」或兑换码调整配额，此处已锁定直接编辑。")}
            </div>
          ) : (
          <div className="rounded-2xl bg-[#F7F8FC] p-4">
            <div className="mb-3.5 flex flex-wrap items-center justify-between gap-2 border-b border-[#EEF0F7] pb-3">
              <h3 className="text-[13.5px] font-semibold text-[#14161F]">{t("资源配额上限")}</h3>
              <div className="flex flex-wrap items-center gap-1.5">
                {QUOTA_PRESETS.map((p) => {
                  const isMatch =
                    form.cpu.trim() === p.cpu &&
                    form.memory.trim() === p.memory &&
                    form.storage.trim() === p.storage &&
                    form.instances.trim() === p.instances;
                  return (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() =>
                        setForm((prev) => ({
                          ...prev,
                          cpu: p.cpu,
                          memory: p.memory,
                          storage: p.storage,
                          instances: p.instances,
                          backups: p.backups,
                          backupStorage: p.backupStorage,
                        }))
                      }
                      className={`rounded-lg border px-2.5 py-1 text-xs transition ${
                        isMatch
                          ? "border-[#2B3AE8]/40 bg-[#EEF1FF] font-semibold text-[#2B3AE8]"
                          : "border-[#DCE1EE] bg-white text-[#3D4258] hover:border-[#B8C4E0] hover:text-[#14161F]"
                      }`}
                    >
                      <span>{t(p.label)}</span>
                      <span className="ml-1 font-mono text-[10.5px] opacity-75">{t(p.summary)}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            {(() => {
              const u = editingTenant?.status?.usage || {};
              const items: Array<{
                key: keyof FormState;
                id: string;
                label: string;
                unit: string;
                usedLabel?: string;
                step: number;
                min: number;
              }> = [
                {
                  key: "cpu",
                  id: "t-cpu",
                  label: t("CPU 算力"),
                  unit: t("核"),
                  usedLabel: editingTenant ? tf("已用 {value}", { value: formatCpu(u.cpu || "0") }) : undefined,
                  step: 2,
                  min: 1,
                },
                {
                  key: "memory",
                  id: "t-mem",
                  label: t("运行内存"),
                  unit: "GB",
                  usedLabel: editingTenant ? tf("已用 {value}", { value: formatGB(u.memory || "0") }) : undefined,
                  step: 4,
                  min: 1,
                },
                {
                  key: "storage",
                  id: "t-storage",
                  label: t("服务器存储空间"),
                  unit: "GB",
                  usedLabel: editingTenant ? tf("已用 {value}", { value: formatGB(u.storage || "0") }) : undefined,
                  step: 10,
                  min: 5,
                },
                {
                  key: "instances",
                  id: "t-inst",
                  label: t("服务器数量上限"),
                  unit: t("台"),
                  usedLabel: editingTenant ? tf("已创建 {count} 台", { count: u.instances || "0" }) : undefined,
                  step: 1,
                  min: 1,
                },
                {
                  key: "backups",
                  id: "t-backups",
                  label: t("备份快照数量"),
                  unit: t("份"),
                  usedLabel: editingTenant ? tf("已存 {count} 份", { count: u.backups || "0" }) : undefined,
                  step: 5,
                  min: 1,
                },
                {
                  key: "backupStorage",
                  id: "t-bstorage",
                  label: t("备份归档存储"),
                  unit: "GB",
                  usedLabel: editingTenant ? tf("已用 {value}", { value: formatGB(u.backupStorage || "0") }) : undefined,
                  step: 10,
                  min: 5,
                },
              ];

              return (
                <div className="grid gap-3.5 sm:grid-cols-3">
                  {items.map((item) => {
                    const fieldErr = err(item.key);
                    return (
                      <div key={item.key}>
                        <div className="mb-1.5 flex items-center justify-between gap-1">
                          <label
                            htmlFor={item.id}
                            className="text-xs font-medium text-[#3D4258]"
                          >
                            {item.label}
                          </label>
                          {item.usedLabel && (
                            <span className="font-mono text-[11px] text-[#8A90A6]">
                              {item.usedLabel}
                            </span>
                          )}
                        </div>
                        <div className="relative flex items-center">
                          <Input
                            id={item.id}
                            type="text"
                            inputMode="decimal"
                            aria-invalid={fieldErr ? true : undefined}
                            aria-describedby={fieldErr ? `${item.id}-err` : undefined}
                            value={form[item.key]}
                            onChange={(e) => set(item.key, e.target.value as FormState[typeof item.key])}
                            className={`pr-12 font-mono text-sm font-semibold ${
                              fieldErr ? "border-[#D92D20]" : "border-[#DCE1EE]"
                            }`}
                          />
                          <span className="pointer-events-none absolute right-3 select-none rounded bg-[#F2F4F9] px-1.5 py-0.5 text-[11px] font-medium text-[#5B6075]">
                            {item.unit}
                          </span>
                        </div>
                        {fieldErr && (
                          <p id={`${item.id}-err`} className="mt-1 text-xs text-[#D92D20]">
                            {fieldErr}
                          </p>
                        )}
                      </div>
                    );
                  })}
                </div>
              );
            })()}
          </div>
          )}
        </form>
      </Modal>

      <ConfirmDialog
        open={!!reclaimTarget}
        title={tf("回收工作区 {name} 的过期实例？", {
          name: (reclaimTarget?.spec?.displayName || reclaimTarget?.metadata.name || "").replace(/\s+personal$/i, "").trim(),
        })}
        body={t("该工作区已超过订阅宽限期，确认后将销毁工作区内所有冻结的服务器实例，并释放节点端口与存储配额。")}
        confirmLabel={t("确认回收实例")}
        danger
        loading={reclaiming}
        onConfirm={() => void confirmReclaim()}
        onClose={() => !reclaiming && setReclaimTarget(null)}
      >
        <div className="rounded-xl bg-[#FAFBFD] px-3 py-2 text-xs text-[#5B6075] ring-1 ring-[#EEF0F7]">
          {t("工作区账号与历史订单记录将完整保留。")}
        </div>
      </ConfirmDialog>

      <ConfirmDialog
        open={!!deleteTarget}
        title={tf("删除工作区 {name}？", {
          name: (deleteTarget?.spec?.displayName || deleteTarget?.metadata.name || "").replace(/\s+personal$/i, "").trim(),
        })}
        body={t("工作区内的服务器、文件和备份都会被永久删除，且无法恢复。")}
        confirmLabel={t("删除工作区")}
        danger
        loading={deleting}
        onConfirm={() => void confirmDelete()}
        onClose={() => !deleting && setDeleteTarget(null)}
      />

      <RedeemCodeBatchModal
        open={redeemModalOpen}
        onClose={() => setRedeemModalOpen(false)}
      />

      <TenantOrdersModal
        tenant={ordersTarget}
        onClose={() => setOrdersTarget(null)}
        onUpdated={reload}
      />
    </div>
  );
}

export default function AdminTenantsPage() {
  return (
    <Suspense fallback={<Skeleton className="h-64 w-full rounded-[20px]" />}>
      <TenantsInner />
    </Suspense>
  );
}
