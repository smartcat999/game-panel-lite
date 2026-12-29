"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { Plus, RefreshCw, Search } from "lucide-react";
import { useConsole } from "../../../ConsoleProvider";
import { NotificationDetailModal } from "../../../../components/console/AuditDetailModal";
import { openFloatingToolbox } from "../../../../components/console/FloatingToolbox";
import {
  AlertDetailDrawer,
  AlertsTimelinePanel,
  ChannelsGridPanel,
  DeliveriesGridPanel,
} from "../../../../components/console/ObservabilityPanels";
import {
  Button,
  Card,
  Field,
  Input,
  Modal,
  PageHeader,
  PageTabs,
  Segmented,
  Select,
} from "../../../../components/console/ui";
import type { AlertItem, AuditEventItem } from "../../../lib/types";
import { errorMessage } from "../../../lib/session";
import { patchUrlParams } from "../../../lib/urlState";
import {
  type AlertChannelItem,
  type NotificationDeliveryRecord,
  buildNotificationRecords,
  CHANNEL_TYPE_OPTIONS,
  describeChannelType,
  detectChannelType,
  parseTenantAlertChannels,
  resolveBrowserConsoleOrigin,
} from "../../../lib/observability";
import { useWebI18n } from "@/app/lib/i18n";

type WorkspaceTab = "alerts" | "channels" | "deliveries";

