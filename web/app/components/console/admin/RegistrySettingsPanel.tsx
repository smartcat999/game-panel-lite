"use client";

import { useCallback, useEffect, useState } from "react";
import { KeyRound, Plus, Trash2 } from "lucide-react";
import {
  Badge,
  Button,
  ConfirmDialog,
  CopyButton,
  Field,
  Input,
  Modal,
  Mono,
  Segmented,
  Select,
} from "../ui";
import type {
  CloudBinding,
  KubeList,
  PlatformSettingItem,
  RegistrySettingSpec,
  RegistryTokenItem,
  RegistryTokenScope,
} from "../../../console/lib/types";
import { relativeTime } from "../../../console/lib/format";
import { errorMessage } from "../../../console/lib/session";
import { useWebI18n } from "../../../lib/i18n";

const TOKENS_API = "/apis/registry.gamepanel.io/v1/tokens";

const SCOPE_LABELS: Record<RegistryTokenScope, string> = {
  pull: "只读拉取",
  push: "读写推送",
  admin: "完全管理",
};

interface Props {
  apiFetch: (input: string, init?: RequestInit) => Promise<Response>;
  toast: (tone: "success" | "error" | "info", msg: string) => void;
  item: PlatformSettingItem | null;
  form: RegistrySettingSpec;
  onChange: (updater: (prev: RegistrySettingSpec) => RegistrySettingSpec) => void;
  dirty: boolean;
  locked: boolean;
  testing: boolean;
  saving: boolean;
  hasCloudBinding: boolean;
  cloudBinding: CloudBinding | null;
  onTest: () => void;
  onSave: () => void;
  onRequestReset: () => void;
  onGoCloudTab?: () => void;
}

