"use client";

import { FormEvent, useCallback, useEffect, useMemo, useState } from "react";
import { AlertCircle, ArrowUpRight, Loader2, RefreshCw } from "lucide-react";
import { useConsole } from "../../ConsoleProvider";
import {
  Badge,
  Button,
  Card,
  ConfirmDialog,
  CopyButton,
  Field,
  Input,
  Mono,
  PageHeader,
  PageTabs,
  Select,
  Skeleton,
  Switch,
} from "../../../components/console/ui";
import type {
  CloudBinding,
  CloudBindingPhase,
  KubeList,
  MailSettingSpec,
  ObservabilitySettingSpec,
  PlatformSettingItem,
  PlatformSettingTestResult,
  RegistrySettingSpec,
  StorageSettingSpec,
} from "../../lib/types";
import { errorMessage } from "../../lib/session";
import { trWeb, useWebI18n } from "../../../lib/i18n";
import { RegistrySettingsPanel } from "../../../components/console/admin/RegistrySettingsPanel";
import { MailSettingsPanel } from "../../../components/console/admin/MailSettingsPanel";
import { AboutReleasePanel } from "../../../components/console/admin/AboutReleasePanel";

type SettingTab = "storage" | "registry" | "observability" | "mail" | "cloud" | "about";
type S3VendorPreset = "oss" | "cos" | "r2" | "aws" | "minio" | "custom";

const BINDINGS_API = "/apis/core.gamepanel.io/v1/cloudbindings";
const DEFAULT_BINDING_NAME = "default";

const PHASE_META: Record<
  CloudBindingPhase,
  { label: string; tone: "success" | "warning" | "danger" | "neutral" | "accent" }
> = {
  Pending: { label: "发起授权中", tone: "accent" },
  Authorizing: { label: "等待云端确认", tone: "warning" },
  Connected: { label: "已连接", tone: "success" },
  Degraded: { label: "心跳异常", tone: "warning" },
  Disconnected: { label: "已断开", tone: "neutral" },
};

const VENDOR_PRESETS: Record<
  S3VendorPreset,
  {
    label: string;
    endpoint: string;
    endpointPlaceholder: string;
    bucketPlaceholder: string;
    region: string;
    usePathStyle: boolean;
  }
> = {
  oss: {
    label: "阿里云 OSS",
    endpoint: "https://oss-cn-hangzhou.aliyuncs.com",
    endpointPlaceholder: "https://oss-cn-hangzhou.aliyuncs.com",
    bucketPlaceholder: "my-gamepanel-bucket",
    region: "oss-cn-hangzhou",
    usePathStyle: false,
  },
  cos: {
    label: "腾讯云 COS",
    endpoint: "https://cos.ap-shanghai.myqcloud.com",
    endpointPlaceholder: "https://cos.ap-shanghai.myqcloud.com",
    bucketPlaceholder: "gamepanel-1250000000",
    region: "ap-shanghai",
    usePathStyle: false,
  },
  r2: {
    label: "Cloudflare R2",
    endpoint: "https://<account-id>.r2.cloudflarestorage.com",
    endpointPlaceholder: "https://<account-id>.r2.cloudflarestorage.com",
    bucketPlaceholder: "gamepanel-backups",
    region: "auto",
    usePathStyle: true,
  },
  aws: {
    label: "AWS S3",
    endpoint: "https://s3.ap-northeast-1.amazonaws.com",
    endpointPlaceholder: "https://s3.ap-northeast-1.amazonaws.com",
    bucketPlaceholder: "gamepanel-backups",
    region: "ap-northeast-1",
    usePathStyle: false,
  },
  minio: {
    label: "MinIO / SeaweedFS",
    endpoint: "http://127.0.0.1:9000",
    endpointPlaceholder: "http://127.0.0.1:9000",
    bucketPlaceholder: "gamepanel-backups",
    region: "us-east-1",
    usePathStyle: true,
  },
  custom: {
    label: "其他 S3 兼容",
    endpoint: "",
    endpointPlaceholder: "https://s3.example.com",
    bucketPlaceholder: "gamepanel-backups",
    region: "us-east-1",
    usePathStyle: true,
  },
};

const VENDOR_ORDER: S3VendorPreset[] = ["oss", "cos", "r2", "aws", "minio", "custom"];

const AUDIT_LEVEL_OPTIONS = [
  { value: "RequestResponse", label: "RequestResponse" },
  { value: "Request", label: "Request" },
  { value: "Metadata", label: "Metadata" },
];

function inferVendorPreset(endpoint?: string): S3VendorPreset {
  const s = (endpoint || "").toLowerCase();
  if (s.includes("aliyuncs.com")) return "oss";
  if (s.includes("myqcloud.com")) return "cos";
  if (s.includes("r2.cloudflarestorage.com")) return "r2";
  if (s.includes("amazonaws.com")) return "aws";
  if (s.includes(":9000") || s.includes(":8333") || s.includes("minio") || s.includes("seaweedfs")) {
    return "minio";
  }
  return "custom";
}

function formatDateTime(iso?: string, locale: "zh" | "en" = "zh"): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleString(locale === "en" ? "en-US" : "zh-CN", { hour12: false });
}

function formatCountdown(iso?: string, nowMs = Date.now()): string {
  if (!iso) return "";
  const diff = Math.floor((new Date(iso).getTime() - nowMs) / 1000);
  if (diff <= 0) return trWeb("已过期");
  const min = Math.floor(diff / 60);
  const sec = diff % 60;
  return `${min}:${String(sec).padStart(2, "0")}`;
}