export default function WorkspaceEventsPage() {
  const { t: tr, tf } = useWebI18n();
  const { apiFetch, tenant, tenantObj, canManageTenant, reload, toast } =
    useConsole();

  const [tab, setTab] = useState<WorkspaceTab>("alerts");
  const [events, setEvents] = useState<AuditEventItem[]>([]);
  const [alerts, setAlerts] = useState<AlertItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [q, setQ] = useState("");

  // In-place filters (no full-page jump)
  const [alertStatusFilter, setAlertStatusFilter] = useState<"all" | "firing" | "resolved">("all");
  const [deliveryStatusFilter, setDeliveryStatusFilter] = useState<
    "all" | "delivered" | "retrying" | "failed"
  >("all");
  const [channelFilter, setChannelFilter] = useState<string>("all");

  // Right-side slide-in drawers
  const [selectedAlert, setSelectedAlert] = useState<AlertItem | null>(null);
  const [selectedDelivery, setSelectedDelivery] = useState<NotificationDeliveryRecord | null>(null);

  // Channel CRUD modal
  const [modalOpen, setModalOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [channelType, setChannelType] = useState<AlertChannelItem["type"]>("feishu");
  const [channelName, setChannelName] = useState("");
  const [channelSeverity, setChannelSeverity] = useState<"all" | "critical">("all");
  const [channelUrl, setChannelUrl] = useState("");
  const [channelSecret, setChannelSecret] = useState("");
  const [saving, setSaving] = useState(false);
  const [testingId, setTestingId] = useState<string | null>(null);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const sp = new URLSearchParams(window.location.search);
    const t = sp.get("tab");
    const ch = sp.get("channel")?.trim();
    if (t === "audit" || t === "audits") {
      openFloatingToolbox({ tool: "audits", q: sp.get("q") || undefined });
      return;
    }
    if (ch) {
      setTab("deliveries");
      setChannelFilter(ch);
    } else if (t === "channels" || t === "deliveries") {
      setTab(t);
    }
  }, []);

  const load = useCallback(async () => {
    if (!tenant) return;
    setLoading(true);
    try {
      const [evRes, alRes] = await Promise.all([
        apiFetch(`/apis/core.gamepanel.io/v1/tenants/${encodeURIComponent(tenant)}/events?limit=150`),
        apiFetch(`/apis/core.gamepanel.io/v1/tenants/${encodeURIComponent(tenant)}/alerts?limit=100`),
      ]);
      if (evRes.ok) {
        const data = (await evRes.json()) as { items?: AuditEventItem[] };
        setEvents(data.items || []);
      }
      if (alRes.ok) {
        const data = (await alRes.json()) as { items?: AlertItem[] };
        setAlerts(data.items || []);
      }
    } finally {
      setLoading(false);
    }
  }, [apiFetch, tenant]);

  useEffect(() => {
    void load();
  }, [load]);

  const workspaceChannels = useMemo<AlertChannelItem[]>(() => {
    return parseTenantAlertChannels(
      tenantObj?.metadata.annotations,
      tenantObj?.spec.alertChannels,
    );
  }, [tenantObj]);

  const notificationRecords = useMemo(() => {
    return buildNotificationRecords(events, workspaceChannels, "tenant", tenant);
  }, [events, workspaceChannels, tenant]);

  const alertSummary = useMemo(() => {
    let firing = 0;
    let resolved = 0;
    for (const a of alerts) {
      if (a.state === "firing" && !a.silenced) firing += 1;
      else if (a.state === "resolved") resolved += 1;
    }
    return { firing, resolved };
  }, [alerts]);

  const filteredAlerts = useMemo(() => {
    const s = q.trim().toLowerCase();
    return alerts.filter((a) => {
      const isFiring = a.state === "firing";
      if (alertStatusFilter === "firing" && !isFiring) return false;
      if (alertStatusFilter === "resolved" && isFiring) return false;
      if (!s) return true;
      return (
        a.title.toLowerCase().includes(s) ||
        a.summary.toLowerCase().includes(s) ||
        a.targetName.toLowerCase().includes(s) ||
        (a.condition || "").toLowerCase().includes(s)
      );
    });
  }, [alerts, q, alertStatusFilter]);

  const filteredChannels = useMemo(() => {
    const s = q.trim().toLowerCase();
    if (!s) return workspaceChannels;
    return workspaceChannels.filter(
      (ch) =>
        ch.name.toLowerCase().includes(s) ||
        ch.url.toLowerCase().includes(s) ||
        describeChannelType(ch.type, ch.url).toLowerCase().includes(s),
    );
  }, [workspaceChannels, q]);

  const filteredDeliveries = useMemo(() => {
    const s = q.trim().toLowerCase();
    return notificationRecords.filter((rec) => {
      if (channelFilter !== "all" && rec.channelId !== channelFilter) return false;
      if (deliveryStatusFilter !== "all" && rec.status !== deliveryStatusFilter) return false;
      if (!s) return true;
      return (
        rec.channelName.toLowerCase().includes(s) ||
        rec.title.toLowerCase().includes(s) ||
        rec.message.toLowerCase().includes(s) ||
        (rec.error || "").toLowerCase().includes(s) ||
        rec.deliveryId.toLowerCase().includes(s)
      );
    });
  }, [notificationRecords, channelFilter, deliveryStatusFilter, q]);

  const activeChannelObj = useMemo(() => {
    if (channelFilter === "all") return null;
    return workspaceChannels.find((c) => c.id === channelFilter) || null;
  }, [channelFilter, workspaceChannels]);

  const selectedAlertDeliveries = useMemo(() => {
    if (!selectedAlert) return [];
    const target = selectedAlert.targetName.toLowerCase();
    const title = selectedAlert.title.toLowerCase();
    return notificationRecords
      .filter((rec) => {
        const hay = `${rec.title} ${rec.message}`.toLowerCase();
        return (target && hay.includes(target)) || (title && hay.includes(title));
      })
      .slice(0, 6);
  }, [selectedAlert, notificationRecords]);

  const switchTab = (next: WorkspaceTab) => {
    setTab(next);
    setQ("");
    if (next !== "deliveries") {
      setChannelFilter("all");
      setDeliveryStatusFilter("all");
    }
    patchUrlParams({
      tab: next === "alerts" ? null : next,
      channel: null,
      status: null,
    });
  };

  const drillToChannelDeliveries = (channelId: string) => {
    setChannelFilter(channelId);
    setDeliveryStatusFilter("all");
    setQ("");
    setTab("deliveries");
    patchUrlParams({ tab: "deliveries", channel: channelId, status: null });
  };

  // Channel CRUD
  const editingChannelOrig = editingId ? workspaceChannels.find((c) => c.id === editingId) : null;
  const channelDirty = !editingChannelOrig
    ? Boolean(channelUrl.trim())
    : channelType !== (editingChannelOrig.type || detectChannelType(editingChannelOrig.url)) ||
      channelName.trim() !== editingChannelOrig.name.trim() ||
      channelSeverity !== (editingChannelOrig.severity || "all") ||
      channelUrl.trim() !== editingChannelOrig.url.trim() ||
      channelSecret.trim() !== (editingChannelOrig.secret || "").trim();

  const openAddModal = () => {
    setEditingId(null);
    setChannelType("feishu");
    setChannelName("");
    setChannelSeverity("all");
    setChannelUrl("");
    setChannelSecret("");
    setModalOpen(true);
  };

  const openEditModal = (ch: AlertChannelItem) => {
    setEditingId(ch.id);
    setChannelType(ch.type || detectChannelType(ch.url));
    setChannelName(ch.name);
    setChannelSeverity(ch.severity || "all");
    setChannelUrl(ch.url);
    setChannelSecret(ch.secret || "");
    setModalOpen(true);
  };

  const handleSaveChannel = async (andTest = false) => {
    if (!tenant) return;
    const trimmedUrl = channelUrl.trim();
    if (!trimmedUrl) {
      toast("error", tr("请填写通知接收地址"));
      return;
    }
    setSaving(true);
    try {
      const id = editingId || `ch-${Date.now().toString(36)}`;
      const fallbackName = tr(
        CHANNEL_TYPE_OPTIONS.find((o) => o.value === channelType)?.shortLabel || "通知渠道",
      );
      const consoleURL = resolveBrowserConsoleOrigin();
      const idx = workspaceChannels.findIndex((c) => c.id === id);
      const entry: AlertChannelItem = {
        id,
        name: channelName.trim() || fallbackName,
        type: channelType,
        url: trimmedUrl,
        secret: channelSecret.trim() || undefined,
        consoleURL: consoleURL || (idx >= 0 ? workspaceChannels[idx].consoleURL : undefined),
        severity: channelSeverity,
        enabled: true,
        state: "healthy",
      };
      const next =
        idx >= 0
          ? workspaceChannels.map((c, i) => (i === idx ? { ...c, ...entry } : c))
          : [...workspaceChannels, entry];

      const primaryUrl = next.find((c) => c.enabled && c.url)?.url || "";
      const annotations: Record<string, string> = {
        ...(tenantObj?.metadata.annotations || {}),
        "core.gamepanel.io/alert-channels": JSON.stringify(next),
        "core.gamepanel.io/alert-webhook": primaryUrl,
      };
      if (andTest) {
        annotations["core.gamepanel.io/alert-webhook-test"] = `${id}|${new Date().toISOString()}`;
      }
      const res = await apiFetch(
        `/apis/core.gamepanel.io/v1/tenants/${encodeURIComponent(tenant)}`,
        {
          method: "PATCH",
          body: JSON.stringify({
            metadata: { annotations },
            spec: { alertChannels: next },
          }),
        },
      );
      if (!res.ok) throw new Error(await errorMessage(res, tr("保存通知渠道失败")));
      await reload();
      await load();
      if (andTest) {
        setEditingId(id);
        toast("success", tf("已保存并向渠道「{name}」发送测试通知", { name: entry.name }));
      } else {
        setModalOpen(false);
        toast("success", tf("已保存通知渠道「{name}」", { name: entry.name }));
      }
    } catch (e) {
      toast("error", e instanceof Error ? e.message : tr("保存失败"));
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteChannel = async (ch: AlertChannelItem) => {
    if (!tenant) return;
    try {
      const next = workspaceChannels.filter((c) => c.id !== ch.id);
      const primaryUrl = next.find((c) => c.enabled && c.url)?.url || "";
      const annotations: Record<string, string> = {
        ...(tenantObj?.metadata.annotations || {}),
        "core.gamepanel.io/alert-channels": JSON.stringify(next),
        "core.gamepanel.io/alert-webhook": primaryUrl,
      };
      const res = await apiFetch(
        `/apis/core.gamepanel.io/v1/tenants/${encodeURIComponent(tenant)}`,
        {
          method: "PATCH",
          body: JSON.stringify({
            metadata: { annotations },
            spec: { alertChannels: next },
          }),
        },
      );
      if (!res.ok) throw new Error(await errorMessage(res, tr("移除通知渠道失败")));
      if (channelFilter === ch.id) setChannelFilter("all");
      await reload();
      toast("success", tf("已移除通知渠道「{name}」", { name: ch.name }));
    } catch (e) {
      toast("error", e instanceof Error ? e.message : tr("删除失败"));
    }
  };

  const handleTestChannel = async (ch: AlertChannelItem) => {
    if (!tenant) return;
    setTestingId(ch.id);
    try {
      const consoleURL = resolveBrowserConsoleOrigin();
      const next = consoleURL
        ? workspaceChannels.map((c) => (c.id === ch.id ? { ...c, consoleURL } : c))
        : workspaceChannels;
      const annotations: Record<string, string> = {
        ...(tenantObj?.metadata.annotations || {}),
        "core.gamepanel.io/alert-webhook-test": `${ch.id}|${new Date().toISOString()}`,
      };
      if (consoleURL) {
        annotations["core.gamepanel.io/alert-channels"] = JSON.stringify(next);
      }
      const res = await apiFetch(
        `/apis/core.gamepanel.io/v1/tenants/${encodeURIComponent(tenant)}`,
        {
          method: "PATCH",
          body: JSON.stringify(
            consoleURL
              ? { metadata: { annotations }, spec: { alertChannels: next } }
              : { metadata: { annotations } },
          ),
        },
      );
      if (!res.ok) throw new Error(await errorMessage(res, tr("发送测试通知失败")));
      await reload();
      await load();
      toast("success", tf("已向渠道「{name}」发送测试通知", { name: ch.name }));
    } catch (e) {
      toast("error", e instanceof Error ? e.message : tr("发送测试失败"));
    } finally {
      setTestingId(null);
    }
  };

  const activePlaceholder =
    CHANNEL_TYPE_OPTIONS.find((o) => o.value === channelType)?.placeholder ||
    "https://open.feishu.cn/open-apis/bot/v2/hook/...";

  const searchPlaceholder =
    tab === "channels"
      ? tr("搜索渠道名称或接收地址...")
      : tab === "deliveries"
        ? tr("搜索通知标题、内容或错误信息...")
        : tr("搜索实例、规则或条件...");

  return (
    <div>
      {/* Locked PageHeader: exact same position and height across all 3 tabs */}
      <PageHeader
        title={tr("审计告警")}
        description={
          <span className="inline-flex flex-wrap items-center gap-x-3 gap-y-1 tabular-nums">
            <span className="inline-flex items-center gap-1.5">
              <span className="relative inline-flex h-2 w-2">
                {alertSummary.firing > 0 && (
                  <span className="gp-dot-halo absolute inset-0 rounded-full bg-[#D92D20]" />
                )}
                <span
                  className={`relative h-2 w-2 rounded-full ${
                    alertSummary.firing > 0 ? "bg-[#D92D20]" : "bg-[#1F9D55]"
                  }`}
                />
              </span>
              {alertSummary.firing > 0 ? (
                <span>
                  <strong className="font-semibold text-[#B42318]">
                    {alertSummary.firing}
                  </strong>{" "}
                  {tr("项触发中")}
                </span>
              ) : (
                <span>{tr("当前运行健康")}</span>
              )}
            </span>
            <span className="h-3 w-px bg-[#DDE1EE]" aria-hidden="true" />
            <span>
              {tr("已恢复")}{" "}
              <strong className="font-semibold text-[#14161F]">
                {alertSummary.resolved}
              </strong>
            </span>
            <span className="h-3 w-px bg-[#DDE1EE]" aria-hidden="true" />
            <span>
              {tr("通知渠道")}{" "}
              <strong className="font-semibold text-[#14161F]">
                {workspaceChannels.length}
              </strong>
            </span>
          </span>
        }
        actions={
          <div className="flex items-center gap-2">
            <Button variant="secondary" onClick={() => void load()}>
              <RefreshCw className="h-4 w-4" />
              {tr("刷新")}
            </Button>
            {canManageTenant && (
              <Button variant="primary" onClick={() => openAddModal()}>
                <Plus className="h-4 w-4" />
                {tr("添加渠道")}
              </Button>
            )}
          </div>
        }
      />

      <PageTabs<WorkspaceTab>
        className="mb-5"
        label={tr("工作区告警视图")}
        value={tab}
        onChange={switchTab}
        items={[
          { value: "alerts", label: tr("实时告警") },
          { value: "channels", label: tr("通知渠道") },
          { value: "deliveries", label: tr("通知记录") },
        ]}
      />

      <search aria-label={tr("告警筛选")} className="mb-5 flex min-h-10 flex-wrap items-center justify-between gap-2.5 sm:gap-3">
        <div className="order-2 flex max-w-full flex-wrap items-center gap-2.5 sm:order-1">
          {tab === "alerts" && (
            <div className="max-w-full overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
              <Segmented
                label={tr("告警状态筛选")}
                value={alertStatusFilter}
                onChange={(v) => setAlertStatusFilter(v as "all" | "firing" | "resolved")}
                items={[
                  { value: "all", label: tr("全部") },
                  { value: "firing", label: tr("触发中") },
                  { value: "resolved", label: tr("已恢复") },
                ]}
              />
            </div>
          )}

          {tab === "deliveries" && (
            <>
              <div className="max-w-full overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
                <Segmented
                  label={tr("通知送达状态筛选")}
                  value={deliveryStatusFilter}
                  onChange={(v) => {
                    const next = v as "all" | "delivered" | "retrying" | "failed";
                    setDeliveryStatusFilter(next);
                    patchUrlParams({ status: next === "all" ? null : next });
                  }}
                  items={[
                    { value: "all", label: tr("全部") },
                    { value: "delivered", label: tr("已送达") },
                    { value: "retrying", label: tr("重试中") },
                    { value: "failed", label: tr("发送失败") },
                  ]}
                />
              </div>
              {activeChannelObj && (
                <button
                  type="button"
                  onClick={() => {
                    setChannelFilter("all");
                    patchUrlParams({ channel: null });
                  }}
                  className="inline-flex h-9 items-center gap-1 rounded-lg bg-[var(--gp-accent-soft)] px-2.5 text-xs font-medium text-[var(--gp-accent)] transition-opacity hover:opacity-85"
                >
                  <span>{tr("渠道：")}{activeChannelObj.name}</span>
                  <span>×</span>
                </button>
              )}
            </>
          )}
        </div>

        <div className="order-1 relative w-full sm:order-2 sm:w-72">
          <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[#8A90A6]" />
          <Input
            type="search"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder={searchPlaceholder}
            aria-label={searchPlaceholder}
            className="pl-10"
          />
        </div>
      </search>

      <Card className="flex flex-col overflow-hidden sm:min-h-[460px]">

        {tab === "alerts" ? (
          <AlertsTimelinePanel
            allAlerts={alerts}
            filteredAlerts={filteredAlerts}
            loading={loading}
            emptyTitle={alerts.length === 0 ? tr("当前工作区运行健康") : tr("未检索到匹配的告警")}
            emptyBody={
              alerts.length === 0
                ? tr("所有游戏服务器均未触发资源占用或异常退出告警。")
                : tr("请尝试切换状态筛选、清除时段选择或更换关键词。")
            }
            onSelectAlert={setSelectedAlert}
            onResetFilters={() => {
              setAlertStatusFilter("all");
              setQ("");
            }}
          />
        ) : tab === "channels" ? (
          <ChannelsGridPanel
            channels={filteredChannels}
            loading={loading}
            canManage={canManageTenant}
            testingId={testingId}
            emptyTitle={tr("当前工作区暂未配置通知渠道")}
            emptyBody={tr("支持添加多个飞书、钉钉、企业微信、Slack、Telegram 或自定义 Webhook 渠道，异常时并发推送。")}
            onAdd={openAddModal}
            onOpenDeliveries={drillToChannelDeliveries}
            onTest={(ch) => void handleTestChannel(ch)}
            onEdit={openEditModal}
            onDelete={(ch) => void handleDeleteChannel(ch)}
          />
        ) : (
          <DeliveriesGridPanel
            deliveries={filteredDeliveries}
            loading={loading}
            onSelectDelivery={setSelectedDelivery}
            emptyAction={
              activeChannelObj && canManageTenant ? (
                <Button
                  variant="primary"
                  size="sm"
                  disabled={testingId === activeChannelObj.id}
                  onClick={() => void handleTestChannel(activeChannelObj)}
                >
                  {testingId === activeChannelObj.id ? tr("发送中...") : tr("发送测试")}
                </Button>
              ) : undefined
            }
          />
        )}
      </Card>

      <AlertDetailDrawer
        alert={selectedAlert}
        tenant={tenant}
        deliveries={selectedAlertDeliveries}
        onClose={() => setSelectedAlert(null)}
        onInspectDelivery={(rec) => setSelectedDelivery(rec)}
      />

      <NotificationDetailModal
        delivery={selectedDelivery}
        onClose={() => setSelectedDelivery(null)}
      />

      <Modal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        title={editingId ? tr("编辑通知渠道") : tr("添加通知渠道")}
        width="max-w-lg"
        footer={
          <div className="flex w-full flex-wrap items-center justify-between gap-2">
            <Button
              variant="secondary"
              onClick={() => void handleSaveChannel(true)}
              disabled={saving}
            >
              {tr("发送测试")}
            </Button>
            <div className="flex items-center gap-2">
              <Button variant="ghost" onClick={() => setModalOpen(false)}>
                {tr("取消")}
              </Button>
              <Button
                variant="primary"
                onClick={() => void handleSaveChannel(false)}
                disabled={saving || !channelDirty || !channelUrl.trim()}
              >
                {saving ? tr("保存中...") : tr("保存渠道")}
              </Button>
            </div>
          </div>
        }
      >
        <div className="space-y-4">
          <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2">
            <Field label={tr("渠道名称")}>
              <Input
                value={channelName}
                onChange={(e) => setChannelName(e.target.value)}
                placeholder={tr("例如：工作区服主飞书群")}
              />
            </Field>
            <Field label={tr("渠道类型")}>
              <Select
                value={channelType}
                onChange={(e) => setChannelType(e.target.value as AlertChannelItem["type"])}
              >
                {CHANNEL_TYPE_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {tr(opt.label)}
                  </option>
                ))}
              </Select>
            </Field>
          </div>

          <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2">
            <Field label={tr("订阅告警级别")}>
              <Select
                value={channelSeverity}
                onChange={(e) => setChannelSeverity(e.target.value as "all" | "critical")}
              >
                <option value="all">{tr("全部告警（警告 + 严重）")}</option>
                <option value="critical">{tr("仅严重告警")}</option>
              </Select>
            </Field>
            <Field label={tr("签名密钥（选填）")}>
              <Input
                value={channelSecret}
                onChange={(e) => setChannelSecret(e.target.value)}
                placeholder={tr("选填，自动附加 HMAC-SHA256 签名")}
              />
            </Field>
          </div>

          <Field label={tr("接收地址")}>
            <Input
              value={channelUrl}
              onChange={(e) => setChannelUrl(e.target.value)}
              className="font-mono text-xs"
              placeholder={activePlaceholder}
            />
          </Field>
        </div>
      </Modal>
    </div>
  );
}