export function RegistrySettingsPanel({
  apiFetch,
  toast,
  item,
  form,
  onChange,
  dirty,
  locked,
  testing,
  saving,
  hasCloudBinding,
  cloudBinding,
  onTest,
  onSave,
  onRequestReset,
  onGoCloudTab,
}: Props) {
  const { t, tf } = useWebI18n();
  const mode = form.mode === "external" ? "external" : "embedded";
  const authMode = form.authMode || "none";
  const isExternal = mode === "external";

  const [tokens, setTokens] = useState<RegistryTokenItem[]>([]);
  const [tokensLoading, setTokensLoading] = useState(false);
  const [createOpen, setCreateOpen] = useState(false);
  const [creating, setCreating] = useState(false);
  const [createdToken, setCreatedToken] = useState<RegistryTokenItem | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<RegistryTokenItem | null>(null);
  const [mutatingToken, setMutatingToken] = useState<string | null>(null);

  const [newName, setNewName] = useState("");
  const [newScope, setNewScope] = useState<RegistryTokenScope>("pull");
  const [newRepos, setNewRepos] = useState("");
  const [newPullThrough, setNewPullThrough] = useState<"inherit" | "allow" | "cacheOnly">("inherit");
  const [newExpireDays, setNewExpireDays] = useState<"never" | "30" | "90" | "365">("never");

  const loadTokens = useCallback(async () => {
    setTokensLoading(true);
    try {
      const resp = await apiFetch(TOKENS_API);
      if (resp.ok) {
        const data = (await resp.json()) as KubeList<RegistryTokenItem>;
        setTokens(data.items || []);
      }
    } finally {
      setTokensLoading(false);
    }
  }, [apiFetch]);

  useEffect(() => {
    if (!isExternal) {
      void loadTokens();
    }
  }, [isExternal, loadTokens]);

  const submitCreateToken = async () => {
    const displayName = newName.trim();
    if (!displayName) {
      toast("error", t("请填写令牌名称"));
      return;
    }
    setCreating(true);
    try {
      const repos = newRepos
        .split(/[,\n]/)
        .map((s) => s.trim())
        .filter(Boolean);
      const allowPullThrough =
        newPullThrough === "inherit" ? null : newPullThrough === "allow";
      let expiresAt: string | undefined;
      if (newExpireDays !== "never") {
        const days = Number(newExpireDays);
        expiresAt = new Date(Date.now() + days * 24 * 3600 * 1000).toISOString();
      }
      const resp = await apiFetch(TOKENS_API, {
        method: "POST",
        body: JSON.stringify({
          displayName,
          scopes: [newScope],
          repositories: repos,
          allowPullThrough,
          expiresAt,
        }),
      });
      if (!resp.ok) {
        toast("error", await errorMessage(resp, t("创建令牌失败")));
        return;
      }
      const created = (await resp.json()) as RegistryTokenItem;
      setCreateOpen(false);
      setNewName("");
      setNewScope("pull");
      setNewRepos("");
      setNewPullThrough("inherit");
      setNewExpireDays("never");
      setCreatedToken(created);
      await loadTokens();
    } finally {
      setCreating(false);
    }
  };

  const handleToggleTokenDisabled = async (tok: RegistryTokenItem) => {
    setMutatingToken(tok.metadata.name);
    try {
      const resp = await apiFetch(`${TOKENS_API}/${encodeURIComponent(tok.metadata.name)}`, {
        method: "PATCH",
        body: JSON.stringify({ disabled: !tok.disabled }),
      });
      if (!resp.ok) {
        toast("error", await errorMessage(resp, t("更新令牌状态失败")));
        return;
      }
      toast("success", tok.disabled ? t("令牌已启用") : t("令牌已停用"));
      await loadTokens();
    } finally {
      setMutatingToken(null);
    }
  };

  const handleDeleteToken = async () => {
    if (!deleteTarget) return;
    setMutatingToken(deleteTarget.metadata.name);
    try {
      const resp = await apiFetch(`${TOKENS_API}/${encodeURIComponent(deleteTarget.metadata.name)}`, {
        method: "DELETE",
      });
      if (!resp.ok && resp.status !== 404) {
        toast("error", await errorMessage(resp, t("删除令牌失败")));
        return;
      }
      setDeleteTarget(null);
      toast("success", t("访问令牌已吊销"));
      await loadTokens();
    } finally {
      setMutatingToken(null);
    }
  };

  const cloudConnected =
    cloudBinding?.status?.phase === "Connected" || cloudBinding?.status?.phase === "Degraded";

  const authModeItems: Array<{ value: string; label: string }> = [
    { value: "none", label: t("公开免认证") },
    { value: "token", label: t("访问令牌") },
    ...(hasCloudBinding ? [{ value: "cloudBinding", label: t("复用云端连接") }] : []),
  ];

  return (
    <>
      <div className="flex min-h-[60px] flex-wrap items-center justify-between gap-3 border-b border-[#EEF0F7] px-6 py-3.5">
        <span className="shrink-0 text-sm font-medium text-[#14161F]">{t("镜像站模式")}</span>
        <Segmented
          size="sm"
          label={t("镜像站模式")}
          value={mode}
          onChange={(next) => {
            if (locked) return;
            onChange((prev) => ({
              ...prev,
              mode: next,
              authMode:
                next === "external"
                  ? prev.authMode || (hasCloudBinding && cloudConnected ? "cloudBinding" : "token")
                  : "none",
            }));
          }}
          items={[
            { value: "embedded", label: t("内置本地") },
            { value: "external", label: t("外部镜像站") },
          ]}
        />
      </div>

      {!isExternal ? (
        <div className="divide-y divide-[#EEF0F7]">
          <div className="space-y-4 p-6">
            <div className="text-sm font-medium text-[#14161F]">{t("对外访问策略")}</div>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label={t("匿名访问")} htmlFor="reg-anon-policy">
                <Select
                  id="reg-anon-policy"
                  disabled={locked}
                  value={form.anonymousAccess || "disabled"}
                  onChange={(e) =>
                    onChange((prev) => ({ ...prev, anonymousAccess: e.target.value }))
                  }
                >
                  <option value="disabled">{t("关闭（仅认证访问）")}</option>
                  <option value="catalogOnly">{t("仅公开目录与缩略图（不含大文件）")}</option>
                  <option value="cacheOnly">{t("仅允许拉取已缓存资源")}</option>
                  <option value="pullThrough">{t("允许按需回源拉取")}</option>
                </Select>
              </Field>
              <Field label={t("认证客户端回源")} htmlFor="reg-auth-pt">
                <Select
                  id="reg-auth-pt"
                  disabled={locked}
                  value={form.authenticatedPullThrough || "enabled"}
                  onChange={(e) =>
                    onChange((prev) => ({ ...prev, authenticatedPullThrough: e.target.value }))
                  }
                >
                  <option value="enabled">{t("允许按需回源拉取")}</option>
                  <option value="cacheOnly">{t("仅允许拉取已缓存资源")}</option>
                </Select>
              </Field>
            </div>
          </div>

          <div className="px-6 pt-5 pb-2">
            <div className="mb-3 flex items-center justify-between gap-3">
              <span className="text-sm font-medium text-[#14161F]">{t("访问令牌")}</span>
              <Button
                variant="secondary"
                size="sm"
                icon={<Plus className="h-3.5 w-3.5" />}
                onClick={() => setCreateOpen(true)}
              >
                {t("新建令牌")}
              </Button>
            </div>

            {tokensLoading && tokens.length === 0 ? (
              <div className="py-6 text-center text-xs text-[#8A90A6]">{t("正在加载令牌列表...")}</div>
            ) : tokens.length === 0 ? (
              <div className="flex items-center gap-2 py-5 text-xs text-[#8A90A6]">
                <KeyRound className="h-4 w-4 shrink-0 text-[#8A90A6]" />
                <span>{t("暂无访问令牌，可为其他节点或客户端签发只读/推送令牌")}</span>
              </div>
            ) : (
              <div className="-mx-6 divide-y divide-[#EEF0F7] border-t border-[#EEF0F7]">
                {tokens.map((tok) => {
                  const primaryScope = tok.scopes?.[0] || "pull";
                  const ptText =
                    tok.allowPullThrough === true
                      ? t("允许回源")
                      : tok.allowPullThrough === false
                        ? t("仅已缓存")
                        : t("跟随全局");
                  const busy = mutatingToken === tok.metadata.name;
                  return (
                    <div
                      key={tok.metadata.name}
                      className="flex flex-wrap items-center justify-between gap-3 px-6 py-3.5"
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="truncate text-sm font-medium text-[#14161F]">
                            {tok.displayName || tok.metadata.name}
                          </span>
                          <Badge tone={tok.disabled ? "neutral" : "success"}>
                            {tok.disabled ? t("已停用") : t("启用中")}
                          </Badge>
                        </div>
                        <div className="mt-1 flex flex-wrap items-center gap-x-2 text-xs text-[#8A90A6]">
                          <Mono className="text-[11px]">{tok.tokenPrefix}…</Mono>
                          <span>·</span>
                          <span>
                            {SCOPE_LABELS[primaryScope] ? t(SCOPE_LABELS[primaryScope]) : primaryScope}
                          </span>
                          <span>·</span>
                          <span>{ptText}</span>
                          {tok.repositories && tok.repositories.length > 0 && (
                            <>
                              <span>·</span>
                              <span className="truncate">
                                {tf("仓库 {repos}", { repos: tok.repositories.join(", ") })}
                              </span>
                            </>
                          )}
                          <span>·</span>
                          <span>
                            {tok.lastUsedAt
                              ? tf("最近使用 {time}", { time: relativeTime(tok.lastUsedAt) })
                              : t("尚未使用")}
                          </span>
                        </div>
                      </div>
                      <div className="flex shrink-0 items-center gap-2">
                        <Button
                          variant="ghost"
                          size="sm"
                          loading={busy}
                          onClick={() => void handleToggleTokenDisabled(tok)}
                        >
                          {tok.disabled ? t("启用") : t("停用")}
                        </Button>
                        <Button
                          variant="ghost"
                          size="sm"
                          disabled={busy}
                          icon={<Trash2 className="h-3.5 w-3.5 text-[#B42318]" />}
                          onClick={() => setDeleteTarget(tok)}
                        >
                          {t("删除")}
                        </Button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      ) : (
        <div className="space-y-5 p-6">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <span className="text-[13px] font-medium text-[#14161F]">{t("认证方式")}</span>
            <Segmented
              size="sm"
              label={t("外部镜像站认证方式")}
              value={authMode}
              onChange={(next) => {
                if (locked) return;
                onChange((prev) => ({ ...prev, authMode: next }));
              }}
              items={authModeItems}
            />
          </div>

          {authMode === "cloudBinding" ? (
            <dl className="divide-y divide-[#EEF0F7] rounded-xl bg-[#F7F8FC] px-4">
              <div className="flex items-center justify-between gap-4 py-3 text-sm">
                <dt className="text-[#5B6075]">{t("云端地址")}</dt>
                <dd>
                  <Mono className="text-[13px] text-[#14161F]">
                    {cloudBinding?.spec.cloudUrl || t("尚未连接")}
                  </Mono>
                </dd>
              </div>
              <div className="flex items-center justify-between gap-4 py-3 text-sm">
                <dt className="text-[#5B6075]">{t("授权状态")}</dt>
                <dd className="flex items-center gap-2">
                  <Badge tone={cloudConnected ? "success" : "warning"}>
                    {cloudConnected ? t("已就绪") : t("未连接")}
                  </Badge>
                  {!cloudConnected && onGoCloudTab && (
                    <Button variant="ghost" size="sm" onClick={onGoCloudTab}>
                      {t("前往云端连接")}
                    </Button>
                  )}
                </dd>
              </div>
            </dl>
          ) : (
            <div className="grid gap-4 sm:grid-cols-2">
              <div className={authMode === "none" ? "sm:col-span-2 max-w-xl" : undefined}>
                <Field label={t("镜像站地址")} htmlFor="reg-ext-endpoint">
                  <Input
                    id="reg-ext-endpoint"
                    value={form.endpoint || ""}
                    disabled={locked}
                    placeholder="https://registry.example.com"
                    className="font-mono"
                    onChange={(e) =>
                      onChange((prev) => ({ ...prev, endpoint: e.target.value }))
                    }
                  />
                </Field>
              </div>
              {authMode === "token" && (
                <Field label={t("访问令牌")} htmlFor="reg-ext-token">
                  <Input
                    id="reg-ext-token"
                    type="password"
                    value={form.token || ""}
                    disabled={locked}
                    placeholder={
                      form.tokenConfigured
                        ? tf("已配置（{hint}），留空保持不变", {
                            hint: form.tokenHint || "****",
                          })
                        : "gpr_..."
                    }
                    className="font-mono"
                    onChange={(e) =>
                      onChange((prev) => ({ ...prev, token: e.target.value }))
                    }
                  />
                </Field>
              )}
            </div>
          )}
        </div>
      )}

      <div className="mt-auto flex flex-wrap items-center justify-between gap-3 border-t border-[#EEF0F7] px-6 py-4">
        <div className="flex items-center gap-3">
          {item?.source === "database" && !locked && (
            <Button variant="ghost" size="sm" onClick={onRequestReset}>
              {t("恢复默认")}
            </Button>
          )}
          {dirty && !locked && (
            <span className="text-xs text-[#B54708]">{t("有未保存的更改")}</span>
          )}
        </div>
        <div className="flex items-center gap-2">
          {isExternal && (
            <Button variant="secondary" loading={testing} onClick={onTest}>
              {t("测试连接")}
            </Button>
          )}
          {!locked && (
            <Button
              variant="primary"
              loading={saving}
              disabled={!dirty || saving}
              onClick={onSave}
            >
              {t("保存配置")}
            </Button>
          )}
        </div>
      </div>

      <Modal
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        title={t("新建访问令牌")}
        width="max-w-md"
        footer={
          <>
            <Button variant="ghost" onClick={() => setCreateOpen(false)}>
              {t("取消")}
            </Button>
            <Button variant="primary" loading={creating} onClick={() => void submitCreateToken()}>
              {t("创建")}
            </Button>
          </>
        }
      >
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            void submitCreateToken();
          }}
        >
          <Field label={t("令牌名称")} htmlFor="tok-name">
            <Input
              id="tok-name"
              value={newName}
              placeholder={t("例如：客厅 Lite 节点")}
              onChange={(e) => setNewName(e.target.value)}
            />
          </Field>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label={t("访问权限")} htmlFor="tok-scope">
              <Select
                id="tok-scope"
                value={newScope}
                onChange={(e) => setNewScope(e.target.value as RegistryTokenScope)}
              >
                <option value="pull">{t("只读拉取")}</option>
                <option value="push">{t("读写推送")}</option>
                <option value="admin">{t("完全管理")}</option>
              </Select>
            </Field>
            <Field label={t("回源拉取策略")} htmlFor="tok-pt">
              <Select
                id="tok-pt"
                value={newPullThrough}
                onChange={(e) =>
                  setNewPullThrough(e.target.value as "inherit" | "allow" | "cacheOnly")
                }
              >
                <option value="inherit">{t("跟随全局策略")}</option>
                <option value="allow">{t("允许按需回源")}</option>
                <option value="cacheOnly">{t("仅已缓存资源")}</option>
              </Select>
            </Field>
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label={t("限定仓库（可选）")} htmlFor="tok-repos">
              <Input
                id="tok-repos"
                value={newRepos}
                placeholder={t("留空不限，如 palworld-*")}
                className="font-mono"
                onChange={(e) => setNewRepos(e.target.value)}
              />
            </Field>
            <Field label={t("有效期")} htmlFor="tok-expire">
              <Select
                id="tok-expire"
                value={newExpireDays}
                onChange={(e) =>
                  setNewExpireDays(e.target.value as "never" | "30" | "90" | "365")
                }
              >
                <option value="never">{t("永不过期")}</option>
                <option value="30">{t("30 天")}</option>
                <option value="90">{t("90 天")}</option>
                <option value="365">{t("365 天")}</option>
              </Select>
            </Field>
          </div>
        </form>
      </Modal>

      <Modal
        open={Boolean(createdToken)}
        onClose={() => setCreatedToken(null)}
        title={t("访问令牌已创建")}
        width="max-w-lg"
        footer={
          <Button variant="primary" onClick={() => setCreatedToken(null)}>
            {t("我已保存")}
          </Button>
        }
      >
        {createdToken && (
          <div className="space-y-4">
            <p className="text-sm text-[#5B6075]">
              {t("请立即复制并保存此令牌，关闭弹窗后将无法再次查看完整内容。")}
            </p>
            <div className="flex items-center justify-between gap-3 rounded-xl border border-[#E3E6F2] bg-[#F7F8FC] px-3.5 py-3">
              <Mono className="min-w-0 break-all text-xs text-[#14161F]">
                {createdToken.token || ""}
              </Mono>
              <CopyButton text={createdToken.token || ""} label={t("复制令牌")} />
            </div>
          </div>
        )}
      </Modal>

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title={t("删除访问令牌")}
        body={tf("确定吊销令牌「{name}」？使用该令牌的外部节点将立即失去访问权限。", {
          name: deleteTarget?.displayName || deleteTarget?.metadata.name || "",
        })}
        confirmLabel={t("确认删除")}
        danger
        loading={Boolean(deleteTarget && mutatingToken === deleteTarget.metadata.name)}
        onClose={() => setDeleteTarget(null)}
        onConfirm={() => void handleDeleteToken()}
      />
    </>
  );
}