export default function AdminSettingsPage() {
  const { apiFetch, toast, capabilities, isLite, releaseInfo, refreshReleaseInfo } = useConsole();
  const { locale, t, tf } = useWebI18n();
  const hasCloudBinding = Boolean(capabilities.features.cloudBinding);
  const hasReleaseCheck = Boolean(capabilities.features.releaseCheck);
  const hasFullObsStack = Boolean(capabilities.features.observabilityStack || capabilities.features.alerts);

  const [tab, setTab] = useState<SettingTab>("storage");
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);

  const [storageItem, setStorageItem] = useState<PlatformSettingItem | null>(null);
  const [obsItem, setObsItem] = useState<PlatformSettingItem | null>(null);
  const [registryItem, setRegistryItem] = useState<PlatformSettingItem | null>(null);
  const [mailItem, setMailItem] = useState<PlatformSettingItem | null>(null);

  const [storageVendor, setStorageVendor] = useState<S3VendorPreset>("custom");
  const [storageForm, setStorageForm] = useState<StorageSettingSpec>({
    mode: "external",
    endpoint: "",
    publicEndpoint: "/_s3",
    region: "us-east-1",
    bucket: "gamepanel-backups",
    accessKey: "",
    secretKey: "",
    usePathStyle: true,
    presignTTLSeconds: 900,
  });

  const [obsForm, setObsForm] = useState<ObservabilitySettingSpec>({
    prometheusURL: "",
    alertmanagerURL: "",
    victoriaLogsURL: "",
    auditLevel: "RequestResponse",
  });

  const [registryForm, setRegistryForm] = useState<RegistrySettingSpec>({
    mode: "embedded",
    endpoint: "",
    authMode: "none",
    token: "",
    anonymousAccess: "disabled",
    authenticatedPullThrough: "enabled",
  });

  const [mailForm, setMailForm] = useState<MailSettingSpec>({
    provider: "disabled",
    fromEmail: "",
    fromName: "GamePanel",
    resendEndpoint: "https://api.resend.com/emails",
    smtpHost: "",
    smtpPort: 587,
    smtpUsername: "",
    smtpTLSMode: "starttls",
    secret: "",
    testTo: "",
    allowSelfRegister: false,
  });

  const [testing, setTesting] = useState(false);
  const [saving, setSaving] = useState(false);
  const [resetTarget, setResetTarget] = useState<"storage" | "observability" | "registry" | "mail" | null>(null);

  // Cloud binding state (Lite only)
  const [binding, setBinding] = useState<CloudBinding | null>(null);
  const [deviceName, setDeviceName] = useState("gamepanel-lite");
  const [allowLobby, setAllowLobby] = useState(true);
  const [allowRelay, setAllowRelay] = useState(true);
  const [allowRemoteControl, setAllowRemoteControl] = useState(false);
  const [connectingCloud, setConnectingCloud] = useState(false);
  const [patchingField, setPatchingField] = useState<string | null>(null);
  const [disconnectOpen, setDisconnectOpen] = useState(false);
  const [disconnecting, setDisconnecting] = useState(false);
  const [nowMs, setNowMs] = useState(() => Date.now());

  useEffect(() => {
    if (typeof window === "undefined") return;
    const syncFromSearch = () => {
      const raw = new URLSearchParams(window.location.search).get("tab");
      if (raw === "storage" || raw === "registry" || raw === "observability" || raw === "mail") {
        setTab(raw);
      } else if (raw === "cloud" && hasCloudBinding) {
        setTab("cloud");
      } else if (raw === "about" && hasReleaseCheck) {
        setTab("about");
      }
    };
    const onTabEvent = (e: Event) => {
      const detail = (e as CustomEvent<string>).detail;
      if (detail === "about" && hasReleaseCheck) setTab("about");
    };
    syncFromSearch();
    window.addEventListener("popstate", syncFromSearch);
    window.addEventListener("gp-settings-tab", onTabEvent);
    return () => {
      window.removeEventListener("popstate", syncFromSearch);
      window.removeEventListener("gp-settings-tab", onTabEvent);
    };
  }, [hasCloudBinding, hasReleaseCheck]);

  const changeTab = (next: SettingTab) => {
    setTab(next);
    if (typeof window === "undefined") return;
    const sp = new URLSearchParams(window.location.search);
    if (next === "storage") sp.delete("tab");
    else sp.set("tab", next);
    const qs = sp.toString();
    window.history.replaceState(
      window.history.state,
      "",
      qs ? `${window.location.pathname}?${qs}` : window.location.pathname,
    );
  };

  const loadSettings = useCallback(
    async (silent = false) => {
      if (!silent) setRefreshing(true);
      try {
        const requests: Promise<Response>[] = [apiFetch("/apis/core.gamepanel.io/v1/settings")];
        if (hasCloudBinding) {
          requests.push(apiFetch(BINDINGS_API));
        }
        const [setResp, bindResp] = await Promise.all(requests);
        if (setResp.ok) {
          const data = (await setResp.json()) as { items?: PlatformSettingItem[] };
          const items = data.items || [];
          const st = items.find((x) => x.metadata.name === "storage") || null;
          const obs = items.find((x) => x.metadata.name === "observability") || null;
          const reg = items.find((x) => x.metadata.name === "registry") || null;
          const mail = items.find((x) => x.metadata.name === "mail") || null;
          setStorageItem(st);
          setObsItem(obs);
          setRegistryItem(reg);
          setMailItem(mail);
          if (st?.storage) {
            setStorageForm({
              mode: st.storage.mode || "external",
              endpoint: st.storage.endpoint || "",
              publicEndpoint: st.storage.publicEndpoint || "",
              region: st.storage.region || "us-east-1",
              bucket: st.storage.bucket || "gamepanel-backups",
              accessKey: st.storage.accessKey || "",
              secretKey: "",
              secretKeyConfigured: st.storage.secretKeyConfigured,
              secretKeyHint: st.storage.secretKeyHint,
              usePathStyle: Boolean(st.storage.usePathStyle),
              presignTTLSeconds: st.storage.presignTTLSeconds || 900,
              embeddedAvailable: st.storage.embeddedAvailable,
            });
            setStorageVendor(inferVendorPreset(st.storage.endpoint));
          }
          if (obs?.observability) {
            setObsForm({
              prometheusURL: obs.observability.prometheusURL || "",
              alertmanagerURL: obs.observability.alertmanagerURL || "",
              victoriaLogsURL: obs.observability.victoriaLogsURL || "",
              auditLevel: obs.observability.auditLevel || "RequestResponse",
              localMetricsEnabled: obs.observability.localMetricsEnabled,
            });
          }
          if (reg?.registry) {
            setRegistryForm({
              mode: reg.registry.mode || "embedded",
              endpoint: reg.registry.endpoint || "",
              authMode: reg.registry.authMode || "none",
              token: "",
              tokenConfigured: reg.registry.tokenConfigured,
              tokenHint: reg.registry.tokenHint,
              anonymousAccess: reg.registry.anonymousAccess || "disabled",
              authenticatedPullThrough: reg.registry.authenticatedPullThrough || "enabled",
            });
          }
          if (mail?.mail) {
            setMailForm((prev) => ({
              provider: mail.mail?.provider || "disabled",
              fromEmail: mail.mail?.fromEmail || "",
              fromName: mail.mail?.fromName || "GamePanel",
              resendEndpoint: mail.mail?.resendEndpoint || "https://api.resend.com/emails",
              smtpHost: mail.mail?.smtpHost || "",
              smtpPort: mail.mail?.smtpPort || 587,
              smtpUsername: mail.mail?.smtpUsername || "",
              smtpTLSMode: mail.mail?.smtpTLSMode || "starttls",
              secret: "",
              secretConfigured: mail.mail?.secretConfigured,
              secretHint: mail.mail?.secretHint,
              testTo: prev.testTo || "",
              allowSelfRegister: Boolean(mail.mail?.allowSelfRegister),
            }));
          }
        } else if (!silent) {
          toast("error", await errorMessage(setResp, t("加载系统设置失败")));
        }

        if (bindResp && bindResp.ok) {
          const list = (await bindResp.json()) as KubeList<CloudBinding>;
          const items = list.items || [];
          const current =
            items.find((item) => item.metadata.name === DEFAULT_BINDING_NAME) || items[0] || null;
          setBinding(current);
          if (current) {
            setDeviceName(current.spec.deviceName || "gamepanel-lite");
            setAllowLobby(Boolean(current.spec.allowLobby));
            setAllowRelay(Boolean(current.spec.allowRelay));
            setAllowRemoteControl(Boolean(current.spec.allowRemoteControl));
          }
        }
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [apiFetch, hasCloudBinding, toast, t],
  );

  useEffect(() => {
    void loadSettings(true);
  }, [loadSettings]);

  const phase: CloudBindingPhase | null = binding?.status?.phase || (binding ? "Pending" : null);
  const isAuthorizingFlow = phase === "Pending" || phase === "Authorizing";
  const isConnectedFlow = phase === "Connected" || phase === "Degraded";

  useEffect(() => {
    if (!hasCloudBinding || !isAuthorizingFlow) return;
    const pollId = window.setInterval(() => void loadSettings(true), 3000);
    const tickId = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => {
      window.clearInterval(pollId);
      window.clearInterval(tickId);
    };
  }, [hasCloudBinding, isAuthorizingFlow, loadSettings]);

  const verifyURL = useMemo(
    () => binding?.status?.verificationUriComplete || binding?.status?.verificationUri || "",
    [binding],
  );

  const buildPayload = (target: "storage" | "observability" | "registry" | "mail") => {
    if (target === "storage") {
      return { metadata: { name: "storage" }, storage: storageForm };
    }
    if (target === "registry") {
      return { metadata: { name: "registry" }, registry: registryForm };
    }
    if (target === "mail") {
      return { metadata: { name: "mail" }, mail: mailForm };
    }
    return { metadata: { name: "observability" }, observability: obsForm };
  };

  const handleTest = async (target: "storage" | "observability" | "registry" | "mail") => {
    setTesting(true);
    try {
      const resp = await apiFetch(`/apis/core.gamepanel.io/v1/settings/${target}/test`, {
        method: "POST",
        body: JSON.stringify(buildPayload(target)),
      });
      if (!resp.ok) {
        toast("error", await errorMessage(resp, t("连通性测试失败")));
        return;
      }
      const res = (await resp.json()) as PlatformSettingTestResult;
      const baseMsg = res.message || (res.ok ? t("连通性校验通过") : t("连接失败"));
      const msg =
        typeof res.latencyMs === "number"
          ? tf("{message}（{ms}ms）", { message: baseMsg, ms: res.latencyMs })
          : baseMsg;
      toast(res.ok ? "success" : "error", msg);
    } finally {
      setTesting(false);
    }
  };

  const handleSave = async (target: "storage" | "observability" | "registry" | "mail") => {
    setSaving(true);
    try {
      const resp = await apiFetch(`/apis/core.gamepanel.io/v1/settings/${target}`, {
        method: "PUT",
        body: JSON.stringify(buildPayload(target)),
      });
      if (!resp.ok) {
        toast("error", await errorMessage(resp, t("保存配置失败")));
        return;
      }
      toast("success", t("配置已保存并热生效"));
      await loadSettings(true);
    } finally {
      setSaving(false);
    }
  };

  const handleReset = async () => {
    if (!resetTarget) return;
    setSaving(true);
    try {
      const resp = await apiFetch(`/apis/core.gamepanel.io/v1/settings/${resetTarget}`, {
        method: "DELETE",
      });
      if (!resp.ok) {
        toast("error", await errorMessage(resp, t("恢复默认失败")));
        return;
      }
      toast("success", t("已恢复默认配置并热生效"));
      setResetTarget(null);
      await loadSettings(true);
    } finally {
      setSaving(false);
    }
  };

  const handleConnectCloud = async (e: FormEvent) => {
    e.preventDefault();
    setConnectingCloud(true);
    try {
      if (binding) {
        const delRes = await apiFetch(`${BINDINGS_API}/${encodeURIComponent(binding.metadata.name)}`, {
          method: "DELETE",
        });
        if (!delRes.ok && delRes.status !== 404) {
          throw new Error(await errorMessage(delRes, t("清理旧连接失败")));
        }
      }
      const res = await apiFetch(BINDINGS_API, {
        method: "POST",
        body: JSON.stringify({
          metadata: { name: DEFAULT_BINDING_NAME },
          spec: {
            deviceName: deviceName.trim() || "gamepanel-lite",
            allowLobby,
            allowRelay,
            allowRemoteControl,
          },
        }),
      });
      if (!res.ok) {
        throw new Error(await errorMessage(res, t("发起云端授权失败")));
      }
      const created = (await res.json()) as CloudBinding;
      setBinding(created);
      toast("success", t("已发起设备授权，正在获取确认码"));
      window.setTimeout(() => void loadSettings(true), 800);
    } catch (err) {
      toast("error", err instanceof Error ? err.message : t("发起云端授权失败"));
    } finally {
      setConnectingCloud(false);
    }
  };

  const handleToggleCloudCap = async (
    field: "allowLobby" | "allowRelay" | "allowRemoteControl",
    nextVal: boolean,
  ) => {
    if (!binding) return;
    setPatchingField(field);
    try {
      const res = await apiFetch(`${BINDINGS_API}/${encodeURIComponent(binding.metadata.name)}`, {
        method: "PATCH",
        body: JSON.stringify({ spec: { ...binding.spec, [field]: nextVal } }),
      });
      if (!res.ok) {
        throw new Error(await errorMessage(res, t("更新授权能力失败")));
      }
      const updated = (await res.json()) as CloudBinding;
      setBinding(updated);
      setAllowLobby(Boolean(updated.spec.allowLobby));
      setAllowRelay(Boolean(updated.spec.allowRelay));
      setAllowRemoteControl(Boolean(updated.spec.allowRemoteControl));
      toast("success", t("授权能力已更新"));
    } catch (err) {
      toast("error", err instanceof Error ? err.message : t("更新授权能力失败"));
    } finally {
      setPatchingField(null);
    }
  };

  const handleDisconnectCloud = async () => {
    if (!binding) return;
    setDisconnecting(true);
    try {
      const res = await apiFetch(`${BINDINGS_API}/${encodeURIComponent(binding.metadata.name)}`, {
        method: "DELETE",
      });
      if (!res.ok && res.status !== 404) {
        throw new Error(await errorMessage(res, t("断开连接失败")));
      }
      setBinding(null);
      setDisconnectOpen(false);
      toast("success", t("已断开与 GamePanel Cloud 的连接"));
    } catch (err) {
      toast("error", err instanceof Error ? err.message : t("断开连接失败"));
    } finally {
      setDisconnecting(false);
    }
  };

  const activeSettingItem =
    tab === "storage"
      ? storageItem
      : tab === "registry"
        ? registryItem
        : tab === "observability"
          ? obsItem
          : tab === "mail"
            ? mailItem
            : null;
  const locked = Boolean(activeSettingItem?.locked);
  const embeddedAvailable = Boolean(
    storageItem?.storage?.embeddedAvailable ||
      storageForm.embeddedAvailable ||
      storageItem?.storage?.mode === "embedded",
  );
  const isStorageEmbedded = storageForm.mode === "embedded";
  const isStorageProxyAccess = (storageForm.publicEndpoint || "").trim() === "" || (storageForm.publicEndpoint || "").trim() === "/_s3";

  // PageHeader summaries ALWAYS reflect persisted server state, never unsaved draft edits.
  const persistedStorage = storageItem?.storage;
  const persistedVendorLabel = persistedStorage
    ? VENDOR_PRESETS[inferVendorPreset(persistedStorage.endpoint)]?.label
    : undefined;
  const storageSummaryLabel = !persistedStorage
    ? "—"
    : persistedStorage.mode === "embedded"
      ? t("内置本地")
      : persistedStorage.mode === "disabled"
        ? t("已禁用")
        : persistedVendorLabel
          ? t(persistedVendorLabel)
          : t("外部 S3");
  const persistedObs = obsItem?.observability;
  const obsSummaryLabel = persistedObs?.prometheusURL?.trim()
    ? t("外部接入")
    : isLite
      ? t("内置 7 天")
      : t("未接入");
  const persistedReg = registryItem?.registry;
  const registrySummaryLabel = !persistedReg
    ? "—"
    : persistedReg.mode === "external"
      ? persistedReg.authMode === "cloudBinding"
        ? t("外部（云端）")
        : t("外部镜像站")
      : persistedReg.anonymousAccess && persistedReg.anonymousAccess !== "disabled"
        ? t("内置（已开放）")
        : t("内置本地");
  const persistedMail = mailItem?.mail;
  const mailSummaryLabel =
    !persistedMail || !persistedMail.provider || persistedMail.provider === "disabled"
      ? t("未启用")
      : persistedMail.provider === "resend"
        ? "Resend"
        : "SMTP";
  const cloudSummaryLabel = phase ? t(PHASE_META[phase].label) : t("未连接");

  const storageDirty = useMemo(() => {
    const base = storageItem?.storage;
    if (!base) return false;
    const baseMode = base.mode || "external";
    if ((storageForm.mode || "external") !== baseMode) return true;
    if (storageForm.mode === "embedded") return false;
    return (
      (storageForm.endpoint || "").trim() !== (base.endpoint || "").trim() ||
      (storageForm.publicEndpoint || "").trim() !== (base.publicEndpoint || "").trim() ||
      (storageForm.region || "").trim() !== (base.region || "").trim() ||
      (storageForm.bucket || "").trim() !== (base.bucket || "").trim() ||
      (storageForm.accessKey || "").trim() !== (base.accessKey || "").trim() ||
      (storageForm.secretKey || "").trim() !== "" ||
      Boolean(storageForm.usePathStyle) !== Boolean(base.usePathStyle) ||
      (storageForm.presignTTLSeconds || 900) !== (base.presignTTLSeconds || 900)
    );
  }, [storageForm, storageItem]);

  const obsDirty = useMemo(() => {
    const base = obsItem?.observability;
    if (!base) return false;
    return (
      (obsForm.prometheusURL || "").trim() !== (base.prometheusURL || "").trim() ||
      (obsForm.victoriaLogsURL || "").trim() !== (base.victoriaLogsURL || "").trim() ||
      (obsForm.alertmanagerURL || "").trim() !== (base.alertmanagerURL || "").trim() ||
      (obsForm.auditLevel || "RequestResponse") !== (base.auditLevel || "RequestResponse")
    );
  }, [obsForm, obsItem]);

  const registryDirty = useMemo(() => {
    const base = registryItem?.registry;
    if (!base) return false;
    const baseMode = base.mode || "embedded";
    const curMode = registryForm.mode || "embedded";
    if (curMode !== baseMode) return true;
    if (curMode === "external") {
      return (
        (registryForm.authMode || "none") !== (base.authMode || "none") ||
        (registryForm.endpoint || "").trim() !== (base.endpoint || "").trim() ||
        (registryForm.token || "").trim() !== ""
      );
    }
    return (
      (registryForm.anonymousAccess || "disabled") !== (base.anonymousAccess || "disabled") ||
      (registryForm.authenticatedPullThrough || "enabled") !==
        (base.authenticatedPullThrough || "enabled")
    );
  }, [registryForm, registryItem]);

  const mailDirty = useMemo(() => {
    const base = mailItem?.mail;
    if (!base) return false;
    const baseProvider = base.provider || "disabled";
    const curProvider = mailForm.provider || "disabled";
    if (curProvider !== baseProvider) return true;
    if (Boolean(mailForm.allowSelfRegister) !== Boolean(base.allowSelfRegister)) return true;
    if (curProvider === "disabled") return false;
    return (
      (mailForm.fromEmail || "").trim() !== (base.fromEmail || "").trim() ||
      (mailForm.fromName || "").trim() !== (base.fromName || "").trim() ||
      (mailForm.resendEndpoint || "").trim() !== (base.resendEndpoint || "").trim() ||
      (mailForm.smtpHost || "").trim() !== (base.smtpHost || "").trim() ||
      (mailForm.smtpPort || 0) !== (base.smtpPort || 0) ||
      (mailForm.smtpUsername || "").trim() !== (base.smtpUsername || "").trim() ||
      (mailForm.smtpTLSMode || "starttls") !== (base.smtpTLSMode || "starttls") ||
      (mailForm.secret || "").trim() !== ""
    );
  }, [mailForm, mailItem]);

  const tabItems: Array<{ value: SettingTab; label: string }> = [
    { value: "storage", label: t("对象存储") },
    { value: "registry", label: t("镜像站") },
    { value: "observability", label: hasFullObsStack ? t("监控与日志") : t("监控时序") },
    { value: "mail", label: t("邮件服务") },
    ...(hasCloudBinding ? [{ value: "cloud" as const, label: t("云端连接") }] : []),
    ...(hasReleaseCheck ? [{ value: "about" as const, label: t("关于") }] : []),
  ];

  const handleVendorChange = (nextVendor: S3VendorPreset) => {
    if (locked) return;
    setStorageVendor(nextVendor);
    const preset = VENDOR_PRESETS[nextVendor];
    if (!preset) return;
    const isPrevPresetEndpoint =
      !storageForm.endpoint?.trim() ||
      Object.values(VENDOR_PRESETS).some((p) => p.endpoint && p.endpoint === storageForm.endpoint?.trim());
    setStorageForm((prev) => ({
      ...prev,
      mode: "external",
      endpoint: nextVendor === "custom" ? (isPrevPresetEndpoint ? "" : prev.endpoint) : isPrevPresetEndpoint ? preset.endpoint : prev.endpoint,
      publicEndpoint: prev.publicEndpoint || "/_s3",
      region: preset.region,
      usePathStyle: preset.usePathStyle,
    }));
  };

  const activeVendorMeta = VENDOR_PRESETS[storageVendor] || VENDOR_PRESETS.custom;

  return (
    <div>
      <PageHeader
        title={t("系统设置")}
        description={
          <span className="inline-flex flex-wrap items-center gap-x-3 gap-y-1">
            <span>
              {t("对象存储")} <strong className="font-semibold text-[#14161F]">{storageSummaryLabel}</strong>
            </span>
            <span className="h-3 w-px bg-[#DDE1EE]" aria-hidden="true" />
            <span>
              {t("镜像站")} <strong className="font-semibold text-[#14161F]">{registrySummaryLabel}</strong>
            </span>
            <span className="h-3 w-px bg-[#DDE1EE]" aria-hidden="true" />
            <span>
              {t("监控时序")} <strong className="font-semibold text-[#14161F]">{obsSummaryLabel}</strong>
            </span>
            <span className="h-3 w-px bg-[#DDE1EE]" aria-hidden="true" />
            <span>
              {t("邮件服务")} <strong className="font-semibold text-[#14161F]">{mailSummaryLabel}</strong>
            </span>
            {hasCloudBinding && (
              <>
                <span className="h-3 w-px bg-[#DDE1EE]" aria-hidden="true" />
                <span>
                  {t("云端连接")} <strong className="font-semibold text-[#14161F]">{cloudSummaryLabel}</strong>
                </span>
              </>
            )}
            {hasReleaseCheck && releaseInfo?.currentVersion && (
              <>
                <span className="h-3 w-px bg-[#DDE1EE]" aria-hidden="true" />
                <span>
                  {t("版本")}{" "}
                  <strong className="font-mono font-semibold text-[#14161F]">
                    v{releaseInfo.currentVersion}
                  </strong>
                  {releaseInfo.hasUpdate && (
                    <span className="ml-1.5 font-mono text-xs font-medium text-[#2E5BFF]">
                      ↑ v{releaseInfo.latestVersion}
                    </span>
                  )}
                </span>
              </>
            )}
          </span>
        }
        actions={
          <Button
            variant="secondary"
            loading={refreshing}
            icon={<RefreshCw className="h-4 w-4" />}
            onClick={() => void loadSettings(false)}
          >
            {t("刷新")}
          </Button>
        }
      />

      <PageTabs<SettingTab>
        className="mb-6"
        label={t("系统设置模块")}
        value={tab}
        onChange={changeTab}
        items={tabItems}
        actions={locked ? <Badge tone="warning">{t("只读锁定")}</Badge> : undefined}
      />

      <Card className="flex flex-col overflow-hidden sm:min-h-[520px]">
        {loading ? (
          <div className="space-y-4 p-6">
            <Skeleton className="h-6 w-48" />
            <Skeleton className="h-10 w-full" />
            <Skeleton className="h-10 w-full" />
            <Skeleton className="h-10 w-2/3" />
          </div>
        ) : tab === "storage" ? (
          <>
            <div className="flex min-h-[60px] flex-col gap-2.5 border-b border-[#EEF0F7] px-4 py-3.5 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between sm:gap-3 sm:px-6">
              <span className="shrink-0 text-sm font-medium text-[#14161F]">{t("存储服务商")}</span>
              <div
                className="flex max-w-full flex-nowrap items-center gap-1.5 overflow-x-auto pb-0.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden sm:flex-wrap sm:overflow-visible sm:pb-0"
                role="radiogroup"
                aria-label={t("存储服务商")}
              >
                {embeddedAvailable && (
                  <button
                    type="button"
                    role="radio"
                    aria-checked={isStorageEmbedded}
                    disabled={locked}
                    onClick={() => {
                      if (locked) return;
                      setStorageForm((prev) => ({
                        ...prev,
                        mode: "embedded",
                        publicEndpoint: prev.publicEndpoint || "/_s3",
                      }));
                    }}
                    className={`shrink-0 whitespace-nowrap rounded-lg px-2.5 py-1.5 text-xs font-medium transition disabled:cursor-not-allowed disabled:opacity-50 ${
                      isStorageEmbedded
                        ? "bg-[#EEF1FF] text-[#2B3AE8] ring-1 ring-[#C7D2FE]"
                        : "text-[#5B6075] hover:bg-[#F3F5FB] hover:text-[#14161F]"
                    }`}
                  >
                    {t("内置本地")}
                  </button>
                )}
                {VENDOR_ORDER.map((vendorKey) => {
                  const active = !isStorageEmbedded && storageVendor === vendorKey;
                  return (
                    <button
                      key={vendorKey}
                      type="button"
                      role="radio"
                      aria-checked={active}
                      disabled={locked}
                      onClick={() => handleVendorChange(vendorKey)}
                      className={`shrink-0 whitespace-nowrap rounded-lg px-2.5 py-1.5 text-xs font-medium transition disabled:cursor-not-allowed disabled:opacity-50 ${
                        active
                          ? "bg-[#EEF1FF] text-[#2B3AE8] ring-1 ring-[#C7D2FE]"
                          : "text-[#5B6075] hover:bg-[#F3F5FB] hover:text-[#14161F]"
                      }`}
                    >
                      {t(VENDOR_PRESETS[vendorKey].label)}
                    </button>
                  );
                })}
              </div>
            </div>

            {isStorageEmbedded ? (
              <dl className="divide-y divide-[#EEF0F7]">
                <SettingInfoRow label={t("存储引擎")} value={t("内置本地存储（VersityGW）")} />
                <SettingInfoRow
                  label={t("浏览器访问入口")}
                  value={
                    <span className="inline-flex items-center gap-2">
                      <Mono>{storageForm.publicEndpoint || "/_s3"}</Mono>
                      <span className="text-xs text-[#8A90A6]">{t("经面板流式代理")}</span>
                    </span>
                  }
                />
                <SettingInfoRow label={t("默认存储桶")} value={<Mono>{storageForm.bucket || "gamepanel-backups"}</Mono>} />
              </dl>
            ) : (
              <div className="space-y-4 p-4 sm:p-6">
                <div className="grid gap-4 sm:grid-cols-2">
                  <Field label={t("服务地址")} htmlFor="s3-endpoint">
                    <Input
                      id="s3-endpoint"
                      value={storageForm.endpoint || ""}
                      disabled={locked}
                      placeholder={activeVendorMeta.endpointPlaceholder}
                      className="font-mono"
                      onChange={(e) => setStorageForm((prev) => ({ ...prev, endpoint: e.target.value }))}
                    />
                  </Field>
                  <Field label={t("存储桶")} htmlFor="s3-bucket">
                    <Input
                      id="s3-bucket"
                      value={storageForm.bucket || ""}
                      disabled={locked}
                      placeholder={activeVendorMeta.bucketPlaceholder}
                      className="font-mono"
                      onChange={(e) => setStorageForm((prev) => ({ ...prev, bucket: e.target.value }))}
                    />
                  </Field>
                  <Field label={t("访问密钥 ID")} htmlFor="s3-ak">
                    <Input
                      id="s3-ak"
                      value={storageForm.accessKey || ""}
                      disabled={locked}
                      placeholder="AKIA..."
                      className="font-mono"
                      onChange={(e) => setStorageForm((prev) => ({ ...prev, accessKey: e.target.value }))}
                    />
                  </Field>
                  <Field label={t("访问密钥")} htmlFor="s3-sk">
                    <Input
                      id="s3-sk"
                      type="password"
                      value={storageForm.secretKey || ""}
                      disabled={locked}
                      placeholder={
                        storageForm.secretKeyConfigured
                          ? tf("已保存（{hint}），留空保持不变", {
                              hint: storageForm.secretKeyHint || "****",
                            })
                          : t("输入访问密钥")
                      }
                      onChange={(e) => setStorageForm((prev) => ({ ...prev, secretKey: e.target.value }))}
                    />
                  </Field>
                  <Field label={t("所属区域")} htmlFor="s3-region">
                    <Input
                      id="s3-region"
                      value={storageForm.region || ""}
                      disabled={locked}
                      placeholder={activeVendorMeta.region}
                      className="font-mono"
                      onChange={(e) => setStorageForm((prev) => ({ ...prev, region: e.target.value }))}
                    />
                  </Field>
                  <Field label={t("浏览器访问方式")} htmlFor="s3-public-endpoint">
                    {/* Mobile: clean decoupled toggle + fixed-height input/hint slot (zero vertical jump) */}
                    <div className="space-y-2 rounded-xl bg-[#F7F8FC] p-3 sm:hidden">
                      <div
                        role="radiogroup"
                        aria-label={t("浏览器访问方式")}
                        className="grid grid-cols-2 rounded-lg bg-[#E9ECF5] p-0.5 text-xs"
                      >
                        {(
                          [
                            { value: "proxy", label: t("面板代理") },
                            { value: "direct", label: t("直连域名") },
                          ] as const
                        ).map((item) => {
                          const active = (isStorageProxyAccess ? "proxy" : "direct") === item.value;
                          return (
                            <button
                              key={item.value}
                              type="button"
                              role="radio"
                              aria-checked={active}
                              disabled={locked}
                              onClick={() => {
                                if (locked) return;
                                setStorageForm((prev) => ({
                                  ...prev,
                                  publicEndpoint:
                                    item.value === "proxy"
                                      ? "/_s3"
                                      : prev.publicEndpoint && prev.publicEndpoint !== "/_s3"
                                        ? prev.publicEndpoint
                                        : prev.endpoint || "https://",
                                }));
                              }}
                              className={
                                "h-7 rounded-[6px] font-medium transition-colors disabled:cursor-not-allowed " +
                                (active
                                  ? "bg-white text-[#14161F] shadow-[0_1px_2px_rgba(20,22,31,0.08)]"
                                  : "text-[#5B6075] hover:text-[#14161F]")
                              }
                            >
                              {item.label}
                            </button>
                          );
                        })}
                      </div>
                      {isStorageProxyAccess ? (
                        <div className="flex h-9 items-center gap-1.5 px-1 text-xs text-[#5B6075]">
                          <span>{t("经面板流式代理")}</span>
                          <Mono className="rounded bg-white px-1.5 py-0.5 text-[11px] text-[#14161F]">/_s3</Mono>
                        </div>
                      ) : (
                        <Input
                          id="s3-public-endpoint-mobile"
                          value={storageForm.publicEndpoint || ""}
                          disabled={locked}
                          placeholder="https://cdn.example.com"
                          className="h-9 bg-white font-mono text-[13px]"
                          onChange={(e) => setStorageForm((prev) => ({ ...prev, publicEndpoint: e.target.value }))}
                        />
                      )}
                    </div>

                    {/* Desktop: compact inline joined toggle + input */}
                    <div className="hidden h-9 w-full flex-row overflow-hidden rounded-lg border border-[#D5DAEE] bg-white transition-[border-color,box-shadow] hover:border-[#B8C0E6] focus-within:border-[var(--gp-accent)] focus-within:ring-4 focus-within:ring-[var(--gp-accent-soft)] sm:flex">
                      <div
                        role="radiogroup"
                        aria-label={t("浏览器访问方式")}
                        className="inline-flex h-full shrink-0 items-center border-r border-[#E3E6F2] bg-[#F5F7FD] p-0.5 text-[12px]"
                      >
                        {(
                          [
                            { value: "proxy", label: t("面板代理") },
                            { value: "direct", label: t("直连域名") },
                          ] as const
                        ).map((item) => {
                          const active = (isStorageProxyAccess ? "proxy" : "direct") === item.value;
                          return (
                            <button
                              key={item.value}
                              type="button"
                              role="radio"
                              aria-checked={active}
                              disabled={locked}
                              onClick={() => {
                                if (locked) return;
                                setStorageForm((prev) => ({
                                  ...prev,
                                  publicEndpoint:
                                    item.value === "proxy"
                                      ? "/_s3"
                                      : prev.publicEndpoint && prev.publicEndpoint !== "/_s3"
                                        ? prev.publicEndpoint
                                        : prev.endpoint || "https://",
                                }));
                              }}
                              className={
                                "h-full rounded-[6px] px-2.5 font-medium transition-colors disabled:cursor-not-allowed " +
                                (active
                                  ? "bg-white text-[#14161F] shadow-[0_1px_2px_rgba(20,22,31,0.08)]"
                                  : "text-[#5B6075] hover:text-[#14161F]")
                              }
                            >
                              {item.label}
                            </button>
                          );
                        })}
                      </div>
                      <Input
                        id="s3-public-endpoint"
                        variant="bare"
                        value={isStorageProxyAccess ? "/_s3" : storageForm.publicEndpoint || ""}
                        disabled={locked || isStorageProxyAccess}
                        placeholder="https://cdn.example.com"
                        className={
                          "h-full min-w-0 flex-1 px-3 font-mono text-[14px] " +
                          (isStorageProxyAccess
                            ? "cursor-not-allowed bg-[#F5F7FD]/70 text-[#8A90A6]"
                            : "text-[#14161F]")
                        }
                        onChange={(e) => setStorageForm((prev) => ({ ...prev, publicEndpoint: e.target.value }))}
                      />
                    </div>
                  </Field>
                </div>
                <div className="flex items-center justify-between gap-4 border-t border-[#EEF0F7] pt-4">
                  <span className="text-[13px] font-medium text-[#14161F]">{t("路径风格访问")}</span>
                  <Switch
                    label={t("路径风格访问")}
                    checked={Boolean(storageForm.usePathStyle)}
                    disabled={locked}
                    onChange={(next) => setStorageForm((prev) => ({ ...prev, usePathStyle: next }))}
                  />
                </div>
              </div>
            )}

            <div className="mt-auto flex flex-wrap items-center justify-between gap-3 border-t border-[#EEF0F7] px-6 py-4">
              <div className="flex items-center gap-3">
                {storageItem?.source === "database" && !locked && (
                  <Button variant="ghost" size="sm" onClick={() => setResetTarget("storage")}>
                    {t("恢复默认")}
                  </Button>
                )}
                {storageDirty && !locked && (
                  <span className="text-xs text-[#B54708]">{t("有未保存的更改")}</span>
                )}
              </div>
              <div className="flex items-center gap-2">
                <Button variant="secondary" loading={testing} onClick={() => void handleTest("storage")}>
                  {t("测试连接")}
                </Button>
                {!locked && (
                  <Button
                    variant="primary"
                    loading={saving}
                    disabled={!storageDirty || saving}
                    onClick={() => void handleSave("storage")}
                  >
                    {t("保存配置")}
                  </Button>
                )}
              </div>
            </div>
          </>
        ) : tab === "registry" ? (
          <RegistrySettingsPanel
            apiFetch={apiFetch}
            toast={toast}
            item={registryItem}
            form={registryForm}
            onChange={setRegistryForm}
            dirty={registryDirty}
            locked={locked}
            testing={testing}
            saving={saving}
            hasCloudBinding={hasCloudBinding}
            cloudBinding={binding}
            onTest={() => void handleTest("registry")}
            onSave={() => void handleSave("registry")}
            onRequestReset={() => setResetTarget("registry")}
            onGoCloudTab={hasCloudBinding ? () => changeTab("cloud") : undefined}
          />
        ) : tab === "observability" ? (
          <>
            <div className="p-6">
              <div className="grid gap-4 sm:grid-cols-2">
                <div className={!hasFullObsStack ? "sm:col-span-2 max-w-xl" : undefined}>
                  <Field label={t("Prometheus 地址")} htmlFor="obs-prom">
                    <Input
                      id="obs-prom"
                      value={obsForm.prometheusURL || ""}
                      disabled={locked}
                      placeholder={
                        isLite
                          ? t("留空使用内置 7 天时序，如 http://prometheus:9090")
                          : "http://prometheus:9090"
                      }
                      className="font-mono"
                      onChange={(e) => setObsForm((prev) => ({ ...prev, prometheusURL: e.target.value }))}
                    />
                  </Field>
                </div>
                {hasFullObsStack && (
                  <>
                    <Field label={t("VictoriaLogs 地址")} htmlFor="obs-vlogs">
                      <Input
                        id="obs-vlogs"
                        value={obsForm.victoriaLogsURL || ""}
                        disabled={locked}
                        placeholder="http://victoria-logs:9428"
                        className="font-mono"
                        onChange={(e) => setObsForm((prev) => ({ ...prev, victoriaLogsURL: e.target.value }))}
                      />
                    </Field>
                    <Field label={t("Alertmanager 地址")} htmlFor="obs-am">
                      <Input
                        id="obs-am"
                        value={obsForm.alertmanagerURL || ""}
                        disabled={locked}
                        placeholder="http://alertmanager:9093"
                        className="font-mono"
                        onChange={(e) => setObsForm((prev) => ({ ...prev, alertmanagerURL: e.target.value }))}
                      />
                    </Field>
                    <Field label={t("API 审计级别")} htmlFor="obs-audit">
                      <Select
                        id="obs-audit"
                        value={obsForm.auditLevel || "RequestResponse"}
                        disabled={locked}
                        onChange={(e) => setObsForm((prev) => ({ ...prev, auditLevel: e.target.value }))}
                      >
                        {AUDIT_LEVEL_OPTIONS.map((opt) => (
                          <option key={opt.value} value={opt.value}>
                            {opt.label}
                          </option>
                        ))}
                      </Select>
                    </Field>
                  </>
                )}
              </div>
            </div>

            <div className="mt-auto flex flex-wrap items-center justify-between gap-3 border-t border-[#EEF0F7] px-6 py-4">
              <div>
                {obsItem?.source === "database" && !locked && (
                  <Button variant="ghost" size="sm" onClick={() => setResetTarget("observability")}>
                    {t("恢复默认")}
                  </Button>
                )}
              </div>
              <div className="flex items-center gap-2">
                <Button variant="secondary" loading={testing} onClick={() => void handleTest("observability")}>
                  {t("测试连接")}
                </Button>
                {!locked && (
                  <Button
                    variant="primary"
                    loading={saving}
                    disabled={!obsDirty || saving}
                    onClick={() => void handleSave("observability")}
                  >
                    {t("保存配置")}
                  </Button>
                )}
              </div>
            </div>
          </>
        ) : tab === "mail" ? (
          <MailSettingsPanel
            item={mailItem}
            form={mailForm}
            onChange={setMailForm}
            dirty={mailDirty}
            locked={locked}
            isLite={isLite}
            testing={testing}
            saving={saving}
            onTest={() => void handleTest("mail")}
            onSave={() => void handleSave("mail")}
            onRequestReset={() => setResetTarget("mail")}
          />
        ) : tab === "about" ? (
          <AboutReleasePanel
            releaseInfo={releaseInfo}
            onCheckUpdate={async () => {
              const latest = await refreshReleaseInfo(true);
              if (!latest) {
                toast("error", t("检查更新失败，请稍后重试"));
              } else if (latest.hasUpdate) {
                toast("info", tf("发现新版本 v{version}", { version: latest.latestVersion }));
              } else {
                toast("success", tf("当前 v{version} 已是最新版本", { version: latest.currentVersion }));
              }
            }}
          />
        ) : isAuthorizingFlow && binding ? (
          <div className="flex flex-1 flex-col items-center justify-center px-6 py-12 text-center">
            {binding.status?.expiresAt && (
              <div className="mb-3">
                <Badge tone="warning">
                  {tf("剩余 {countdown}", {
                    countdown: formatCountdown(binding.status.expiresAt, nowMs),
                  })}
                </Badge>
              </div>
            )}
            <div className="text-xs text-[#8A90A6]">{t("一次性设备确认码")}</div>
            {binding.status?.userCode ? (
              <div className="mt-3 flex items-center justify-center gap-3">
                <span className="font-mono text-3xl font-semibold tracking-[0.22em] text-[#14161F] sm:text-4xl">
                  {binding.status.userCode}
                </span>
                <CopyButton text={binding.status.userCode} label={t("复制设备码")} />
              </div>
            ) : (
              <div className="mt-3 inline-flex items-center gap-2 text-sm text-[#5B6075]">
                <Loader2 className="h-4 w-4 animate-spin text-[var(--gp-accent)]" />
                {t("正在获取设备授权码…")}
              </div>
            )}
            <Mono className="mt-2 text-xs text-[#8A90A6]">{binding.spec.cloudUrl}</Mono>
            {!binding.status?.userCode && binding.status?.message && (
              <p className="mt-3 max-w-md text-xs text-[#B42318]">{binding.status.message}</p>
            )}
            <div className="mt-6 flex flex-wrap items-center justify-center gap-2.5">
              {verifyURL && (
                <a
                  href={verifyURL}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex h-9 items-center justify-center gap-1.5 rounded-lg bg-[var(--gp-accent)] px-4 text-sm font-medium text-white shadow-[0_10px_24px_-12px_rgba(20,22,31,0.35)] transition hover:bg-[var(--gp-accent-hover)]"
                >
                  {t("前往 Cloud 确认")}
                  <ArrowUpRight className="h-4 w-4" />
                </a>
              )}
              <Button variant="secondary" onClick={() => setDisconnectOpen(true)}>
                {t("取消授权")}
              </Button>
            </div>
          </div>
        ) : isConnectedFlow && binding ? (
          <>
            {phase === "Degraded" && binding.status?.message && (
              <div className="flex items-start gap-2.5 border-b border-[#F5D08A] bg-[#FFFBEB]/85 px-6 py-3 text-xs text-[#92400E]">
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                <span>{binding.status.message}</span>
              </div>
            )}
            <dl className="grid grid-cols-2 gap-4 border-b border-[#EEF0F7] px-6 py-4 sm:grid-cols-4">
              <DetailCell label={t("边缘节点")} value={<Mono>{binding.status?.edgeNodeName || binding.spec.deviceName || "—"}</Mono>} />
              <DetailCell label={t("绑定账号")} value={binding.status?.username || "—"} />
              <DetailCell label={t("所属工作区")} value={<Mono>{binding.status?.tenant || "—"}</Mono>} />
              <DetailCell label={t("最近心跳")} value={formatDateTime(binding.status?.lastHeartbeatAt, locale)} />
            </dl>

            <div className="divide-y divide-[#EEF0F7]">
              <CapabilityRow
                title={t("联机大厅发布")}
                description={t("展示本机房间至 Cloud 联机大厅")}
                checked={Boolean(binding.spec.allowLobby)}
                disabled={patchingField !== null}
                onChange={(next) => void handleToggleCloudCap("allowLobby", next)}
              />
              <CapabilityRow
                title={t("公网穿透中继")}
                description={t("免路由器端口映射分配公网地址")}
                checked={Boolean(binding.spec.allowRelay)}
                disabled={patchingField !== null}
                onChange={(next) => void handleToggleCloudCap("allowRelay", next)}
              />
              <CapabilityRow
                title={t("云端远程托管")}
                description={t("允许云端远程启停与备份")}
                checked={Boolean(binding.spec.allowRemoteControl)}
                disabled={patchingField !== null}
                onChange={(next) => void handleToggleCloudCap("allowRemoteControl", next)}
              />
            </div>

            <div className="mt-auto flex flex-wrap items-center justify-between gap-4 border-t border-[#EEF0F7] px-6 py-4">
              <div>
                <div className="text-sm font-medium text-[#B42318]">{t("断开云端连接")}</div>
                <div className="mt-0.5 text-xs text-[#8A90A6]">{t("断开后停止心跳与反向隧道，本地服务照常运行。")}</div>
              </div>
              <Button variant="danger" onClick={() => setDisconnectOpen(true)}>
                {t("断开连接")}
              </Button>
            </div>
          </>
        ) : (
          <form onSubmit={handleConnectCloud} className="flex flex-1 flex-col">
            {phase === "Disconnected" && binding?.status?.message && (
              <div className="flex items-start gap-2.5 border-b border-[#F3D1D1] bg-[#FEF3F2]/85 px-6 py-3 text-xs text-[#B42318]">
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                <span>{binding.status.message}</span>
              </div>
            )}
            <div className="border-b border-[#EEF0F7] p-6">
              <div className="max-w-md">
                <Field
                  label={t("边缘设备名称")}
                  htmlFor="cloud-device"
                  hint={t("用于标识这台服务器在 GamePanel Cloud 中显示的名称")}
                >
                  <Input
                    id="cloud-device"
                    value={deviceName}
                    onChange={(e) => setDeviceName(e.target.value)}
                    placeholder="gamepanel-lite"
                  />
                </Field>
              </div>
            </div>

            <div className="divide-y divide-[#EEF0F7]">
              <CapabilityRow
                title={t("联机大厅发布")}
                description={t("展示本机房间至 Cloud 联机大厅")}
                checked={allowLobby}
                onChange={setAllowLobby}
              />
              <CapabilityRow
                title={t("公网穿透中继")}
                description={t("免路由器端口映射分配公网地址")}
                checked={allowRelay}
                onChange={setAllowRelay}
              />
              <CapabilityRow
                title={t("云端远程托管")}
                description={t("允许云端远程启停与备份")}
                checked={allowRemoteControl}
                onChange={setAllowRemoteControl}
              />
            </div>

            <div className="mt-auto flex items-center justify-end border-t border-[#EEF0F7] px-6 py-4">
              <Button type="submit" variant="primary" loading={connectingCloud}>
                {t("连接云端")}
              </Button>
            </div>
          </form>
        )}
      </Card>

      <ConfirmDialog
        open={resetTarget !== null}
        title={t("恢复默认配置")}
        body={t("确认删除当前界面保存的覆盖配置？删除后将立即切回环境变量或默认配置。")}
        confirmLabel={t("确认恢复")}
        danger
        loading={saving}
        onClose={() => setResetTarget(null)}
        onConfirm={() => void handleReset()}
      />

      <ConfirmDialog
        open={disconnectOpen}
        title={isAuthorizingFlow ? t("取消当前设备授权？") : t("断开与 GamePanel Cloud 的连接？")}
        body={
          isAuthorizingFlow
            ? t("将作废本次待确认的设备码，不会影响本地服务器。")
            : t("断开后立即停止向 Cloud 上报心跳并关闭反向隧道，本机账号与服务器不受影响。")
        }
        confirmLabel={isAuthorizingFlow ? t("取消授权") : t("确认断开")}
        danger
        loading={disconnecting}
        onConfirm={() => void handleDisconnectCloud()}
        onClose={() => setDisconnectOpen(false)}
      />
    </div>
  );
}

function SettingInfoRow({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-1 px-6 py-4 sm:flex-row sm:items-center sm:gap-6">
      <dt className="w-36 shrink-0 text-[13px] text-[#8A90A6]">{label}</dt>
      <dd className="min-w-0 flex-1 text-sm text-[#14161F]">{value}</dd>
    </div>
  );
}

function DetailCell({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className="text-xs text-[#8A90A6]">{label}</dt>
      <dd className="mt-1 truncate text-sm font-medium text-[#14161F]">{value}</dd>
    </div>
  );
}

function CapabilityRow({
  title,
  description,
  checked,
  disabled,
  onChange,
}: {
  title: string;
  description: string;
  checked: boolean;
  disabled?: boolean;
  onChange: (next: boolean) => void;
}) {
  return (
    <div className="flex items-center justify-between gap-4 px-6 py-3.5">
      <div className="flex flex-wrap items-baseline gap-x-2.5 gap-y-0.5">
        <span className="text-sm font-medium text-[#14161F]">{title}</span>
        <span className="text-xs text-[#8A90A6]">{description}</span>
      </div>
      <Switch checked={checked} disabled={disabled} label={title} onChange={onChange} />
    </div>
  );
}
