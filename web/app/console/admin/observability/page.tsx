"use client";

import { Suspense, useCallback, useEffect, useMemo, useState } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { Pencil, Plus, Power, RefreshCw, Search, Trash2 } from "lucide-react";
import { useConsole } from "../../ConsoleProvider";
import { NotificationDetailModal } from "../../../components/console/AuditDetailModal";
import { openFloatingToolbox } from "../../../components/console/FloatingToolbox";
import {
  AlertDetailDrawer,
  AlertsTimelinePanel,
  ChannelsGridPanel,
  DeliveriesGridPanel,
} from "../../../components/console/ObservabilityPanels";
import {
  Badge,
  Button,
  Card,
  EmptyState,
  Field,
  Input,
  Modal,
  MoreMenu,
  PageHeader,
  PageTabs,
  Segmented,
  Select,
  Skeleton,
} from "../../../components/console/ui";
import type { AlertItem, AuditEventItem } from "../../lib/types";
import { tenantServerRoute } from "../../lib/routes";
import { errorMessage } from "../../lib/session";
import { useWebI18n } from "../../../lib/i18n";
import {
  ALERT_METRIC_OPTIONS,
  type AlertChannelItem,
  type AlertRuleItem,
  type NotificationDeliveryRecord,
  buildNotificationRecords,
  CHANNEL_TYPE_OPTIONS,
  DEFAULT_ALERT_RULES,
  defaultForSecondsForMetric,
  describeChannelType,
  detectChannelType,
  formatRuleConditionExpr,
  formatRuleScopeLabel,
  inferMetricForAlert,
  matchAlertsForRule,
  parsePlatformAlertChannels,
  parsePlatformAlertRules,
  parseTenantAlertChannels,
  resolveBrowserConsoleOrigin,
} from "../../lib/observability";

type ObservabilityTab = "alerts" | "rules" | "channels" | "deliveries";

function resolveObservabilityTab(
  rawTab: string | null,
  hasRule: boolean,
  hasChannel: boolean,
): ObservabilityTab {
  if (hasRule) return "alerts";
  if (hasChannel) return "deliveries";
  if (rawTab === "rules" || rawTab === "channels" || rawTab === "deliveries") {
    return rawTab;
  }
  return "alerts";
}

