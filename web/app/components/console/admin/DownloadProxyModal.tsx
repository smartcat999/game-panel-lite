"use client";

import { FormEvent, useEffect, useState } from "react";
import { useConsole } from "../../../console/ConsoleProvider";
import { errorMessage } from "../../../console/lib/session";
import type { KubeList, RegistryUpstream, Tenant } from "../../../console/lib/types";
import { Button, Field, Input, Modal, Switch } from "../ui";
import { useWebI18n } from "../../../lib/i18n";

const AUTO_PREWARM_ANNOTATION = "core.gamepanel.io/auto-prewarm-defaults";

interface UpstreamProbeCheck {
  name: string;
  url: string;
  ok: boolean;
  statusCode?: number;
  latencyMs?: number;
  error?: string;
}

interface UpstreamProbeResult {
  proxyURL?: string;
  ok: boolean;
  latencyMs?: number;
  message?: string;
  hint?: string;
  targets?: UpstreamProbeCheck[];
}

export function DownloadProxyModal({
  open,
  onClose,
  onSaved,
}: {
  open: boolean;
  onClose: () => void;
  onSaved?: () => void;
}) {
  const { apiFetch, toast, reload, capabilities } = useConsole();
  const { locale, t, tf } = useWebI18n();
  const hasPrewarm = Boolean(capabilities.features.prewarm);
  const [upstreams, setUpstreams] = useState<RegistryUpstream[]>([]);
  const [proxyURL, setProxyURL] = useState("");
  const [apiKey, setApiKey] = useState("");
  const [modioApiKey, setModioApiKey] = useState("");
  const [factorioAuth, setFactorioAuth] = useState("");
  const [autoPrewarm, setAutoPrewarm] = useState(false);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [probing, setProbing] = useState(false);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    setLoading(true);
    setApiKey("");
    setModioApiKey("");
    setFactorioAuth("");
    void (async () => {
      try {
        const [upRes, adminRes] = await Promise.all([
          apiFetch("/apis/registry.gamepanel.io/v1/upstreams?limit=200"),
          apiFetch("/apis/core.gamepanel.io/v1/tenants/admin"),
        ]);
        if (!upRes.ok) throw new Error(await errorMessage(upRes, t("加载代理设置失败")));
        const data = (await upRes.json()) as KubeList<RegistryUpstream>;
        let nextAuto = false;
        if (adminRes.ok) {
          const adminTenant = (await adminRes.json()) as Tenant;
          nextAuto =
            (adminTenant.metadata.annotations?.[AUTO_PREWARM_ANNOTATION] || "").toLowerCase() ===
            "true";
        }
        if (cancelled) return;
        const items = data.items || [];
        setUpstreams(items);
        const existingProxy = items.find((u) => u.proxyURL?.trim())?.proxyURL?.trim() || "";
        setProxyURL(existingProxy);
        setAutoPrewarm(nextAuto);
      } catch (e) {
        if (!cancelled) toast("error", e instanceof Error ? e.message : t("加载镜像设置失败"));
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [open, apiFetch, toast, t]);

  async function handleProbeProxy() {
    const trimmedProxy = proxyURL.trim();
    if (trimmedProxy && !/^(https?|socks5h?):\/\//i.test(trimmedProxy)) {
      toast("error", t("代理地址需以 http://、https:// 或 socks5:// 开头"));
      return;
    }
    setProbing(true);
    try {
      const targetName = upstreams[0]?.metadata.name || "_default";
      const res = await apiFetch(
        `/apis/registry.gamepanel.io/v1/upstreams/${encodeURIComponent(targetName)}/probe`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ proxyURL: trimmedProxy }),
        },
      );
      if (!res.ok) {
        throw new Error(await errorMessage(res, t("代理连通性测试失败")));
      }
      const data = (await res.json()) as UpstreamProbeResult;
      if (data.ok) {
        const latencyPart = data.latencyMs ? ` · ${data.latencyMs}ms` : "";
        toast("success", `${data.message || t("连接正常")}${latencyPart}`);
      } else {
        const failedNames = (data.targets || [])
          .filter((item) => !item.ok)
          .map((item) => item.name)
          .join(locale === "en" ? ", " : "、");
        const base = failedNames
          ? tf("{message}（{targets} 不可达）", { message: data.message || t("连接异常"), targets: failedNames })
          : data.message || t("代理连通性测试失败");
        toast("error", data.hint ? `${base}: ${data.hint}` : base);
      }
    } catch (err) {
      toast("error", err instanceof Error ? err.message : t("代理连通性测试失败"));
    } finally {
      setProbing(false);
    }
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    const trimmedProxy = proxyURL.trim();
    if (trimmedProxy && !/^(https?|socks5h?):\/\//i.test(trimmedProxy)) {
      toast("error", t("代理地址需以 http://、https:// 或 socks5:// 开头"));
      return;
    }
    setSaving(true);
    try {
      const trimmedKey = apiKey.trim();
      const trimmedModIO = modioApiKey.trim();
      const trimmedFactorio = factorioAuth.trim();
      await Promise.all(
        upstreams.map(async (u) => {
          const patch: Record<string, unknown> = { proxyURL: trimmedProxy };
          if (u.provider === "steam" && trimmedKey) {
            patch.apiKey = trimmedKey;
          } else if (u.provider === "modio" && trimmedModIO) {
            patch.apiKey = trimmedModIO;
          } else if (u.provider === "factoriomods" && trimmedFactorio) {
            patch.apiKey = trimmedFactorio;
          }
          const res = await apiFetch(
            `/apis/registry.gamepanel.io/v1/upstreams/${encodeURIComponent(u.metadata.name)}`,
            {
              method: "PATCH",
              headers: { "Content-Type": "application/merge-patch+json" },
              body: JSON.stringify(patch),
            },
          );
          if (!res.ok) throw new Error(await errorMessage(res, t("保存代理设置失败")));
        }),
      );
      const tenantRes = await apiFetch("/apis/core.gamepanel.io/v1/tenants/admin", {
        method: "PATCH",
        headers: { "Content-Type": "application/merge-patch+json" },
        body: JSON.stringify({
          metadata: {
            annotations: {
              [AUTO_PREWARM_ANNOTATION]: autoPrewarm ? "true" : "false",
            },
          },
        }),
      });
      if (!tenantRes.ok) {
        throw new Error(await errorMessage(tenantRes, t("保存自动预热开关失败")));
      }
      await reload();
      onSaved?.();
      toast("success", t("设置已保存"));
      onClose();
    } catch (err) {
      toast("error", err instanceof Error ? err.message : t("保存设置失败"));
    } finally {
      setSaving(false);
    }
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={t("镜像设置")}
      description={
        hasPrewarm
          ? t("配置上游网络代理、Steam 密钥与节点自动预热")
          : t("配置上游网络代理与游戏模组源密钥")
      }
      footer={
        <>
          <Button type="button" variant="ghost" onClick={onClose}>
            {t("取消")}
          </Button>
          <Button type="submit" form="download-proxy-form" loading={saving} disabled={loading}>
            {t("保存")}
          </Button>
        </>
      }
    >
      <form id="download-proxy-form" onSubmit={(e) => void handleSubmit(e)} className="space-y-4">
        <Field label={t("网络代理（选填）")} htmlFor="dl-proxy-url">
          <div className="flex items-center gap-2">
            <Input
              id="dl-proxy-url"
              name="proxyURL"
              value={proxyURL}
              onChange={(e) => setProxyURL(e.target.value)}
              disabled={loading || probing}
              placeholder={t("http://host:port 或 socks5://host:port")}
              autoComplete="off"
              autoCorrect="off"
              autoCapitalize="none"
              spellCheck={false}
              className="min-w-0 flex-1"
            />
            <Button
              type="button"
              variant="secondary"
              loading={probing}
              disabled={loading || saving}
              onClick={() => void handleProbeProxy()}
              className="shrink-0"
            >
              {t("测试连接")}
            </Button>
          </div>
        </Field>
        <Field label={t("Steam API 密钥（选填）")} htmlFor="dl-steam-key">
          <Input
            id="dl-steam-key"
            name="apiKey"
            type="password"
            value={apiKey}
            onChange={(e) => setApiKey(e.target.value)}
            disabled={loading}
            placeholder={t("留空保持当前配置不变")}
            autoComplete="off"
            autoCorrect="off"
            autoCapitalize="none"
            spellCheck={false}
          />
        </Field>
        <Field label={t("mod.io API 密钥（选填）")} htmlFor="dl-modio-key">
          <Input
            id="dl-modio-key"
            name="modioApiKey"
            type="password"
            value={modioApiKey}
            onChange={(e) => setModioApiKey(e.target.value)}
            disabled={loading}
            placeholder={t("用于护核纪元等 mod.io 官方模组源，留空保持不变")}
            autoComplete="off"
            autoCorrect="off"
            autoCapitalize="none"
            spellCheck={false}
          />
        </Field>
        <Field label={t("Factorio Mod 门户凭据（选填）")} htmlFor="dl-factorio-auth">
          <Input
            id="dl-factorio-auth"
            name="factorioAuth"
            type="password"
            value={factorioAuth}
            onChange={(e) => setFactorioAuth(e.target.value)}
            disabled={loading}
            placeholder={t("格式：username:token，用于下载异星工厂官方 Mod，留空保持不变")}
            autoComplete="off"
            autoCorrect="off"
            autoCapitalize="none"
            spellCheck={false}
          />
        </Field>
        {hasPrewarm && (
          <div className="flex items-center justify-between gap-4 border-t border-[#EEF0F7] pt-4">
            <div className="min-w-0">
              <div className="text-[14px] font-medium text-[#14161F]">
                {t("节点自动预热")}
              </div>
              <p className="mt-0.5 text-xs text-[#5B6075]">
                {t("新节点接入或默认版本更新时，自动向节点同步默认游戏包与运行环境")}
              </p>
            </div>
            <Switch
              checked={autoPrewarm}
              onChange={setAutoPrewarm}
              disabled={loading}
              label={t("节点自动预热")}
            />
          </div>
        )}
      </form>
    </Modal>
  );
}
