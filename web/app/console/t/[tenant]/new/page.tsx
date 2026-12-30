"use client";

import { ReactNode, Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { AlertCircle, Check, ChevronDown, Info, Plus, Search, Trash2 } from "lucide-react";
import { useConsole } from "../../../ConsoleProvider";
import { formatCpu, formatGB } from "../../../lib/format";
import { tenantRoute, tenantServerRoute } from "../../../lib/routes";
import { localizeApiError } from "../../../lib/session";
import type { AppConfigField, SaveArchiveConfigItem, SaveArchiveItem } from "../../../lib/types";
import { patchUrlParams, readUrlParam } from "../../../lib/urlState";
import {
  DEFAULT_GAME_COVER,
  RESOURCE_PLANS,
  appToPreset,
  compileAppConfig,
  defaultAppConfigValues,
  formatAppCategory,
  gameCover,
  resolveRichApp,
  resolveServerArtifact,
  sortAppCategories,
  type GamePreset,
} from "../../../lib/presets";
import {
  Badge,
  Button,
  Card,
  EmptyState,
  Field,
  IconButton,
  Input,
  LinkButton,
  Mono,
  SearchInput,
  Segmented,
  Select,
  Skeleton,
  focusRing,
} from "../../../../components/console/ui";
import { GameConfigEditor } from "../../../../components/console/servers/GameConfigEditor";
import { Stepper } from "../../../../components/console/wizard/Stepper";
import {
  advancedFromPreset,
  belowRecommended,
  defaultPlanId,
  effectivePlanStorage,
  findPlan,
  formatRegionLabel,
  nextEnvId,
  planQuotaIssue,
  planStartWaitWarning,
  recommendedPlanId,
  suggestName,
  validateName,
  validatePort,
  type AdvancedSettings,
} from "../../../../components/console/wizard/helpers";
import { useWebI18n } from "@/app/lib/i18n";

const STEPS = ["选游戏", "选配置", "命名与设置", "确认"];

const cx = (...c: Array<string | false | null | undefined>) => c.filter(Boolean).join(" ");
const trimNum = (n: number) => (Number.isInteger(n) ? String(n) : n.toFixed(1));

function normalizeSaveFieldValue(field: AppConfigField, raw: string): string {
  const trimmed = raw.trim();
  if (field.type === "boolean") {
    const low = trimmed.toLowerCase();
    if (low === "true" || low === "1") return "true";
    if (low === "false" || low === "0") return "false";
    return trimmed;
  }
  if (field.type === "number") {
    const parsed = Number(trimmed);
    if (Number.isFinite(parsed)) return String(parsed);
    return trimmed;
  }
  if (field.type === "select" && field.options?.length) {
    const exact = field.options.find((o) => o.value === trimmed);
    if (exact) return exact.value;
    const ci = field.options.find((o) => o.value.toLowerCase() === trimmed.toLowerCase());
    if (ci) return ci.value;
  }
  return trimmed;
}

function extractConfigOverridesFromSave(
  schema: AppConfigField[] | undefined,
  items: SaveArchiveConfigItem[] | undefined,
): Record<string, string> {
  if (!schema?.length || !items?.length) return {};
  const byExact = new Map<string, AppConfigField>();
  const byLower = new Map<string, AppConfigField>();
  for (const f of schema) {
    byExact.set(f.name, f);
    byLower.set(f.name.toLowerCase(), f);
  }
  const out: Record<string, string> = {};
  for (const item of items) {
    if (item.secret || item.value === undefined || item.value === "") continue;
    const key = (item.key || "").trim();
    if (!key) continue;
    const field = byExact.get(key) || byLower.get(key.toLowerCase());
    if (!field) continue;
    out[field.name] = normalizeSaveFieldValue(field, item.value);
  }
  return out;
}

export default function NewServerPage() {
  return (
    <Suspense fallback={<WizardSkeleton />}>
      <NewServerWizard />
    </Suspense>
  );
}

function WizardSkeleton() {
  return (
    <div className="mx-auto max-w-[880px] space-y-6">
      <Skeleton className="h-9 w-full" />
      <Skeleton className="mx-auto h-8 w-48" />
      <div className="grid grid-cols-2 gap-4 sm:grid-cols-3">
        {Array.from({ length: 6 }).map((_, i) => (
          <Skeleton key={i} className="aspect-[4/5] rounded-[20px]" />
        ))}
      </div>
    </div>
  );
}

function NewServerWizard() {
  const { locale, t, tf } = useWebI18n();
  const router = useRouter();
  const params = useSearchParams();
  const {
    ready,
    tenant,
    tenantObj,
    instances,
    nodes,
    runtimeClasses,
    apps,
    quota,
    loading,
    canManageTenant,
    apiFetch,
    toast,
    reloadInstances,
  } = useConsole();

  const [presetId, setPresetId] = useState<string | null>(null);
  const schedulableNodes = useMemo(
    () =>
      (nodes || []).filter(
        (n) =>
          n.status?.phase === "Ready" &&
          !n.spec?.unschedulable &&
          (!n.spec?.allowedApps?.length || !presetId || n.spec.allowedApps.includes(presetId)),
      ),
    [nodes, presetId],
  );
  const availableRegions = useMemo(() => {
    const set = new Set<string>();
    for (const n of schedulableNodes) {
      const r = n.metadata.labels?.["topology.gamepanel.io/region"]?.trim();
      if (r) set.add(r);
    }
    return Array.from(set).sort();
  }, [schedulableNodes]);
  const showRegionSelect = availableRegions.length >= 2;

  const availablePresets = useMemo<GamePreset[]>(
    () => (apps || []).filter((a) => a.published !== false).map(appToPreset),
    [apps],
  );

  const resolvePreset = (id?: string | null) =>
    id ? availablePresets.find((p) => p.id === id) : undefined;

  const appsLoading = !ready || (loading && apps.length === 0);
  const [step, setStep] = useState(0);
  const [maxReached, setMaxReached] = useState(0);
  const [planChoice, setPlanChoice] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [adv, setAdv] = useState<AdvancedSettings | null>(null);
  const [categoryFilter, setCategoryFilter] = useState("all");

  useEffect(() => {
    const c = readUrlParam("category");
    if (c) setCategoryFilter(c);
  }, []);

  const changeCategoryFilter = (next: string) => {
    setCategoryFilter(next);
    patchUrlParams({ category: next === "all" ? null : next });
  };
  const [searchQuery, setSearchQuery] = useState("");
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [hydratedGameParam, setHydratedGameParam] = useState(false);

  const fromSave = (params.get("fromSave") || "").trim();
  const fromSaveName = (params.get("fromSaveName") || fromSave).trim();

  useEffect(() => {
    if (hydratedGameParam) return;
    const gameParam = params.get("game");
    if (!gameParam) {
      setHydratedGameParam(true);
      return;
    }
    if (appsLoading) return;
    setHydratedGameParam(true);
    const norm = (s: string) => s.trim().toLowerCase();
    const q = norm(gameParam);
    const matched =
      availablePresets.find((p) => p.id === gameParam) ||
      availablePresets.find((p) => norm(p.id).includes(q) || q.includes(norm(p.id)));
    if (!matched) return;
    const planParam = findPlan(params.get("plan"));
    const initStep = planParam ? 2 : 1;
    setPresetId(matched.id);
    setPlanChoice(planParam?.id ?? null);
    setName(suggestName(matched));
    setAdv(advancedFromPreset(matched));
    if (fromSave) setStartAfterCreate(false);
    setStep(initStep);
    setMaxReached(initStep);
  }, [appsLoading, availablePresets, fromSave, hydratedGameParam, params]);

  const categories = useMemo(
    () => sortAppCategories(availablePresets.map((p) => p.category || "survival")),
    [availablePresets],
  );

  useEffect(() => {
    if (categoryFilter !== "all" && categories.length > 0 && !categories.includes(categoryFilter)) {
      setCategoryFilter("all");
      patchUrlParams({ category: null });
    }
  }, [categories, categoryFilter]);
  const filteredPresets = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return availablePresets.filter((p) => {
      const cat = p.category || "survival";
      if (categoryFilter !== "all" && cat !== categoryFilter) return false;
      if (!q) return true;
      return (
        p.name.toLowerCase().includes(q) ||
        t(p.name).toLowerCase().includes(q) ||
        p.summary.toLowerCase().includes(q) ||
        t(p.summary).toLowerCase().includes(q) ||
        formatAppCategory(cat).toLowerCase().includes(q) ||
        (p.tagline?.toLowerCase().includes(q) ?? false) ||
        (p.tagline ? t(p.tagline).toLowerCase().includes(q) : false)
      );
    });
  }, [availablePresets, categoryFilter, searchQuery, t]);

  const selectedApp = useMemo(
    () => resolveRichApp(presetId, apps),
    [apps, presetId],
  );
  const [appVersion, setAppVersion] = useState<string>("");
  const [appConfigValues, setAppConfigValues] = useState<Record<string, string>>({});
  const [startAfterCreate, setStartAfterCreate] = useState<boolean>(true);
  const [saveConfigStatus, setSaveConfigStatus] = useState<"idle" | "loading" | "applied">("idle");
  const [saveConfigCount, setSaveConfigCount] = useState<number>(0);
  const userTouchedConfigKeysRef = useRef<Set<string>>(new Set());
  const prevAppConfigRef = useRef<Record<string, string>>({});

  useEffect(() => {
    userTouchedConfigKeysRef.current = new Set();
    if (!selectedApp) {
      setAppVersion("");
      setAppConfigValues({});
      prevAppConfigRef.current = {};
      return;
    }
    const ver = selectedApp.recommendedVersion || selectedApp.versions?.[0] || "";
    const defaults = defaultAppConfigValues(selectedApp);
    setAppVersion(ver);
    setAppConfigValues(defaults);
    prevAppConfigRef.current = defaults;
  }, [selectedApp]);

  const handleAppConfigChange = useCallback((next: Record<string, string>) => {
    const prev = prevAppConfigRef.current;
    for (const k of Object.keys(next)) {
      if (next[k] !== prev[k]) {
        userTouchedConfigKeysRef.current.add(k);
      }
    }
    prevAppConfigRef.current = next;
    setAppConfigValues(next);
  }, []);

  useEffect(() => {
    if (!fromSave || !tenant || !selectedApp) {
      setSaveConfigStatus("idle");
      setSaveConfigCount(0);
      return;
    }
    let alive = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    setSaveConfigStatus("loading");
    setSaveConfigCount(0);

    const inspectUrl = `/apis/core.gamepanel.io/v1/tenants/${encodeURIComponent(
      tenant,
    )}/saves/${encodeURIComponent(fromSave)}?inspect=true`;

    const runInspect = async () => {
      try {
        const res = await apiFetch(inspectUrl);
        if (!res.ok || !alive) {
          if (alive) setSaveConfigStatus("idle");
          return;
        }
        const data = (await res.json()) as SaveArchiveItem;
        if (!alive) return;
        if (data.inspection?.phase === "Pending") {
          timer = setTimeout(() => void runInspect(), 1200);
          return;
        }
        const overrides = extractConfigOverridesFromSave(
          selectedApp.configSchema,
          data.inspection?.configItems,
        );
        const overrideKeys = Object.keys(overrides);
        if (overrideKeys.length > 0) {
          setAppConfigValues((cur) => {
            const merged = { ...cur };
            for (const k of overrideKeys) {
              if (!userTouchedConfigKeysRef.current.has(k)) {
                merged[k] = overrides[k];
              }
            }
            prevAppConfigRef.current = merged;
            return merged;
          });
          setSaveConfigCount(overrideKeys.length);
          setSaveConfigStatus("applied");
        } else {
          setSaveConfigStatus("idle");
        }
      } catch {
        if (alive) setSaveConfigStatus("idle");
      }
    };

    void runInspect();
    return () => {
      alive = false;
      if (timer) clearTimeout(timer);
    };
  }, [apiFetch, fromSave, selectedApp, tenant]);

  const preset = resolvePreset(presetId);

  // ------------------------------------------------------------- quota
  const cpuUsed = Math.max(quota.cpu.used, quota.cpu.reserved ?? 0);
  const memUsed = Math.max(quota.memory.used, quota.memory.reserved ?? 0);
  const diskUsed = Math.max(quota.storage.used, quota.storage.reserved ?? 0);
  const instancesUsed = Math.max(quota.instances.used, quota.instances.reserved ?? 0);
  const instancesLeft = quota.instances.max - instancesUsed;
  const instanceQuotaExhausted = !loading && !quota.instances.unlimited && instancesLeft <= 0;
  const resourceQuotaExhausted =
    !loading && !instanceQuotaExhausted && RESOURCE_PLANS.every((p) => !!planQuotaIssue(p, quota));
  const noWorkspace = !loading && !tenant;
  const noCreatePerm = !loading && !canManageTenant;
  const isSubscriptionWorkspace = tenantObj?.spec?.billingMode === "Subscription";
  const subscriptionHref = tenantRoute(tenant, "/usage?tab=subscription");
  const blocked = instanceQuotaExhausted || resourceQuotaExhausted || noWorkspace || noCreatePerm;

  const chosenPlan = findPlan(planChoice);
  const effectivePlanId =
    chosenPlan && !planQuotaIssue(chosenPlan, quota, preset) ? chosenPlan.id : defaultPlanId(preset, quota);
  const plan = findPlan(effectivePlanId);
  const recommendedId = recommendedPlanId(preset);

  // ----------------------------------------------------------- runtime
  const defaultRuntime = runtimeClasses.find((r) => r.isDefault) ?? runtimeClasses[0];
  const runtimeName = selectedApp?.runtimeClassName || defaultRuntime?.metadata.name || "docker";

  const isCustomContainer = preset?.category === "custom" || preset?.id === "custom-container";

  useEffect(() => {
    if (adv?.region && !availableRegions.includes(adv.region)) {
      setAdv((cur) => (cur ? { ...cur, region: "" } : cur));
    }
  }, [adv?.region, availableRegions]);

  // -------------------------------------------------------- validation
  const takenNames = useMemo(() => instances.map((i) => i.metadata.name), [instances]);
  const nameError = validateName(name, takenNames);
  const targetPortError = adv && isCustomContainer ? validatePort(adv.targetPort, false) : null;
  const publishedPortError =
    adv && adv.publishedPortMode === "fixed" ? validatePort(adv.publishedPort, false) : null;
  const imageError = adv && isCustomContainer && !adv.image.trim() ? t("请填写镜像地址") : null;
  const customContainerInvalid = !!(targetPortError || imageError);
  const advancedInvalid = !!publishedPortError;
  const missingRequiredFields = useMemo(
    () =>
      (selectedApp?.configSchema || []).filter(
        (f) => f.required && !(appConfigValues[f.name] || "").trim(),
      ),
    [selectedApp, appConfigValues],
  );

  const stepValid = [
    !!preset,
    !!preset && !!plan,
    !!preset && !!plan && !!adv && !nameError && !customContainerInvalid && !advancedInvalid && missingRequiredFields.length === 0,
    !!preset && !!plan && !!adv && !nameError && !customContainerInvalid && !advancedInvalid && missingRequiredFields.length === 0 && !!tenant,
  ];
  const canProceed = stepValid[step] && !blocked && !loading;

  // ----------------------------------------------------------- actions
  function goTo(i: number) {
    setSubmitError(null);
    setStep(i);
    setMaxReached((m) => Math.max(m, i));
    if (typeof window !== "undefined") window.scrollTo({ top: 0, behavior: "smooth" });
  }

  function selectPreset(id: string) {
    if (id === presetId) return;
    const p = resolvePreset(id);
    if (!p) return;
    setPresetId(id);
    setPlanChoice(null);
    setName(suggestName(p));
    setAdv(advancedFromPreset(p));
    setMaxReached(0);
  }

  function patchAdv(patch: Partial<AdvancedSettings>) {
    setAdv((cur) => (cur ? { ...cur, ...patch } : cur));
  }

  async function handleCreate() {
    if (!preset || !plan || !adv || !tenant || !stepValid[3] || blocked) return;
    const serverName = name.trim();
    setSubmitting(true);
    setSubmitError(null);
    try {
      const baseEnv = Object.fromEntries(
        adv.env.filter((e) => e.name.trim()).map((e) => [e.name.trim(), e.value]),
      );
      const compiled = selectedApp
        ? compileAppConfig(selectedApp, appVersion, appConfigValues, baseEnv)
        : null;
      const finalImage = isCustomContainer
        ? adv.image.trim()
        : (compiled?.image || selectedApp?.image || preset.image).trim();
      const finalCommand = isCustomContainer
        ? adv.command.trim()
          ? ["sh", "-c", adv.command.trim()]
          : undefined
        : selectedApp?.command?.length
          ? selectedApp.command
          : preset.command.trim()
            ? ["sh", "-c", preset.command.trim()]
            : undefined;
      const primaryPortName = isCustomContainer ? adv.portName || "game" : preset.portName || "game";
      const primaryProtocol = isCustomContainer ? adv.protocol : preset.protocol;
      const primaryTargetPort = isCustomContainer ? Number(adv.targetPort) : preset.targetPort;
      const publishedPort = adv.publishedPortMode === "fixed" ? Number(adv.publishedPort) : 0;
      const effectiveRegion = showRegionSelect ? adv.region.trim() : "";
      const effectiveStorage = effectivePlanStorage(plan, preset);
      const finalEnv = compiled ? compiled.env : baseEnv;
      const finalFiles = compiled && compiled.files.length > 0 ? compiled.files : undefined;
      const serverArtifact = selectedApp ? resolveServerArtifact(selectedApp, appVersion) : undefined;
      const extraPorts =
        selectedApp?.ports && selectedApp.ports.length > 1
          ? selectedApp.ports.slice(1).map((p) => ({
              name: p.name,
              protocol: p.protocol,
              targetPort: p.targetPort,
              publishedPort: p.publishedPort ?? 0,
            }))
          : [];

      const annotations: Record<string, string> = {};
      if (selectedApp) {
        annotations["core.gamepanel.io/app-config"] = JSON.stringify(appConfigValues);
        if (appVersion) annotations["core.gamepanel.io/app-version"] = appVersion;
      }
      if (fromSave) {
        annotations["core.gamepanel.io/init-save-archive"] = fromSave;
      }

      const res = await apiFetch(`/apis/core.gamepanel.io/v1/tenants/${encodeURIComponent(tenant)}/instances`, {
        method: "POST",
        body: JSON.stringify({
          apiVersion: "core.gamepanel.io/v1",
          kind: "Instance",
          metadata: {
            name: serverName,
            tenant,
            labels: {
              "gamepanel.io/preset": preset.id,
              "gamepanel.io/app": preset.id,
            },
            ...(Object.keys(annotations).length > 0 ? { annotations } : {}),
          },
          spec: {
            runtimeClassName: runtimeName,
            ...(effectiveRegion
              ? { nodeSelector: { "topology.gamepanel.io/region": effectiveRegion } }
              : {}),
            state: startAfterCreate ? "Running" : "Stopped",
            image: finalImage,
            ...(finalCommand ? { command: finalCommand } : {}),
            ...(selectedApp?.workingDir ? { workingDir: selectedApp.workingDir } : {}),
            ...(serverArtifact ? { serverArtifact } : {}),
            env: finalEnv,
            ...(finalFiles ? { files: finalFiles } : {}),
            ports: [
              {
                name: primaryPortName,
                protocol: primaryProtocol,
                targetPort: primaryTargetPort,
                publishedPort,
              },
              ...extraPorts,
            ],
            resources: {
              requests: { cpu: plan.cpu, memory: plan.memory, storage: effectiveStorage },
              limits: { cpu: plan.cpu, memory: plan.memory, storage: effectiveStorage },
            },
            ...(selectedApp?.storagePolicy
              ? {
                  backupPolicy: {
                    enabled: false,
                    subtree: selectedApp.storagePolicy.backupSubtree,
                    replaceOnRestore: selectedApp.storagePolicy.replaceOnRestore,
                    backupRequiresStop: selectedApp.storagePolicy.backupRequiresStop,
                    preBackupCommand: selectedApp.storagePolicy.preBackupCommand,
                    postBackupCommand: selectedApp.storagePolicy.postBackupCommand,
                    ...(selectedApp.consoleDelivery
                      ? { consoleDelivery: selectedApp.consoleDelivery }
                      : {}),
                  },
                }
              : {}),
          },
        }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(localizeApiError(body?.message || "", res.status, t("创建服务器失败")));
      }
      toast(
        "success",
        fromSave
          ? tf("服务器 {serverName} 已创建，节点就绪后将自动灌入云存档「{fromSaveName}」", { serverName, fromSaveName })
          : startAfterCreate
            ? tf("服务器 {serverName} 已创建，正在启动", { serverName })
            : tf("服务器 {serverName} 已创建（暂未启动），可先安装模组或导入存档后再启动", { serverName }),
      );
      void reloadInstances().catch(() => undefined);
      router.push(tenantServerRoute(tenant, serverName));
    } catch (err) {
      setSubmitError(err instanceof Error ? err.message : t("创建服务器失败，请稍后重试"));
      setSubmitting(false);
    }
  }

  const workspaceLabel = tenantObj?.spec.displayName || tenant || "—";

  if (appsLoading && params.get("game")) {
    return <WizardSkeleton />;
  }

  return (
    <div className="mx-auto max-w-[880px]">
      <div className="overflow-x-auto pb-1">
        <Stepper steps={STEPS} current={step} maxReached={maxReached} onSelect={goTo} />
      </div>

      {fromSave && (
        <Notice tone="info" className="mt-6">
          {t("将基于云存档「")}{fromSaveName}{t("」创建服务器")}
          {saveConfigStatus === "loading"
            ? t("，正在读取存档中的配置参数…")
            : saveConfigStatus === "applied" && saveConfigCount > 0
              ? tf("，已自动载入存档中的 {saveConfigCount} 项配置参数（可按需调整）", { saveConfigCount })
              : ""}
          {t("；节点就绪后将自动灌入存档（默认创建后先保持停止，存档灌入完成即可启动）。")}
        </Notice>
      )}

      {noWorkspace && (
        <Notice tone="warning" className="mt-6">
          {t("你还没有可用的工作区，暂时无法创建服务器。请联系管理员为你开通工作区。")}
        </Notice>
      )}
      {!noWorkspace && noCreatePerm && (
        <Notice tone="warning" className="mt-6">
          {t("你在当前工作区「")}{workspaceLabel}{t("」没有创建服务器的权限。可切换到你自己的工作区，或联系工作区管理员将你设为管理员。")}
        </Notice>
      )}
      {!noWorkspace && !noCreatePerm && instanceQuotaExhausted && (
        <Notice tone="warning" className="mt-6">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span>
              {t("当前工作区已有")} {instancesUsed} {t("台服务器，达到上限")} {quota.instances.max} {t("台。")}
              {isSubscriptionWorkspace
                ? t("请前往兑换或升级工作区套餐，或先删除不再使用的服务器。")
                : t("请先删除不再使用的服务器，或联系管理员提高配额。")}
            </span>
            {isSubscriptionWorkspace && (
              <LinkButton size="sm" variant="secondary" href={subscriptionHref}>
                {t("前往兑换或升级套餐")}
              </LinkButton>
            )}
          </div>
        </Notice>
      )}
      {!noWorkspace && !noCreatePerm && resourceQuotaExhausted && (
        <Notice tone="warning" className="mt-6">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span>
              {t("当前工作区剩余存储不足或单服配额上限偏低（剩余存储")}{" "}
              {trimNum(Math.max(0, quota.storage.max - diskUsed))} {t("GB，工作区上限 CPU")} {trimNum(quota.cpu.max)} {t("核 / 内存")}{" "}
              {trimNum(quota.memory.max)} {t("GB），无法满足最低创建规格。")}
              {isSubscriptionWorkspace
                ? t("可前往兑换或升级工作区套餐扩容，或先删除不再使用的服务器释放存储。")
                : t("请先删除不再使用的服务器释放存储，或联系管理员扩容配额。")}
            </span>
            {isSubscriptionWorkspace && (
              <LinkButton size="sm" variant="secondary" href={subscriptionHref}>
                {t("前往兑换或升级套餐")}
              </LinkButton>
            )}
          </div>
        </Notice>
      )}

      <div className="mt-8">
        {step === 0 && (
          <section aria-labelledby="step-title">
            <StepTitle title={t("选择游戏")} subtitle={t("选择游戏服务端模板，系统将自动匹配推荐镜像、端口与默认参数")} />
            {appsLoading ? (
              <>
                <div className="mt-6 flex flex-wrap items-center justify-between gap-3">
                  <Skeleton className="h-10 w-72 rounded-full" />
                  <Skeleton className="h-10 w-full rounded-xl sm:w-64" />
                </div>
                <div className="mt-6 grid grid-cols-2 gap-4 sm:grid-cols-3">
                  {Array.from({ length: 6 }).map((_, i) => (
                    <Skeleton key={i} className="aspect-[4/5] rounded-[20px]" />
                  ))}
                </div>
              </>
            ) : availablePresets.length === 0 ? (
              <div className="mt-6">
                <EmptyState
                  title={t("暂无可用游戏模板")}
                  body={t("当前平台尚未上架游戏服务端模板，请联系管理员在应用市场开启上架。")}
                />
              </div>
            ) : (
              <>
                <div className="mt-6 flex flex-wrap items-center justify-between gap-3">
                  <Segmented
                    label={t("游戏分类")}
                    value={categoryFilter}
                    onChange={changeCategoryFilter}
                    items={[
                      { value: "all", label: t("全部游戏") },
                      ...categories.map((c) => ({ value: c, label: formatAppCategory(c) })),
                    ]}
                  />
                  <div className="relative w-full sm:w-64">
                    <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#8A90A6]" aria-hidden />
                    <SearchInput
                      value={searchQuery}
                      onValueChange={setSearchQuery}
                      placeholder={t("搜索游戏名称或简介...")}
                      className="pl-9"
                      aria-label={t("搜索游戏")}
                    />
                  </div>
                </div>
                <div className="mt-6 min-h-[460px]">
                  {filteredPresets.length === 0 ? (
                    <div className="flex min-h-[460px] items-center justify-center">
                      <EmptyState
                        title={t("没有找到匹配的游戏")}
                        body={t("换个关键词试试，或切回「全部游戏」查看所有模板。")}
                        action={
                          <Button
                            size="sm"
                            variant="secondary"
                            onClick={() => {
                              setCategoryFilter("all");
                              setSearchQuery("");
                            }}
                          >
                            {t("重置筛选")}
                          </Button>
                        }
                      />
                    </div>
                  ) : (
                    <div className="grid grid-cols-2 gap-4 sm:grid-cols-3">
                      {filteredPresets.map((p) => {
                        const selected = p.id === presetId;
                        return (
                          <button
                            key={p.id}
                            type="button"
                            aria-pressed={selected}
                            onClick={() => selectPreset(p.id)}
                            className={cx(
                              "group relative overflow-hidden rounded-[20px] border bg-white text-left transition-[border-color,box-shadow]",
                              selected
                                ? "border-[#2B3AE8] ring-2 ring-[#2B3AE8] shadow-[0_16px_32px_-20px_rgba(43,58,232,0.7)]"
                                : "border-[#E3E6F2] hover:border-[#B8C0E6]",
                              focusRing,
                            )}
                          >
                            {/* eslint-disable-next-line @next/next/no-img-element */}
                            <img
                              src={gameCover(p.id, p.coverImage)}
                              onError={(e) => {
                                if (!e.currentTarget.src.endsWith(DEFAULT_GAME_COVER)) {
                                  e.currentTarget.src = DEFAULT_GAME_COVER;
                                }
                              }}
                              alt=""
                              className="aspect-[4/5] w-full rounded-t-[19px] object-cover transition-transform duration-300 group-hover:scale-[1.02]"
                            />
                            <div className="px-4 py-3">
                              <div className="truncate text-[15px] font-semibold text-[#14161F]">{t(p.name)}</div>
                              <div className="mt-0.5 truncate text-[13px] text-[#5B6075]">{t(p.tagline || p.summary)}</div>
                            </div>
                            {selected && (
                              <span className="absolute right-3 top-3 flex h-7 w-7 items-center justify-center rounded-full bg-[#2B3AE8] text-white shadow">
                                <Check className="h-4 w-4" strokeWidth={2.5} />
                              </span>
                            )}
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>
              </>
            )}
          </section>
        )}

        {step === 1 && preset && (
          <section>
            <div className="flex justify-center">
              <GameChip preset={preset} onChange={() => goTo(0)} />
            </div>
            <StepTitle title={t("选择配置")} subtitle={t("已按该游戏的推荐配置预选，创建后可随时调整")} className="mt-4" />
            <div className="mt-8 grid gap-4 sm:grid-cols-2">
              {RESOURCE_PLANS.map((p) => {
                const issue = planQuotaIssue(p, quota, preset);
                const waitWarn = !issue ? planStartWaitWarning(p, quota) : null;
                const below = belowRecommended(p, preset);
                const disabled = !!issue;
                const selected = p.id === effectivePlanId;
                return (
                  <button
                    key={p.id}
                    type="button"
                    disabled={disabled}
                    aria-pressed={selected}
                    onClick={() => setPlanChoice(p.id)}
                    title={
                      issue === "存储"
                        ? t("存储超出剩余配额")
                        : issue
                          ? tf("{issue}超出工作区上限", { issue: t(issue) })
                          : waitWarn
                            ? tf("当前运行中服务器已占满{waitWarn}，创建后需等待或暂不启动", { waitWarn: t(waitWarn) })
                            : undefined
                    }
                    className={cx(
                      "relative rounded-[20px] border bg-white p-5 text-left transition-[border-color,box-shadow]",
                      selected
                        ? "border-[#2B3AE8] ring-2 ring-[#2B3AE8] shadow-[0_16px_32px_-20px_rgba(43,58,232,0.7)]"
                        : "border-[#E3E6F2] hover:border-[#B8C0E6]",
                      disabled && "cursor-not-allowed border-[#E3E6F2] bg-[#F7F8FC] hover:border-[#E3E6F2]",
                      focusRing,
                    )}
                  >
                    <div className="flex items-start justify-between gap-3">
                      <span className={cx("text-[16px] font-semibold", disabled ? "text-[#8A90A6]" : "text-[#14161F]")}>
                        {t(p.label)}
                      </span>
                      {p.id === recommendedId && !disabled && <Badge tone="accent">{t("推荐")}</Badge>}
                    </div>
                    <div className={cx("mt-1.5 text-[17px] font-medium tabular-nums", disabled ? "text-[#8A90A6]" : "text-[#14161F]")}>
                      {formatCpu(p.cpu)} {formatGB(p.memory)}
                    </div>
                    <div className={cx("mt-1 text-[13px]", disabled ? "text-[#A3A8BA]" : "text-[#5B6075]")}>
                      {formatGB(effectivePlanStorage(p, preset))} {t("存储")}
                    </div>
                    <div className="mt-3 flex min-h-6 flex-wrap items-center gap-2">
                      {disabled ? (
                        <Badge tone="warning">{issue === "存储" ? t("存储余量不足") : t("超出工作区上限")}</Badge>
                      ) : (
                        <>
                          {selected && (
                            <span className="flex h-6 w-6 items-center justify-center rounded-full bg-[#2B3AE8] text-white">
                              <Check className="h-3.5 w-3.5" strokeWidth={2.5} />
                            </span>
                          )}
                          {waitWarn ? (
                            <span className="text-[13px] text-[#B54708]">{t("当前运行")}{t(waitWarn)}{t("已满，启动将等待")}</span>
                          ) : below ? (
                            <span className="text-[13px] text-[#B54708]">{t("低于推荐配置，可能卡顿")}</span>
                          ) : null}
                        </>
                      )}
                    </div>
                  </button>
                );
              })}
            </div>
            <Notice tone="info" className="mt-5">
              {quota.cpu.unlimited && quota.memory.unlimited && quota.storage.unlimited && quota.instances.unlimited ? (
                <>
                  {t("当前工作区不限配额（已用 CPU")} {trimNum(cpuUsed)} {t("核 · 内存")} {trimNum(memUsed)} {t("GB · 存储")}{" "}
                  {trimNum(diskUsed)} {t("GB · 已有")} {instancesUsed} {t("台服务器，已停止服务器不占用 CPU/内存）")}
                </>
              ) : (
                <>
                  {t("可用运行算力：CPU")}{" "}
                  {quota.cpu.unlimited ? t("不限") : tf("{v0} / {v1} 核", { v0: trimNum(Math.max(0, quota.cpu.max - cpuUsed)), v1: trimNum(quota.cpu.max) })}
                  {t("，内存")}{" "}
                  {quota.memory.unlimited ? t("不限") : `${trimNum(Math.max(0, quota.memory.max - memUsed))} / ${trimNum(quota.memory.max)} GB`}
                  {" "}{t("· 剩余存储")}{" "}
                  {quota.storage.unlimited ? t("不限") : `${trimNum(Math.max(0, quota.storage.max - diskUsed))} GB`}
                  {" "}{t("· 还可创建")}{" "}
                  {quota.instances.unlimited ? t("不限") : tf("{max} 台", { max: Math.max(0, instancesLeft) })}
                  {t("服务器（已停止的服务器仅保留存储与端口，不占用 CPU/内存）")}
                </>
              )}
            </Notice>
            {!plan && !loading && (
              <Notice tone="warning" className="mt-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span>
                    {t("剩余配额不足以创建任何配置。")}
                    {isSubscriptionWorkspace
                      ? t("请前往兑换或升级工作区套餐，或先停用/删除部分服务器。")
                      : t("请先停用或删除部分服务器，或联系管理员提高配额。")}
                  </span>
                  {isSubscriptionWorkspace && (
                    <LinkButton size="sm" variant="secondary" href={subscriptionHref}>
                      {t("前往兑换或升级套餐")}
                    </LinkButton>
                  )}
                </div>
              </Notice>
            )}
          </section>
        )}

        {step === 2 && preset && adv && (
          <section>
            <div className="flex justify-center">
              <GameChip preset={preset} onChange={() => goTo(0)} />
            </div>
            <StepTitle title={t("命名与设置")} subtitle={t("设置服务器名称，并按需调整游戏参数或玩法预设")} className="mt-4" />
            <Card className="mt-8 p-6">
              <Field
                label={t("服务器名称")}
                htmlFor="server-name"
                error={nameError}
                hint={t("小写字母、数字和 -，3–40 个字符，以字母开头。创建后不能修改。")}
              >
                <Input
                  id="server-name"
                  value={name}
                  onChange={(e) => setName(e.target.value.toLowerCase())}
                  autoComplete="off"
                  autoCorrect="off"
                  autoCapitalize="none"
                  spellCheck={false}
                  maxLength={40}
                  aria-invalid={!!nameError}
                />
              </Field>

              {showRegionSelect && (
                <div className="mt-5">
                  <Field
                    label={t("部署地域")}
                    htmlFor="server-region"
                    hint={t("选择就近地域以降低玩家联机延迟，具体节点由系统自动调度")}
                  >
                    <Select
                      id="server-region"
                      value={adv.region}
                      onChange={(e) => patchAdv({ region: e.target.value })}
                    >
                      <option value="">{t("自动（就近推荐）")}</option>
                      {availableRegions.map((r) => (
                        <option key={r} value={r}>
                          {formatRegionLabel(r)}
                        </option>
                      ))}
                    </Select>
                  </Field>
                </div>
              )}

              {selectedApp && (selectedApp.configSchema?.length || 0) > 0 && (
                <div className="mt-6 border-t border-[#EEF0F7] pt-5">
                  <GameConfigEditor
                    app={selectedApp}
                    values={appConfigValues}
                    onChange={handleAppConfigChange}
                    version={appVersion}
                    syncUrlParams={false}
                    onVersionChange={setAppVersion}
                  />
                  {missingRequiredFields.length > 0 && (
                    <Notice tone="warning" className="mt-4">
                      {t("请先填写必填游戏参数：")}{missingRequiredFields.map((f) => t(f.label || f.name)).join(locale === "en" ? ", " : "、")}
                    </Notice>
                  )}
                </div>
              )}

              {isCustomContainer && (
                <div className="mt-6 grid gap-5 border-t border-[#EEF0F7] pt-5 sm:grid-cols-2">
                  <div className="sm:col-span-2">
                    <Field label={t("镜像")} htmlFor="custom-image" error={imageError}>
                      <Input
                        id="custom-image"
                        className="font-mono"
                        value={adv.image}
                        autoCorrect="off"
                        autoCapitalize="none"
                        spellCheck={false}
                        aria-invalid={!!imageError}
                        onChange={(e) => patchAdv({ image: e.target.value })}
                      />
                    </Field>
                  </div>
                  <div className="sm:col-span-2">
                    <Field label={t("启动命令")} htmlFor="custom-command">
                      <Input
                        id="custom-command"
                        className="font-mono"
                        placeholder={t("留空则使用镜像默认启动命令")}
                        value={adv.command}
                        autoCorrect="off"
                        autoCapitalize="none"
                        spellCheck={false}
                        onChange={(e) => patchAdv({ command: e.target.value })}
                      />
                    </Field>
                  </div>
                  <Field label={t("协议")} htmlFor="custom-proto">
                    <Select
                      id="custom-proto"
                      value={adv.protocol}
                      onChange={(e) => patchAdv({ protocol: e.target.value as "TCP" | "UDP" })}
                    >
                      <option value="TCP">TCP</option>
                      <option value="UDP">UDP</option>
                    </Select>
                  </Field>
                  <Field label={t("服务端口")} htmlFor="custom-target" error={targetPortError}>
                    <Input
                      id="custom-target"
                      type="text"
                      inputMode="numeric"
                      autoCorrect="off"
                      autoCapitalize="none"
                      spellCheck={false}
                      aria-invalid={!!targetPortError}
                      className="font-mono"
                      value={adv.targetPort}
                      onChange={(e) => patchAdv({ targetPort: e.target.value })}
                    />
                  </Field>
                </div>
              )}

              {isCustomContainer && (
                <div className="mt-6 border-t border-[#EEF0F7] pt-4">
                  <button
                    type="button"
                    aria-expanded={showAdvanced}
                    aria-controls="advanced-settings"
                    onClick={() => setShowAdvanced((v) => !v)}
                    className={cx(
                      "flex w-full items-center justify-between rounded-xl py-2 text-left text-sm font-medium text-[#14161F]",
                      focusRing,
                    )}
                  >
                    <span>
                      {t("高级设置")}
                      {advancedInvalid && !showAdvanced && (
                        <span className="ml-2 text-[13px] font-normal text-[#B42318]">{t("有需要修改的项")}</span>
                      )}
                    </span>
                    <ChevronDown className={cx("h-4 w-4 text-[#5B6075] transition-transform", showAdvanced && "rotate-180")} />
                  </button>

                  {showAdvanced && (
                    <div id="advanced-settings" className="mt-4 space-y-5">
                      <div>
                        <div className="mb-1.5 block text-[13px] font-medium text-[#3D4258]">{t("连接端口")}</div>
                        <Segmented
                          size="sm"
                          label={t("连接端口分配方式")}
                          value={adv.publishedPortMode}
                          onChange={(mode) => patchAdv({ publishedPortMode: mode })}
                          items={[
                            { value: "auto", label: t("自动分配") },
                            { value: "fixed", label: t("指定端口") },
                          ]}
                        />
                        {adv.publishedPortMode === "auto" ? (
                          <p className="mt-2 text-[13px] text-[#8A90A6]">
                            {t("启动时自动从节点可用端口池分配空闲端口。")}
                          </p>
                        ) : (
                          <div className="mt-3">
                            <Field
                              label={t("指定连接端口")}
                              htmlFor="adv-published"
                              error={publishedPortError}
                              hint={t("端口范围 1–65535")}
                            >
                              <Input
                                id="adv-published"
                                type="text"
                                inputMode="numeric"
                                autoCorrect="off"
                                autoCapitalize="none"
                                spellCheck={false}
                                aria-invalid={!!publishedPortError}
                                className="font-mono sm:max-w-[200px]"
                                value={adv.publishedPort}
                                onChange={(e) => patchAdv({ publishedPort: e.target.value })}
                              />
                            </Field>
                          </div>
                        )}
                      </div>
                      <EnvEditor rows={adv.env} onChange={(env) => patchAdv({ env })} />
                    </div>
                  )}
                </div>
              )}
            </Card>
          </section>
        )}

        {step === 3 && preset && plan && adv && (
          <section>
            <StepTitle
              title={t("确认创建")}
              subtitle={
                startAfterCreate
                  ? t("确认无误后点击创建，服务器会自动启动")
                  : t("创建后保持停止状态，方便先安装模组或上传已有世界存档")
              }
            />
            <Card className="mt-8">
              <dl className="divide-y divide-[#EEF0F7]">
                <SummaryRow label={t("游戏")}>
                  <span className="flex items-center gap-3">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src={gameCover(preset.id, preset.coverImage)}
                      onError={(e) => {
                        if (!e.currentTarget.src.endsWith(DEFAULT_GAME_COVER)) {
                          e.currentTarget.src = DEFAULT_GAME_COVER;
                        }
                      }}
                      alt=""
                      className="h-10 w-8 rounded-lg object-cover"
                    />
                    <span>
                      <span className="block font-medium text-[#14161F]">{t(preset.name)}</span>
                      {isCustomContainer && (
                        <Mono className="text-[12px] text-[#5B6075]">{adv.image}</Mono>
                      )}
                    </span>
                  </span>
                </SummaryRow>
                {appVersion && (
                  <SummaryRow label={t("游戏版本")}>
                    <Mono>{appVersion}</Mono>
                  </SummaryRow>
                )}
                <SummaryRow label={t("配置")}>
                  <span className="font-medium text-[#14161F]">{t(plan.label)}</span>
                  <span className="ml-2 text-[#5B6075]">
                    {formatCpu(plan.cpu)} {formatGB(plan.memory)}，{formatGB(effectivePlanStorage(plan, preset))} {t("存储")}
                  </span>
                </SummaryRow>
                <SummaryRow label={t("名称")}>
                  <span className="font-medium text-[#14161F]">{name.trim()}</span>
                </SummaryRow>
                <SummaryRow label={t("工作区")}>{workspaceLabel}</SummaryRow>
                {showRegionSelect && (
                  <SummaryRow label={t("地域")}>
                    {adv.region.trim() ? formatRegionLabel(adv.region.trim()) : t("自动（就近推荐）")}
                  </SummaryRow>
                )}
                {isCustomContainer && (
                  <SummaryRow label={t("端口")}>
                    {t("服务端口")} <Mono>{adv.targetPort}/{adv.protocol}</Mono>，
                    {adv.publishedPortMode === "auto" ? (
                      t("连接端口自动分配")
                    ) : (
                      <>
                        {t("连接端口固定为")} <Mono>{adv.publishedPort.trim()}</Mono>
                      </>
                    )}
                  </SummaryRow>
                )}
                <SummaryRow label={t("启动方式")}>
                  <div className="flex flex-col gap-1.5">
                    <div className="inline-flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={() => setStartAfterCreate(true)}
                        className={cx(
                          "rounded-md px-3 py-1.5 text-xs font-medium transition",
                          startAfterCreate
                            ? "bg-[#2B3AE8] text-white"
                            : "bg-[#F4F6FC] text-[#5B6075] hover:bg-[#E9ECF8]",
                        )}
                      >
                        {t("创建后立即启动")}
                      </button>
                      <button
                        type="button"
                        onClick={() => setStartAfterCreate(false)}
                        className={cx(
                          "rounded-md px-3 py-1.5 text-xs font-medium transition",
                          !startAfterCreate
                            ? "bg-[#2B3AE8] text-white"
                            : "bg-[#F4F6FC] text-[#5B6075] hover:bg-[#E9ECF8]",
                        )}
                      >
                        {t("暂不启动（先装模组/导入存档）")}
                      </button>
                    </div>
                    {selectedApp?.capabilities?.includes("mods") && (
                      <span className="text-xs text-[#5B6075]">
                        {t("若需先安装含新地形的模组（如灾厄/法狗）或上传本地存档，建议选「暂不启动」")}
                      </span>
                    )}
                  </div>
                </SummaryRow>
              </dl>
            </Card>
            {submitError && (
              <div
                role="alert"
                className="mt-4 flex items-start gap-2.5 rounded-2xl border border-[#F4C7C3] bg-[#FEF3F2] px-4 py-3 text-sm text-[#B42318]"
              >
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                <div>
                  <div className="font-medium">{t("创建失败")}</div>
                  <div className="mt-0.5 break-words">{submitError}</div>
                </div>
              </div>
            )}
          </section>
        )}
      </div>

      <div className="sticky bottom-4 z-10 mt-8 flex items-center justify-between gap-3 rounded-xl border border-[#E3E6F2] bg-white/95 p-2 shadow-[0_16px_40px_-24px_rgba(20,22,31,0.45)] backdrop-blur">
        {step === 0 ? (
          <LinkButton href={tenantRoute(tenant)} variant="ghost">
            {t("取消")}
          </LinkButton>
        ) : (
          <Button variant="ghost" onClick={() => goTo(step - 1)} disabled={submitting}>
            {t("上一步")}
          </Button>
        )}
        {step < 3 ? (
          <Button variant="primary" disabled={!canProceed} onClick={() => goTo(step + 1)}>
            {t("下一步")}
          </Button>
        ) : (
          <Button variant="primary" disabled={!canProceed} loading={submitting} onClick={() => void handleCreate()}>
            {t("创建服务器")}
          </Button>
        )}
      </div>
    </div>
  );
}

// ------------------------------------------------------------- pieces
function StepTitle({ title, subtitle, className }: { title: string; subtitle: string; className?: string }) {
  return (
    <div className={cx("text-center", className)}>
      <h1 id="step-title" className="text-[28px] font-bold tracking-tight text-[#14161F]">
        {title}
      </h1>
      <p className="mt-1.5 text-[15px] text-[#5B6075]">{subtitle}</p>
    </div>
  );
}

function GameChip({ preset, onChange }: { preset: GamePreset; onChange: () => void }) {
  const { t } = useWebI18n();
  return (
    <div className="inline-flex items-center gap-2.5 rounded-lg border border-[#E3E6F2] bg-white py-1 pl-1.5 pr-2 shadow-xs">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src={gameCover(preset.id, preset.coverImage)}
        onError={(e) => {
          if (!e.currentTarget.src.endsWith(DEFAULT_GAME_COVER)) {
            e.currentTarget.src = DEFAULT_GAME_COVER;
          }
        }}
        alt=""
        className="h-7 w-7 rounded-md object-cover"
      />
      <span className="text-sm font-semibold text-[#14161F]">{t(preset.name)}</span>
      <button
        type="button"
        onClick={onChange}
        className={cx("rounded-md px-2 py-0.5 text-[13px] font-medium text-[#2B3AE8] hover:bg-[#EEF1FF]", focusRing)}
      >
        {t("更换")}
      </button>
    </div>
  );
}

function Notice({
  tone,
  className,
  children,
}: {
  tone: "info" | "warning";
  className?: string;
  children: ReactNode;
}) {
  return (
    <div
      role={tone === "warning" ? "alert" : "note"}
      className={cx(
        "flex items-start gap-2.5 rounded-2xl border px-4 py-3 text-sm",
        tone === "info" ? "border-[#D9DEFB] bg-[#F3F5FF] text-[#3D4258]" : "border-[#FEDF89] bg-[#FFFAEB] text-[#B54708]",
        className,
      )}
    >
      {tone === "info" ? (
        <Info className="mt-0.5 h-4 w-4 shrink-0 text-[#2B3AE8]" />
      ) : (
        <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
      )}
      <div className="min-w-0">{children}</div>
    </div>
  );
}

function SummaryRow({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-1 px-6 py-4 sm:flex-row sm:items-center sm:gap-6">
      <dt className="w-24 shrink-0 text-[13px] text-[#5B6075]">{label}</dt>
      <dd className="min-w-0 break-words text-sm text-[#14161F]">{children}</dd>
    </div>
  );
}

function EnvEditor({
  rows,
  onChange,
}: {
  rows: AdvancedSettings["env"];
  onChange: (rows: AdvancedSettings["env"]) => void;
}) {
  const { t, tf } = useWebI18n();
  const update = (id: number, patch: Partial<{ name: string; value: string }>) =>
    onChange(rows.map((r) => (r.id === id ? { ...r, ...patch } : r)));
  return (
    <div>
      <div className="flex items-center justify-between gap-3">
        <span className="text-[13px] font-medium text-[#3D4258]">{t("环境变量")}</span>
        <Button
          size="sm"
          variant="ghost"
          icon={<Plus className="h-3.5 w-3.5" />}
          onClick={() => onChange([...rows, { id: nextEnvId(), name: "", value: "" }])}
        >
          {t("添加变量")}
        </Button>
      </div>
      {rows.length === 0 ? (
        <p className="mt-2 text-[13px] text-[#8A90A6]">{t("没有环境变量。需要时点击“添加变量”。")}</p>
      ) : (
        <div className="mt-2 space-y-2">
          {rows.map((r, idx) => (
            <div key={r.id} className="flex flex-col gap-2 rounded-xl border border-[#EEF0F7] bg-[#FAFBFD] p-2.5 sm:flex-row sm:items-center sm:border-0 sm:bg-transparent sm:p-0">
              <div className="w-full min-w-0 sm:w-[40%]">
                <Input
                  aria-label={tf("第 {v0} 个变量名", { v0: idx + 1 })}
                  placeholder={t("名称")}
                  className="font-mono"
                  value={r.name}
                  autoCorrect="off"
                  autoCapitalize="none"
                  spellCheck={false}
                  onChange={(e) => update(r.id, { name: e.target.value })}
                />
              </div>
              <div className="flex min-w-0 flex-1 items-center gap-2">
                <div className="min-w-0 flex-1">
                  <Input
                    aria-label={tf("第 {v0} 个变量值", { v0: idx + 1 })}
                    placeholder={t("值")}
                    className="font-mono"
                    value={r.value}
                    autoCorrect="off"
                    autoCapitalize="none"
                    spellCheck={false}
                    onChange={(e) => update(r.id, { value: e.target.value })}
                  />
                </div>
                <IconButton label={tf("删除变量 {v0}", { v0: r.name || idx + 1 })} onClick={() => onChange(rows.filter((x) => x.id !== r.id))}>
                  <Trash2 className="h-4 w-4" />
                </IconButton>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