function AdminObservabilityInner() {
  const router = useRouter();
  const pathname = usePathname() || "/console/admin/observability";
  const searchParams = useSearchParams();
  const searchParamsKey = searchParams.toString();
  const { apiFetch, tenants, reload, toast, setTenant } = useConsole();
  const { t, tf } = useWebI18n();

  const [tab, setTab] = useState<ObservabilityTab>(() =>
    resolveObservabilityTab(
      searchParams.get("tab"),
      Boolean(searchParams.get("rule")?.trim()),
      Boolean(searchParams.get("channel")?.trim()),
    ),
  );
  const [alerts, setAlerts] = useState<AlertItem[]>([]);
  const [events, setEvents] = useState<AuditEventItem[]>([]);
  const [coreLoading, setCoreLoading] = useState(true);
  const [q, setQ] = useState("");

  // In-place filters (zero page jump)
  const [alertStateFilter, setAlertStateFilter] = useState<"all" | "firing" | "resolved">("all");
  const [ruleStatusFilter, setRuleStatusFilter] = useState<"all" | "firing" | "critical">("all");
  const [deliveryStatusFilter, setDeliveryStatusFilter] = useState<
    "all" | "delivered" | "retrying" | "failed"
  >("all");
  const [ruleFilter, setRuleFilter] = useState<string>(
    () => searchParams.get("rule")?.trim() || "all",
  );
  const [channelFilter, setChannelFilter] = useState<string>(
    () => searchParams.get("channel")?.trim() || "all",
  );

  // Right-side drawers
  const [selectedAlert, setSelectedAlert] = useState<AlertItem | null>(null);
  const [selectedDelivery, setSelectedDelivery] = useState<NotificationDeliveryRecord | null>(null);

  // Channel modal state
  const [modalOpen, setModalOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [channelType, setChannelType] = useState<AlertChannelItem["type"]>("feishu");
  const [channelName, setChannelName] = useState("");
  const [channelSeverity, setChannelSeverity] = useState<"all" | "critical">("all");
  const [channelUrl, setChannelUrl] = useState("");
  const [channelSecret, setChannelSecret] = useState("");
  const [saving, setSaving] = useState(false);
  const [testingId, setTestingId] = useState<string | null>(null);

  // Rule modal state
  const [ruleModalOpen, setRuleModalOpen] = useState(false);
  const [editingRuleId, setEditingRuleId] = useState<string | null>(null);
  const [ruleTitle, setRuleTitle] = useState("");
  const [ruleMetric, setRuleMetric] =
    useState<AlertRuleItem["metric"]>("memory_usage_ratio");
  const [ruleThreshold, setRuleThreshold] = useState<number>(85);
  const [ruleForSeconds, setRuleForSeconds] = useState<number>(120);
  const [ruleSeverity, setRuleSeverity] = useState<"warning" | "critical">("warning");
  const [ruleScope, setRuleScope] = useState<string>("all");
  const [ruleEnabled, setRuleEnabled] = useState<boolean>(true);
  const [ruleDesc, setRuleDesc] = useState("");
  const [savingRule, setSavingRule] = useState(false);

  useEffect(() => {
    const sp = new URLSearchParams(searchParamsKey);
    const rawTab = sp.get("tab");
    const nextRule = sp.get("rule")?.trim() || "";
    const nextChannel = sp.get("channel")?.trim() || "";
    const nextQ = sp.get("q");
    if (rawTab === "audits" || rawTab === "logs") {
      openFloatingToolbox({
        tool: rawTab === "logs" ? "logs" : "audits",
        q: nextQ?.trim() || undefined,
      });
      return;
    }
    const nextTab = resolveObservabilityTab(rawTab, Boolean(nextRule), Boolean(nextChannel));
    setTab(nextTab);
    setRuleFilter(nextRule || "all");
    setChannelFilter(nextChannel || "all");
    if (nextQ !== null) setQ(nextQ);
  }, [searchParamsKey]);

  const replaceObservabilityUrl = useCallback(
    (nextParams: Record<string, string | null>, resetOthers = false) => {
      const sp = resetOthers ? new URLSearchParams() : new URLSearchParams(searchParamsKey);
      for (const [k, v] of Object.entries(nextParams)) {
        if (!v) sp.delete(k);
        else sp.set(k, v);
      }
      const qs = sp.toString();
      router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false });
    },
    [pathname, router, searchParamsKey],
  );

  const loadCore = useCallback(async () => {
    setCoreLoading(true);
    try {
      const [alRes, evRes] = await Promise.all([
        apiFetch("/apis/core.gamepanel.io/v1/alerts?limit=200"),
        apiFetch("/apis/core.gamepanel.io/v1/events?limit=200&tenant=all"),
      ]);
      if (alRes.ok) {
        const data = (await alRes.json()) as { items?: AlertItem[] };
        setAlerts(data.items || []);
      }
      if (evRes.ok) {
        const data = (await evRes.json()) as { items?: AuditEventItem[] };
        setEvents(data.items || []);
      }
    } finally {
      setCoreLoading(false);
    }
  }, [apiFetch]);

  useEffect(() => {
    void loadCore();
  }, [loadCore]);

  const switchTab = (nextTab: ObservabilityTab) => {
    setTab(nextTab);
    setQ("");
    if (nextTab !== "alerts") {
      setRuleFilter("all");
      setAlertStateFilter("all");
    }
    if (nextTab !== "deliveries") {
      setChannelFilter("all");
      setDeliveryStatusFilter("all");
    }
    replaceObservabilityUrl({ tab: nextTab === "alerts" ? null : nextTab }, true);
  };

  const drillToRuleAlerts = (ruleId: string) => {
    setRuleFilter(ruleId);
    setAlertStateFilter("all");
    setQ("");
    setTab("alerts");
    replaceObservabilityUrl({ tab: null, rule: ruleId, channel: null }, true);
  };

  const drillToChannelDeliveries = (channelId: string) => {
    setChannelFilter(channelId);
    setDeliveryStatusFilter("all");
    setQ("");
    setTab("deliveries");
    replaceObservabilityUrl({ tab: "deliveries", channel: channelId, rule: null }, true);
  };

  // ==================== Derivations ====================
  const platformCarrier = useMemo(() => {
    return tenants.find((tenant) => tenant.metadata.name === "admin") || tenants[0] || null;
  }, [tenants]);

  const platformChannels = useMemo<AlertChannelItem[]>(() => {
    return parsePlatformAlertChannels(
      platformCarrier?.metadata.annotations,
      platformCarrier?.spec.platformAlertChannels,
    );
  }, [platformCarrier]);

  const platformRules = useMemo<AlertRuleItem[]>(() => {
    return parsePlatformAlertRules(
      platformCarrier?.metadata.annotations,
      platformCarrier?.spec.alertRules as Array<Partial<AlertRuleItem>> | undefined,
    );
  }, [platformCarrier]);

  const missingBuiltinRules = useMemo<AlertRuleItem[]>(() => {
    return DEFAULT_ALERT_RULES.filter(
      (def) => !platformRules.some((r) => r.id === def.id || r.metric === def.metric),
    );
  }, [platformRules]);

  const rulesWithAlerts = useMemo(() => {
    const matchedAlertNames = new Set<string>();
    const list = platformRules.map((rule) => {
      const matched = matchAlertsForRule(rule, alerts);
      for (const a of matched) matchedAlertNames.add(a.metadata.name);
      const firingCount = matched.filter((a) => a.state !== "resolved" && !a.silenced).length;
      const silencedCount = matched.filter((a) => a.state !== "resolved" && a.silenced).length;
      return { rule, matched, firingCount, silencedCount };
    });

    const unmatched = alerts.filter((a) => !matchedAlertNames.has(a.metadata.name));
    if (unmatched.length > 0) {
      const grouped = new Map<AlertRuleItem["metric"], AlertItem[]>();
      for (const a of unmatched) {
        const metric = inferMetricForAlert(a);
        const bucket = grouped.get(metric) || [];
        bucket.push(a);
        grouped.set(metric, bucket);
      }
      for (const [metric, group] of grouped.entries()) {
        const existing = list.find((item) => item.rule.metric === metric);
        if (existing) {
          existing.matched = [...existing.matched, ...group];
          existing.firingCount = existing.matched.filter(
            (a) => a.state !== "resolved" && !a.silenced,
          ).length;
          existing.silencedCount = existing.matched.filter(
            (a) => a.state !== "resolved" && a.silenced,
          ).length;
          continue;
        }
        const defaultTemplate = DEFAULT_ALERT_RULES.find((r) => r.metric === metric);
        const metaOpt = ALERT_METRIC_OPTIONS.find((m) => m.value === metric);
        const fallbackRule: AlertRuleItem = defaultTemplate || {
          id: `rule-${metric}`,
          title: metaOpt?.defaultTitle ? t(metaOpt.defaultTitle) : t("监控告警规则"),
          description: metaOpt?.defaultDesc ? t(metaOpt.defaultDesc) : "",
          metric,
          threshold: metaOpt?.defaultThreshold ?? 85,
          forSeconds: metaOpt?.defaultForSeconds ?? 0,
          severity:
            metric === "container_oom_events" ||
            metric === "instance_node_phase" ||
            metric === "node_heartbeat_age"
              ? "critical"
              : "warning",
          scope: metaOpt?.defaultScope ?? "all",
          enabled: true,
        };
        list.push({
          rule: fallbackRule,
          matched: group,
          firingCount: group.filter((a) => a.state !== "resolved" && !a.silenced).length,
          silencedCount: group.filter((a) => a.state !== "resolved" && a.silenced).length,
        });
      }
    }

    return [...list].sort((a, b) => {
      if (a.firingCount > 0 && b.firingCount === 0) return -1;
      if (a.firingCount === 0 && b.firingCount > 0) return 1;
      if (a.matched.length > 0 && b.matched.length === 0) return -1;
      if (a.matched.length === 0 && b.matched.length > 0) return 1;
      if (a.rule.enabled !== b.rule.enabled) return a.rule.enabled ? -1 : 1;
      return 0;
    });
  }, [platformRules, alerts, t]);

  const activeRuleEntry = useMemo(() => {
    if (ruleFilter === "all") return null;
    return rulesWithAlerts.find((item) => item.rule.id === ruleFilter) || null;
  }, [ruleFilter, rulesWithAlerts]);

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
    const base = activeRuleEntry ? activeRuleEntry.matched : alerts;
    const s = q.trim().toLowerCase();
    return base.filter((a) => {
      const isFiring = a.state === "firing";
      if (alertStateFilter === "firing" && !isFiring) return false;
      if (alertStateFilter === "resolved" && isFiring) return false;
      if (!s) return true;
      return (
        a.title.toLowerCase().includes(s) ||
        a.summary.toLowerCase().includes(s) ||
        a.targetName.toLowerCase().includes(s) ||
        (a.condition || "").toLowerCase().includes(s) ||
        (a.metadata.tenant || "").toLowerCase().includes(s)
      );
    });
  }, [activeRuleEntry, alerts, alertStateFilter, q]);

  const filteredRulesWithAlerts = useMemo(() => {
    const s = q.trim().toLowerCase();
    return rulesWithAlerts.filter(({ rule: r, matched, firingCount }) => {
      if (ruleStatusFilter === "firing" && firingCount === 0) return false;
      if (ruleStatusFilter === "critical" && r.severity !== "critical") return false;
      if (!s) return true;
      const scopeLabel = formatRuleScopeLabel(r);
      const ruleHit =
        r.title.toLowerCase().includes(s) ||
        t(r.title).toLowerCase().includes(s) ||
        r.description.toLowerCase().includes(s) ||
        t(r.description).toLowerCase().includes(s) ||
        r.metric.toLowerCase().includes(s) ||
        scopeLabel.toLowerCase().includes(s) ||
        t(scopeLabel).toLowerCase().includes(s);
      const alertHit = matched.some(
        (a) =>
          a.title.toLowerCase().includes(s) ||
          a.targetName.toLowerCase().includes(s),
      );
      return ruleHit || alertHit;
    });
  }, [rulesWithAlerts, q, ruleStatusFilter, t]);

  const allClusterChannels = useMemo<AlertChannelItem[]>(() => {
    const list: AlertChannelItem[] = [...platformChannels];
    for (const tenant of tenants) {
      for (const ch of parseTenantAlertChannels(tenant.metadata.annotations, tenant.spec.alertChannels)) {
        if (!list.some((item) => item.id === ch.id)) list.push(ch);
      }
    }
    return list;
  }, [platformChannels, tenants]);

  const notificationRecords = useMemo(() => {
    return buildNotificationRecords(events, allClusterChannels, "platform");
  }, [events, allClusterChannels]);

  const filteredChannels = useMemo(() => {
    const s = q.trim().toLowerCase();
    if (!s) return platformChannels;
    return platformChannels.filter(
      (ch) => {
        const typeDesc = describeChannelType(ch.type, ch.url);
        return (
          ch.name.toLowerCase().includes(s) ||
          ch.url.toLowerCase().includes(s) ||
          typeDesc.toLowerCase().includes(s) ||
          t(typeDesc).toLowerCase().includes(s)
        );
      },
    );
  }, [platformChannels, q, t]);

  const activeChannelObj = useMemo(() => {
    if (channelFilter === "all") return null;
    return (
      platformChannels.find((c) => c.id === channelFilter) ||
      allClusterChannels.find((c) => c.id === channelFilter) ||
      null
    );
  }, [channelFilter, platformChannels, allClusterChannels]);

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

  // ==================== Rule & Channel Mutations ====================
  const selectedMetricOption = useMemo(() => {
    return ALERT_METRIC_OPTIONS.find((m) => m.value === ruleMetric) || ALERT_METRIC_OPTIONS[0];
  }, [ruleMetric]);

  const persistRules = async (nextRules: AlertRuleItem[], successMessage: string) => {
    if (!platformCarrier) return;
    setSavingRule(true);
    try {
      const annotations: Record<string, string> = {
        ...(platformCarrier.metadata.annotations || {}),
        "core.gamepanel.io/platform-alert-rules": JSON.stringify(nextRules),
      };
      const res = await apiFetch(
        `/apis/core.gamepanel.io/v1/tenants/${encodeURIComponent(platformCarrier.metadata.name)}`,
        {
          method: "PATCH",
          body: JSON.stringify({
            metadata: { annotations },
            spec: { alertRules: nextRules },
          }),
        },
      );
      if (!res.ok) throw new Error(await errorMessage(res, t("保存监控规则失败")));
      await reload();
      await loadCore();
      toast("success", successMessage);
    } catch (e) {
      toast("error", e instanceof Error ? e.message : t("保存监控规则失败"));
    } finally {
      setSavingRule(false);
    }
  };

  const openAddRuleModal = () => {
    const defMetric = ALERT_METRIC_OPTIONS[0];
    setEditingRuleId(null);
    setRuleMetric(defMetric.value);
    setRuleTitle(t(defMetric.defaultTitle));
    setRuleThreshold(defMetric.defaultThreshold);
    setRuleForSeconds(defMetric.defaultForSeconds);
    setRuleSeverity("warning");
    setRuleScope(defMetric.defaultScope);
    setRuleEnabled(true);
    setRuleDesc(t(defMetric.defaultDesc));
    setRuleModalOpen(true);
  };

  const openEditRuleModal = (r: AlertRuleItem) => {
    setEditingRuleId(r.id);
    setRuleMetric(r.metric);
    setRuleTitle(r.title);
    setRuleThreshold(r.threshold);
    setRuleForSeconds(r.forSeconds ?? defaultForSecondsForMetric(r.metric));
    setRuleSeverity(r.severity || "warning");
    setRuleScope(r.scope || "all");
    setRuleEnabled(r.enabled);
    setRuleDesc(r.description || "");
    setRuleModalOpen(true);
  };

  const handleMetricChange = (nextMetric: AlertRuleItem["metric"]) => {
    setRuleMetric(nextMetric);
    const meta = ALERT_METRIC_OPTIONS.find((m) => m.value === nextMetric);
    if (meta) setRuleForSeconds(meta.defaultForSeconds);
    if (meta && !editingRuleId) {
      setRuleTitle(t(meta.defaultTitle));
      setRuleThreshold(meta.defaultThreshold);
      setRuleSeverity(
        nextMetric === "container_oom_events" ||
          nextMetric === "instance_node_phase" ||
          nextMetric === "node_heartbeat_age"
          ? "critical"
          : "warning",
      );
      setRuleScope(meta.defaultScope);
      setRuleDesc(t(meta.defaultDesc));
    }
  };

  const handleSaveRule = async () => {
    const title = ruleTitle.trim() || t(selectedMetricOption.defaultTitle);
    const hasNumericThreshold = selectedMetricOption.unit !== "event";
    const threshold = hasNumericThreshold
      ? Math.max(1, Number(ruleThreshold) || selectedMetricOption.defaultThreshold)
      : 1;
    const supportsForWindow =
      selectedMetricOption.unit !== "event" && ruleMetric !== "node_heartbeat_age";
    const forSeconds = supportsForWindow
      ? Math.max(15, Number(ruleForSeconds) || selectedMetricOption.defaultForSeconds)
      : 0;
    const id = editingRuleId || `rule-${Date.now().toString(36)}`;
    const entry: AlertRuleItem = {
      id,
      title,
      description: ruleDesc.trim() || t(selectedMetricOption.defaultDesc),
      metric: ruleMetric,
      threshold,
      forSeconds,
      severity: ruleSeverity,
      scope: ruleScope,
      enabled: ruleEnabled,
    };
    const idx = platformRules.findIndex((r) => r.id === id);
    const next =
      idx >= 0
        ? platformRules.map((r, i) => (i === idx ? entry : r))
        : [...platformRules, entry];
    await persistRules(next, tf("已保存监控规则「{title}」", { title: t(entry.title) }));
    setRuleModalOpen(false);
  };

  const handleToggleRule = async (r: AlertRuleItem) => {
    const exists = platformRules.some((item) => item.id === r.id);
    const next = exists
      ? platformRules.map((item) =>
          item.id === r.id ? { ...item, enabled: !item.enabled } : item,
        )
      : [...platformRules, { ...r, enabled: !r.enabled }];
    await persistRules(
      next,
      !r.enabled
        ? tf("已启用监控规则「{title}」", { title: t(r.title) })
        : tf("已停用监控规则「{title}」", { title: t(r.title) }),
    );
  };

  const handleDeleteRule = async (r: AlertRuleItem) => {
    const next = platformRules.filter((item) => item.id !== r.id);
    if (ruleFilter === r.id) setRuleFilter("all");
    await persistRules(next, tf("已删除监控规则「{title}」", { title: t(r.title) }));
  };

  const handleResetDefaultRules = async () => {
    await persistRules(DEFAULT_ALERT_RULES, t("已恢复系统内置默认监控规则"));
    setRuleModalOpen(false);
  };

  const handleSyncMissingBuiltinRules = async () => {
    if (missingBuiltinRules.length === 0) return;
    const anchorIdx = platformRules.findIndex(
      (r) => r.id === "rule-node-heartbeat" || r.metric === "node_heartbeat_age",
    );
    const merged =
      anchorIdx >= 0
        ? [
            ...platformRules.slice(0, anchorIdx + 1),
            ...missingBuiltinRules,
            ...platformRules.slice(anchorIdx + 1),
          ]
        : [...platformRules, ...missingBuiltinRules];
    await persistRules(merged, t("已同步系统新增内置监控规则"));
  };

  const editingRuleOrig = editingRuleId ? platformRules.find((r) => r.id === editingRuleId) : null;
  const ruleDirty = !editingRuleOrig
    ? Boolean(ruleTitle.trim())
    : ruleMetric !== editingRuleOrig.metric ||
      ruleTitle.trim() !== editingRuleOrig.title.trim() ||
      Number(ruleThreshold) !== Number(editingRuleOrig.threshold) ||
      Number(ruleForSeconds) !==
        Number(editingRuleOrig.forSeconds ?? defaultForSecondsForMetric(editingRuleOrig.metric)) ||
      ruleSeverity !== (editingRuleOrig.severity || "warning") ||
      ruleScope !== (editingRuleOrig.scope || "all") ||
      ruleEnabled !== editingRuleOrig.enabled ||
      ruleDesc.trim() !== (editingRuleOrig.description || "").trim();

  const editingChannelOrig = editingId ? platformChannels.find((c) => c.id === editingId) : null;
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
    if (!platformCarrier) return;
    const trimmedUrl = channelUrl.trim();
    if (!trimmedUrl) {
      toast("error", t("请填写通知接收地址"));
      return;
    }
    setSaving(true);
    try {
      const id = editingId || `pch-${Date.now().toString(36)}`;
      const channelShortLabel = CHANNEL_TYPE_OPTIONS.find((o) => o.value === channelType)?.shortLabel;
      const fallbackName = channelShortLabel ? t(channelShortLabel) : t("平台通知渠道");
      const consoleURL = resolveBrowserConsoleOrigin();
      const idx = platformChannels.findIndex((c) => c.id === id);
      const entry: AlertChannelItem = {
        id,
        name: channelName.trim() || fallbackName,
        type: channelType,
        url: trimmedUrl,
        secret: channelSecret.trim() || undefined,
        consoleURL: consoleURL || (idx >= 0 ? platformChannels[idx].consoleURL : undefined),
        severity: channelSeverity,
        enabled: true,
        state: "healthy",
      };
      const next =
        idx >= 0
          ? platformChannels.map((c, i) => (i === idx ? { ...c, ...entry } : c))
          : [...platformChannels, entry];

      const annotations: Record<string, string> = {
        ...(platformCarrier.metadata.annotations || {}),
        "core.gamepanel.io/platform-alert-channels": JSON.stringify(next),
      };
      if (andTest) {
        annotations["core.gamepanel.io/platform-alert-webhook-test"] =
          `${id}|${new Date().toISOString()}`;
      }
      const res = await apiFetch(
        `/apis/core.gamepanel.io/v1/tenants/${encodeURIComponent(platformCarrier.metadata.name)}`,
        {
          method: "PATCH",
          body: JSON.stringify({
            metadata: { annotations },
            spec: { platformAlertChannels: next },
          }),
        },
      );
      if (!res.ok) throw new Error(await errorMessage(res, t("保存平台通知渠道失败")));
      await reload();
      await loadCore();
      if (andTest) {
        setEditingId(id);
        toast("success", tf("已保存并向平台渠道「{name}」发送测试通知", { name: entry.name }));
      } else {
        setModalOpen(false);
        toast("success", tf("已保存平台通知渠道「{name}」", { name: entry.name }));
      }
    } catch (e) {
      toast("error", e instanceof Error ? e.message : t("保存失败"));
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteChannel = async (ch: AlertChannelItem) => {
    if (!platformCarrier) return;
    try {
      const next = platformChannels.filter((c) => c.id !== ch.id);
      const annotations: Record<string, string> = {
        ...(platformCarrier.metadata.annotations || {}),
        "core.gamepanel.io/platform-alert-channels": JSON.stringify(next),
      };
      const res = await apiFetch(
        `/apis/core.gamepanel.io/v1/tenants/${encodeURIComponent(platformCarrier.metadata.name)}`,
        {
          method: "PATCH",
          body: JSON.stringify({
            metadata: { annotations },
            spec: { platformAlertChannels: next },
          }),
        },
      );
      if (!res.ok) throw new Error(await errorMessage(res, t("移除平台通知渠道失败")));
      if (channelFilter === ch.id) setChannelFilter("all");
      await reload();
      toast("success", tf("已移除平台通知渠道「{name}」", { name: ch.name }));
    } catch (e) {
      toast("error", e instanceof Error ? e.message : t("删除失败"));
    }
  };

  const handleTestChannel = async (ch: AlertChannelItem) => {
    if (!platformCarrier) return;
    setTestingId(ch.id);
    try {
      const consoleURL = resolveBrowserConsoleOrigin();
      const next = consoleURL
        ? platformChannels.map((c) => (c.id === ch.id ? { ...c, consoleURL } : c))
        : platformChannels;
      const annotations: Record<string, string> = {
        ...(platformCarrier.metadata.annotations || {}),
        "core.gamepanel.io/platform-alert-webhook-test": `${ch.id}|${new Date().toISOString()}`,
      };
      if (consoleURL) {
        annotations["core.gamepanel.io/platform-alert-channels"] = JSON.stringify(next);
      }
      const res = await apiFetch(
        `/apis/core.gamepanel.io/v1/tenants/${encodeURIComponent(platformCarrier.metadata.name)}`,
        {
          method: "PATCH",
          body: JSON.stringify(
            consoleURL
              ? { metadata: { annotations }, spec: { platformAlertChannels: next } }
              : { metadata: { annotations } },
          ),
        },
      );
      if (!res.ok) throw new Error(await errorMessage(res, t("发送测试通知失败")));
      await reload();
      await loadCore();
      toast("success", tf("已向平台渠道「{name}」发送测试通知", { name: ch.name }));
    } catch (e) {
      toast("error", e instanceof Error ? e.message : t("发送测试失败"));
    } finally {
      setTestingId(null);
    }
  };

  const activePlaceholder =
    CHANNEL_TYPE_OPTIONS.find((o) => o.value === channelType)?.placeholder ||
    "https://open.feishu.cn/open-apis/bot/v2/hook/...";

  const searchPlaceholder =
    tab === "rules"
      ? t("搜索规则名称、指标或作用范围...")
      : tab === "channels"
        ? t("搜索渠道名称或接收地址...")
        : tab === "deliveries"
          ? t("搜索通知标题、内容或错误信息...")
          : t("搜索节点、工作区、实例或条件...");

  return (
    <div>
      {/* Locked PageHeader: exact same structure & height across all 4 tabs */}
      <PageHeader
        title={t("观测中心")}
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
                  {t("项触发中")}
                </span>
              ) : (
                <span>{t("当前运行健康")}</span>
              )}
            </span>
            <span className="h-3 w-px bg-[#DDE1EE]" aria-hidden="true" />
            <span>
              {t("已恢复")}{" "}
              <strong className="font-semibold text-[#14161F]">
                {alertSummary.resolved}
              </strong>
            </span>
            <span className="h-3 w-px bg-[#DDE1EE]" aria-hidden="true" />
            <span>
              {t("告警规则")}{" "}
              <strong className="font-semibold text-[#14161F]">
                {rulesWithAlerts.length}
              </strong>
            </span>
            <span className="h-3 w-px bg-[#DDE1EE]" aria-hidden="true" />
            <span>
              {t("通知渠道")}{" "}
              <strong className="font-semibold text-[#14161F]">
                {platformChannels.length}
              </strong>
            </span>
          </span>
        }
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <Button variant="secondary" aria-label={t("刷新")} onClick={() => void loadCore()}>
              <RefreshCw className="h-4 w-4" />
              <span className="hidden sm:inline">{t("刷新")}</span>
            </Button>
            {tab === "rules" && missingBuiltinRules.length > 0 && (
              <Button
                variant="secondary"
                disabled={savingRule}
                onClick={() => void handleSyncMissingBuiltinRules()}
              >
                {t("同步内置规则")}
              </Button>
            )}
            {tab === "channels" || tab === "deliveries" ? (
              <Button variant="primary" onClick={() => openAddModal()}>
                <Plus className="h-4 w-4" />
                {t("添加渠道")}
              </Button>
            ) : (
              <Button variant="primary" onClick={() => openAddRuleModal()}>
                <Plus className="h-4 w-4" />
                {t("添加规则")}
              </Button>
            )}
          </div>
        }
      />

      <PageTabs<ObservabilityTab>
        className="mb-5"
        label={t("观测中心视图")}
        value={tab}
        onChange={switchTab}
        items={[
          { value: "alerts", label: t("实时告警") },
          { value: "rules", label: t("告警规则") },
          { value: "channels", label: t("通知渠道") },
          { value: "deliveries", label: t("通知记录") },
        ]}
      />

      <search aria-label={t("观测中心筛选")} className="mb-5 flex min-h-10 flex-wrap items-center justify-between gap-2.5 sm:gap-3">
        <div className="order-2 flex max-w-full flex-wrap items-center gap-2.5 sm:order-1">
          {tab === "alerts" && (
            <>
              <div className="max-w-full overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
                <Segmented
                  label={t("告警状态筛选")}
                  value={alertStateFilter}
                  onChange={(v) => setAlertStateFilter(v as "all" | "firing" | "resolved")}
                  items={[
                    { value: "all", label: t("全部") },
                    { value: "firing", label: t("触发中") },
                    { value: "resolved", label: t("已恢复") },
                  ]}
                />
              </div>
              {activeRuleEntry && (
                <button
                  type="button"
                  onClick={() => {
                    setRuleFilter("all");
                    replaceObservabilityUrl({ rule: null });
                  }}
                  className="inline-flex h-9 items-center gap-1 rounded-lg bg-[var(--gp-accent-soft)] px-2.5 text-xs font-medium text-[var(--gp-accent)] transition-opacity hover:opacity-85"
                >
                  <span>{tf("规则：{title}", { title: t(activeRuleEntry.rule.title) })}</span>
                  <span>×</span>
                </button>
              )}
            </>
          )}

          {tab === "rules" && (
            <div className="max-w-full overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
              <Segmented
                label={t("规则状态筛选")}
                value={ruleStatusFilter}
                onChange={(v) => setRuleStatusFilter(v as "all" | "firing" | "critical")}
                items={[
                  { value: "all", label: t("全部规则") },
                  { value: "firing", label: t("触发中") },
                  { value: "critical", label: t("严重级别") },
                ]}
              />
            </div>
          )}

          {tab === "deliveries" && (
            <>
              <div className="max-w-full overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
                <Segmented
                  label={t("通知送达状态筛选")}
                  value={deliveryStatusFilter}
                  onChange={(v) => {
                    const next = v as "all" | "delivered" | "retrying" | "failed";
                    setDeliveryStatusFilter(next);
                    replaceObservabilityUrl({ status: next === "all" ? null : next });
                  }}
                  items={[
                    { value: "all", label: t("全部") },
                    { value: "delivered", label: t("已送达") },
                    { value: "retrying", label: t("重试中") },
                    { value: "failed", label: t("发送失败") },
                  ]}
                />
              </div>
              {activeChannelObj && (
                <button
                  type="button"
                  onClick={() => {
                    setChannelFilter("all");
                    replaceObservabilityUrl({ channel: null });
                  }}
                  className="inline-flex h-9 items-center gap-1 rounded-lg bg-[var(--gp-accent-soft)] px-2.5 text-xs font-medium text-[var(--gp-accent)] transition-opacity hover:opacity-85"
                >
                  <span>{tf("渠道：{name}", { name: activeChannelObj.name })}</span>
                  <span>×</span>
                </button>
              )}
            </>
          )}
        </div>

        <div className="order-1 relative w-full sm:order-2 sm:w-72">
          <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[#8A90A6]" aria-hidden="true" />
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
            allAlerts={activeRuleEntry ? activeRuleEntry.matched : alerts}
            filteredAlerts={filteredAlerts}
            loading={coreLoading}
            showScopeTag
            sanitize
            emptyTitle={
              activeRuleEntry
                ? tf("规则「{title}」暂无告警记录", { title: t(activeRuleEntry.rule.title) })
                : alerts.length === 0
                  ? t("集群当前运行健康")
                  : t("未检索到匹配的告警")
            }
            emptyBody={
              activeRuleEntry
                ? t("当前受检节点与运行实例均符合该规则阈值。")
                : t("请尝试切换状态筛选、清除规则标签或更换关键词。")
            }
            onSelectAlert={setSelectedAlert}
            onResetFilters={() => {
              setAlertStateFilter("all");
              setRuleFilter("all");
              setQ("");
              replaceObservabilityUrl({ rule: null });
            }}
          />
        ) : tab === "rules" ? (
          coreLoading ? (
            <div className="space-y-3 p-6">
              <Skeleton className="h-14 rounded-xl" />
              <Skeleton className="h-14 rounded-xl" />
              <Skeleton className="h-14 rounded-xl" />
            </div>
          ) : filteredRulesWithAlerts.length === 0 ? (
            <div className="flex flex-1 items-center justify-center sm:min-h-[380px]">
              <EmptyState
                title={
                  ruleStatusFilter === "firing"
                    ? t("当前无触发中的告警规则")
                    : t("暂无匹配的告警规则")
                }
                body={t("您可以添加自定义监控规则，或恢复系统内置默认监控规则。")}
                action={
                  ruleStatusFilter !== "all" ? (
                    <Button
                      variant="secondary"
                      size="sm"
                      onClick={() => setRuleStatusFilter("all")}
                    >
                      {t("查看全部规则")}
                    </Button>
                  ) : (
                    <div className="flex items-center gap-2">
                      <Button
                        variant="secondary"
                        size="sm"
                        onClick={() => void handleResetDefaultRules()}
                      >
                        {t("恢复默认规则")}
                      </Button>
                      <Button variant="primary" size="sm" onClick={() => openAddRuleModal()}>
                        {t("添加规则")}
                      </Button>
                    </div>
                  )
                }
              />
            </div>
          ) : (
            <div className="gp-content-in flex-1">
              <div className="hidden grid-cols-[minmax(0,1.7fr)_168px_84px_132px_124px] items-center gap-4 border-b border-[#EEF0F7] bg-[#FAFBFD]/70 px-5 py-2.5 text-xs font-medium text-[#697089] lg:grid">
                <span>{t("告警规则")}</span>
                <span>{t("触发条件")}</span>
                <span>{t("级别")}</span>
                <span>{t("告警记录")}</span>
                <span className="text-right">{t("操作")}</span>
              </div>
              <div className="divide-y divide-[#EEF0F7]">
                {filteredRulesWithAlerts.map(({ rule: r, matched, firingCount, silencedCount }) => {
                  const enabled = r.enabled;
                  const isCritical = r.severity === "critical";
                  const isFiring = firingCount > 0;
                  const hasMutedOnly = !isFiring && (silencedCount || 0) > 0;
                  const dotColor = isFiring
                    ? isCritical
                      ? "bg-[#D92D20]"
                      : "bg-[#F59E0B]"
                    : hasMutedOnly
                      ? "bg-[#8A90A6]"
                      : enabled
                        ? "bg-[#1F9D55]"
                        : "bg-[#8A90A6]";
                  const badgeTone = isFiring
                    ? isCritical
                      ? "danger"
                      : "warning"
                    : hasMutedOnly
                      ? "neutral"
                      : enabled
                        ? "success"
                        : "neutral";
                  const badgeLabel = isFiring
                    ? t("触发中")
                    : hasMutedOnly
                      ? t("免打扰中")
                      : enabled
                        ? t("正常")
                        : t("已停用");
                  const recordSummary = isFiring
                    ? tf("{count} 条触发中", { count: firingCount })
                    : hasMutedOnly
                      ? tf("{count} 条免打扰中", { count: silencedCount })
                      : matched.length > 0
                        ? tf("已恢复 · {count} 条", { count: matched.length })
                        : t("无告警记录");
                  const condExpr = formatRuleConditionExpr(r);

                  return (
                    <div
                      key={r.id}
                      onClick={() => drillToRuleAlerts(r.id)}
                      className="grid cursor-pointer grid-cols-1 items-center gap-3 px-5 py-4 transition-colors hover:bg-[#FAFBFD] lg:grid-cols-[minmax(0,1.7fr)_168px_84px_132px_124px] lg:gap-4"
                    >
                      <div className="flex min-w-0 items-center gap-3">
                        <span className={`h-2 w-2 shrink-0 rounded-full ${dotColor}`} />
                        <div className="min-w-0">
                          <div className="flex items-center gap-2">
                            <span
                              className={`truncate text-[13.5px] font-semibold ${
                                enabled || isFiring ? "text-[#14161F]" : "text-[#5B6075]"
                              }`}
                            >
                              {t(r.title)}
                            </span>
                            <Badge tone={badgeTone} className="shrink-0">
                              {badgeLabel}
                            </Badge>
                          </div>
                          <div className="mt-0.5 truncate text-xs text-[#697089]">
                            {t(r.description)}
                          </div>
                          <div className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] lg:hidden">
                            <span
                              className={`rounded px-1.5 py-0.5 font-medium ${
                                isCritical ? "bg-[#FEF3F2] text-[#B42318]" : "bg-[#FFFAEB] text-[#B54708]"
                              }`}
                            >
                              {isCritical ? t("严重") : t("预警")}
                            </span>
                            <span className="truncate rounded bg-[#F2F4FA] px-1.5 py-0.5 font-mono text-[#3D4258]">
                              {condExpr}
                            </span>
                            <span className={isFiring ? "font-semibold text-[#B42318]" : "text-[#8A90A6]"}>
                              {recordSummary}
                            </span>
                          </div>
                        </div>
                      </div>

                      <div
                        title={condExpr}
                        className="hidden truncate font-mono text-xs text-[#3D4258] lg:block"
                      >
                        {condExpr}
                      </div>

                      <div
                        className={`hidden whitespace-nowrap text-xs font-medium lg:block ${
                          isCritical ? "text-[#B42318]" : "text-[#B54708]"
                        }`}
                      >
                        {isCritical ? t("严重") : t("预警")}
                      </div>

                      <div
                        className={`hidden whitespace-nowrap text-xs tabular-nums lg:block ${
                          isFiring
                            ? "font-semibold text-[#B42318]"
                            : matched.length > 0
                              ? "text-[#3D4258]"
                              : "text-[#8A90A6]"
                        }`}
                      >
                        {recordSummary}
                      </div>

                      <div
                        className="flex shrink-0 items-center justify-end gap-1.5"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <Button
                          variant="secondary"
                          size="sm"
                          onClick={() => drillToRuleAlerts(r.id)}
                        >
                          {t("告警记录")}
                        </Button>
                        <MoreMenu
                          label={tf("更多操作 ({title})", { title: t(r.title) })}
                          className="h-8 w-8 bg-transparent"
                          items={[
                            {
                              label: t("编辑规则"),
                              icon: <Pencil className="h-4 w-4" />,
                              onSelect: () => openEditRuleModal(r),
                            },
                            {
                              label: enabled ? t("停用规则") : t("启用规则"),
                              icon: <Power className="h-4 w-4" />,
                              disabled: savingRule,
                              onSelect: () => void handleToggleRule(r),
                            },
                            {
                              label: t("删除规则"),
                              icon: <Trash2 className="h-4 w-4" />,
                              danger: true,
                              disabled: savingRule,
                              onSelect: () => void handleDeleteRule(r),
                            },
                          ]}
                        />
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )
        ) : tab === "channels" ? (
          <ChannelsGridPanel
            channels={filteredChannels}
            loading={coreLoading}
            canManage
            testingId={testingId}
            emptyTitle={t("暂未配置平台级告警通知渠道")}
            emptyBody={t("平台级通知渠道独立于各租户工作区，用于接收计算节点失联及集群全局基础设施告警。")}
            onAdd={openAddModal}
            onOpenDeliveries={drillToChannelDeliveries}
            onTest={(ch) => void handleTestChannel(ch)}
            onEdit={openEditModal}
            onDelete={(ch) => void handleDeleteChannel(ch)}
          />
        ) : (
          <DeliveriesGridPanel
            deliveries={filteredDeliveries}
            loading={coreLoading}
            showScope
            sanitize
            onSelectDelivery={setSelectedDelivery}
            emptyAction={
              activeChannelObj ? (
                <Button
                  variant="primary"
                  size="sm"
                  disabled={testingId === activeChannelObj.id}
                  onClick={() => void handleTestChannel(activeChannelObj)}
                >
                  {testingId === activeChannelObj.id ? t("发送中...") : t("发送测试")}
                </Button>
              ) : undefined
            }
          />
        )}
      </Card>

      <AlertDetailDrawer
        alert={selectedAlert}
        deliveries={selectedAlertDeliveries}
        sanitize
        onClose={() => setSelectedAlert(null)}
        onInspectDelivery={(rec) => setSelectedDelivery(rec)}
        onNavigateServer={(alertTenant, serverName) => {
          if (alertTenant) setTenant(alertTenant);
          router.push(alertTenant ? tenantServerRoute(alertTenant, serverName) : "/console");
        }}
      />

      <NotificationDetailModal
        delivery={selectedDelivery}
        onClose={() => setSelectedDelivery(null)}
      />

      <Modal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        title={editingId ? t("编辑平台通知渠道") : t("添加平台通知渠道")}
        width="max-w-lg"
        footer={
          <div className="flex w-full flex-wrap items-center justify-between gap-2">
            <Button
              variant="secondary"
              onClick={() => void handleSaveChannel(true)}
              disabled={saving}
            >
              {t("发送测试")}
            </Button>
            <div className="flex items-center gap-2">
              <Button variant="ghost" onClick={() => setModalOpen(false)}>
                {t("取消")}
              </Button>
              <Button
                variant="primary"
                onClick={() => void handleSaveChannel(false)}
                disabled={saving || !channelDirty || !channelUrl.trim()}
              >
                {saving ? t("保存中...") : t("保存渠道")}
              </Button>
            </div>
          </div>
        }
      >
        <div className="space-y-4">
          <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2">
            <Field label={t("渠道名称")}>
              <Input
                value={channelName}
                onChange={(e) => setChannelName(e.target.value)}
                placeholder={t("例如：集群基础设施运维群")}
              />
            </Field>
            <Field label={t("渠道类型")}>
              <Select
                value={channelType}
                onChange={(e) => setChannelType(e.target.value as AlertChannelItem["type"])}
              >
                {CHANNEL_TYPE_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {t(opt.label)}
                  </option>
                ))}
              </Select>
            </Field>
          </div>

          <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2">
            <Field label={t("订阅告警级别")}>
              <Select
                value={channelSeverity}
                onChange={(e) => setChannelSeverity(e.target.value as "all" | "critical")}
              >
                <option value="all">{t("全部告警（警告 + 严重）")}</option>
                <option value="critical">{t("仅严重告警")}</option>
              </Select>
            </Field>
            <Field label={t("签名密钥（选填）")}>
              <Input
                value={channelSecret}
                onChange={(e) => setChannelSecret(e.target.value)}
                placeholder={t("选填，自动附加 HMAC-SHA256 签名")}
              />
            </Field>
          </div>

          <Field label={t("接收地址")}>
            <Input
              value={channelUrl}
              onChange={(e) => setChannelUrl(e.target.value)}
              className="font-mono text-xs"
              placeholder={activePlaceholder}
            />
          </Field>
        </div>
      </Modal>

      <Modal
        open={ruleModalOpen}
        onClose={() => setRuleModalOpen(false)}
        title={editingRuleId ? t("编辑监控规则") : t("添加监控规则")}
        width="max-w-lg"
        footer={
          <div className="flex w-full flex-wrap items-center justify-between gap-2">
            <Button
              variant="secondary"
              onClick={() => void handleResetDefaultRules()}
              disabled={savingRule}
            >
              {t("恢复默认规则")}
            </Button>
            <div className="flex items-center gap-2">
              <Button variant="ghost" onClick={() => setRuleModalOpen(false)}>
                {t("取消")}
              </Button>
              <Button
                variant="primary"
                onClick={() => void handleSaveRule()}
                disabled={savingRule || !ruleDirty}
              >
                {savingRule ? t("保存中...") : t("保存规则")}
              </Button>
            </div>
          </div>
        }
      >
        <div className="space-y-4">
          <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2">
            <Field label={t("规则名称")}>
              <Input
                value={ruleTitle}
                onChange={(e) => setRuleTitle(e.target.value)}
                placeholder={t("例如：服务器内存占用告警")}
              />
            </Field>
            <Field label={t("评估指标类型")}>
              <Select
                value={ruleMetric}
                onChange={(e) => handleMetricChange(e.target.value as AlertRuleItem["metric"])}
              >
                {ALERT_METRIC_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {t(opt.label)}
                  </option>
                ))}
              </Select>
            </Field>
          </div>

          <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-3">
            <Field
              label={
                selectedMetricOption.unit !== "event"
                  ? tf("触发阈值 ({unit})", { unit: selectedMetricOption.unit })
                  : t("触发条件（状态事件）")
              }
            >
              {selectedMetricOption.unit !== "event" ? (
                <Input
                  type="number"
                  min={1}
                  max={
                    selectedMetricOption.unit === "%"
                      ? 100
                      : selectedMetricOption.unit === "TPS"
                        ? 20
                        : 3600
                  }
                  value={String(ruleThreshold)}
                  onChange={(e) => setRuleThreshold(Number(e.target.value))}
                  className="font-mono"
                />
              ) : (
                <Input
                  value={formatRuleConditionExpr({
                    id: "",
                    title: "",
                    description: "",
                    metric: ruleMetric,
                    threshold: 1,
                    forSeconds: 0,
                    severity: ruleSeverity,
                    scope: ruleScope,
                    enabled: ruleEnabled,
                  })}
                  disabled
                  className="bg-[#F7F8FC] font-mono text-xs text-[#5B6075]"
                />
              )}
            </Field>
            <Field label={t("持续时间 (防抖)")}>
              {selectedMetricOption.unit !== "event" && ruleMetric !== "node_heartbeat_age" ? (
                <Select
                  value={String(ruleForSeconds || selectedMetricOption.defaultForSeconds)}
                  onChange={(e) => setRuleForSeconds(Number(e.target.value))}
                >
                  <option value="15">{t("15 秒（单次采样）")}</option>
                  <option value="60">{t("持续 1 分钟")}</option>
                  <option value="120">{t("持续 2 分钟")}</option>
                  <option value="180">{t("持续 3 分钟")}</option>
                  <option value="300">{t("持续 5 分钟")}</option>
                </Select>
              ) : (
                <Input
                  value={t("状态变更立即触发")}
                  disabled
                  className="bg-[#F7F8FC] text-xs text-[#5B6075]"
                />
              )}
            </Field>
            <Field label={t("告警级别")}>
              <Select
                value={ruleSeverity}
                onChange={(e) => setRuleSeverity(e.target.value as "warning" | "critical")}
              >
                <option value="warning">{t("警告")}</option>
                <option value="critical">{t("严重")}</option>
              </Select>
            </Field>
          </div>

          <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2">
            <Field label={t("作用范围")}>
              <Select value={ruleScope} onChange={(e) => setRuleScope(e.target.value)}>
                <option value="all">{t("全部工作区实例")}</option>
                <option value="platform">{t("平台计算节点")}</option>
                {tenants.map((tenant) => (
                  <option key={tenant.metadata.name} value={tenant.metadata.name}>
                    {tf("指定工作区：{displayName} ({name})", {
                      displayName: tenant.spec.displayName || tenant.metadata.name,
                      name: tenant.metadata.name,
                    })}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label={t("启用状态")}>
              <Select
                value={ruleEnabled ? "enabled" : "disabled"}
                onChange={(e) => setRuleEnabled(e.target.value === "enabled")}
              >
                <option value="enabled">{t("已启用（实时评估与通知）")}</option>
                <option value="disabled">{t("已停用（静默不触发）")}</option>
              </Select>
            </Field>
          </div>

          <Field label={t("规则说明")}>
            <Input
              value={ruleDesc}
              onChange={(e) => setRuleDesc(e.target.value)}
              placeholder={t("描述该规则触发时的运维处置建议...")}
            />
          </Field>
        </div>
      </Modal>
    </div>
  );
}

export default function AdminObservabilityPage() {
  return (
    <Suspense fallback={<Skeleton className="h-72 rounded-[20px]" />}>
      <AdminObservabilityInner />
    </Suspense>
  );
}
