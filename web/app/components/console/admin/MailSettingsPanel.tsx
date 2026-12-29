"use client";

import { Send } from "lucide-react";
import { Button, Field, Input, Segmented, Select, Switch } from "../ui";
import type { MailSettingSpec, PlatformSettingItem } from "../../../console/lib/types";
import { useWebI18n } from "../../../lib/i18n";

type MailProvider = "disabled" | "resend" | "smtp";

const PROVIDER_OPTIONS: Array<{ value: MailProvider; label: string }> = [
  { value: "disabled", label: "已关闭" },
  { value: "resend", label: "Resend (HTTP API)" },
  { value: "smtp", label: "标准 SMTP" },
];

const TLS_MODE_OPTIONS = [
  { value: "ssl", label: "SSL / TLS (465)" },
  { value: "starttls", label: "STARTTLS (587)" },
  { value: "none", label: "不加密 (25)" },
];

interface MailSettingsPanelProps {
  item: PlatformSettingItem | null;
  form: MailSettingSpec;
  onChange: (updater: (prev: MailSettingSpec) => MailSettingSpec) => void;
  dirty: boolean;
  locked: boolean;
  isLite: boolean;
  testing: boolean;
  saving: boolean;
  onTest: () => void;
  onSave: () => void;
  onRequestReset: () => void;
}

export function MailSettingsPanel({
  item,
  form,
  onChange,
  dirty,
  locked,
  isLite,
  testing,
  saving,
  onTest,
  onSave,
  onRequestReset,
}: MailSettingsPanelProps) {
  const { t, tf } = useWebI18n();
  const provider: MailProvider =
    form.provider === "resend" || form.provider === "smtp" ? form.provider : "disabled";

  const handleProviderChange = (next: MailProvider) => {
    if (locked) return;
    onChange((prev) => ({
      ...prev,
      provider: next,
      secret: "",
      resendEndpoint: prev.resendEndpoint || "https://api.resend.com/emails",
      smtpTLSMode: prev.smtpTLSMode || "starttls",
      smtpPort: prev.smtpPort || (prev.smtpTLSMode === "ssl" ? 465 : 587),
    }));
  };

  const handleTLSModeChange = (mode: string) => {
    onChange((prev) => {
      const autoPort = mode === "ssl" ? 465 : mode === "starttls" ? 587 : 25;
      const shouldUpdatePort = !prev.smtpPort || prev.smtpPort === 465 || prev.smtpPort === 587 || prev.smtpPort === 25;
      return {
        ...prev,
        smtpTLSMode: mode,
        smtpPort: shouldUpdatePort ? autoPort : prev.smtpPort,
      };
    });
  };

  return (
    <>
      <div className="flex min-h-[60px] flex-wrap items-center justify-between gap-3 border-b border-[#EEF0F7] px-6 py-3.5">
        <div>
          <span className="text-sm font-medium text-[#14161F]">{t("邮件发信通道")}</span>
          <span className="ml-2.5 text-xs text-[#8A90A6]">{t("用于注册验证码与找回密码")}</span>
        </div>
        <Segmented
          size="sm"
          label={t("邮件发信通道")}
          value={provider}
          onChange={(next) => handleProviderChange(next as MailProvider)}
          items={PROVIDER_OPTIONS.map((opt) => ({ ...opt, label: t(opt.label), disabled: locked }))}
        />
      </div>

      {provider === "disabled" ? (
        <div className="px-6 py-8 text-sm text-[#5B6075]">
          <p className="font-medium text-[#14161F]">{t("未启用邮件服务")}</p>
          <p className="mt-1 text-xs leading-relaxed text-[#8A90A6]">
            {isLite
              ? t("未配置邮件服务时，忘记密码可通过宿主机命令 gamepanel-lite reset-password 重置。配置 Resend 或 SMTP 后即可开启邮箱验证码找回密码。")
              : t("推荐填入 Resend API Key（HTTPS 出网，免开放 25/465/587 端口），配置后即刻开启邮箱验证码找回密码；如需开放注册，可在下方开启「允许公开自助注册」。")}
          </p>
        </div>
      ) : provider === "resend" ? (
        <div className="grid gap-4 p-6 sm:grid-cols-2">
          <Field label="Resend API Key" htmlFor="mail-resend-key">
            <Input
              id="mail-resend-key"
              type="password"
              value={form.secret || ""}
              disabled={locked}
              placeholder={
                form.secretConfigured
                  ? tf("已保存 ({hint})，留空保持不变", { hint: form.secretHint || "re_****" })
                  : "re_xxxxxxxxxxxxxxxxxxxxxxxxx"
              }
              className="font-mono"
              onChange={(e) => onChange((prev) => ({ ...prev, secret: e.target.value }))}
            />
          </Field>
          <Field label={t("发件人邮箱")} htmlFor="mail-from-email">
            <Input
              id="mail-from-email"
              type="email"
              value={form.fromEmail || ""}
              disabled={locked}
              placeholder="noreply@yourdomain.com"
              className="font-mono"
              onChange={(e) => onChange((prev) => ({ ...prev, fromEmail: e.target.value }))}
            />
          </Field>
          <Field label={t("发件人名称")} htmlFor="mail-from-name">
            <Input
              id="mail-from-name"
              value={form.fromName || ""}
              disabled={locked}
              placeholder="GamePanel"
              onChange={(e) => onChange((prev) => ({ ...prev, fromName: e.target.value }))}
            />
          </Field>
          <Field label={t("Resend 接口地址")} htmlFor="mail-resend-endpoint">
            <Input
              id="mail-resend-endpoint"
              value={form.resendEndpoint || ""}
              disabled={locked}
              placeholder="https://api.resend.com/emails"
              className="font-mono"
              onChange={(e) => onChange((prev) => ({ ...prev, resendEndpoint: e.target.value }))}
            />
          </Field>
        </div>
      ) : (
        <div className="grid gap-4 p-4 sm:grid-cols-2 sm:p-6">
          <Field label={t("SMTP 主机")} htmlFor="mail-smtp-host">
            <Input
              id="mail-smtp-host"
              value={form.smtpHost || ""}
              disabled={locked}
              placeholder="smtp.resend.com / smtp.qq.com"
              className="font-mono"
              onChange={(e) => onChange((prev) => ({ ...prev, smtpHost: e.target.value }))}
            />
          </Field>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <Field label={t("加密方式")} htmlFor="mail-smtp-tls">
              <Select
                id="mail-smtp-tls"
                value={form.smtpTLSMode || "starttls"}
                disabled={locked}
                onChange={(e) => handleTLSModeChange(e.target.value)}
              >
                {TLS_MODE_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {t(opt.label)}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label={t("端口")} htmlFor="mail-smtp-port">
              <Input
                id="mail-smtp-port"
                type="number"
                min={1}
                max={65535}
                value={form.smtpPort || 587}
                disabled={locked}
                className="font-mono"
                onChange={(e) =>
                  onChange((prev) => ({
                    ...prev,
                    smtpPort: Number.parseInt(e.target.value, 10) || 0,
                  }))
                }
              />
            </Field>
          </div>
          <Field label={t("SMTP 账号")} htmlFor="mail-smtp-user">
            <Input
              id="mail-smtp-user"
              value={form.smtpUsername || ""}
              disabled={locked}
              placeholder={t("resend 或发件邮箱账号")}
              className="font-mono"
              onChange={(e) => onChange((prev) => ({ ...prev, smtpUsername: e.target.value }))}
            />
          </Field>
          <Field label={t("SMTP 密码 / 授权码")} htmlFor="mail-smtp-pass">
            <Input
              id="mail-smtp-pass"
              type="password"
              value={form.secret || ""}
              disabled={locked}
              placeholder={
                form.secretConfigured
                  ? tf("已保存 ({hint})，留空保持不变", { hint: form.secretHint || "****" })
                  : t("输入 SMTP 密码或应用授权码")
              }
              className="font-mono"
              onChange={(e) => onChange((prev) => ({ ...prev, secret: e.target.value }))}
            />
          </Field>
          <Field label={t("发件人邮箱")} htmlFor="mail-smtp-from-email">
            <Input
              id="mail-smtp-from-email"
              type="email"
              value={form.fromEmail || ""}
              disabled={locked}
              placeholder="noreply@yourdomain.com"
              className="font-mono"
              onChange={(e) => onChange((prev) => ({ ...prev, fromEmail: e.target.value }))}
            />
          </Field>
          <Field label={t("发件人名称")} htmlFor="mail-smtp-from-name">
            <Input
              id="mail-smtp-from-name"
              value={form.fromName || ""}
              disabled={locked}
              placeholder="GamePanel"
              onChange={(e) => onChange((prev) => ({ ...prev, fromName: e.target.value }))}
            />
          </Field>
        </div>
      )}

      {!isLite && (
        <div className="flex items-center justify-between gap-4 border-t border-[#EEF0F7] px-6 py-4">
          <div className="flex flex-wrap items-baseline gap-x-2.5 gap-y-0.5">
            <span className="text-sm font-medium text-[#14161F]">{t("允许公开自助注册")}</span>
            <span className="text-xs text-[#8A90A6]">
              {t("开启后登录页将显示「创建账号」入口；启用邮件服务后自动要求 6 位邮箱验证码")}
            </span>
          </div>
          <Switch
            checked={Boolean(form.allowSelfRegister)}
            disabled={locked}
            label={t("允许公开自助注册")}
            onChange={(checked) => onChange((prev) => ({ ...prev, allowSelfRegister: checked }))}
          />
        </div>
      )}

      <div className="mt-auto flex flex-wrap items-center justify-between gap-3 border-t border-[#EEF0F7] px-4 py-4 sm:px-6">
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
        <div className="flex w-full flex-wrap items-center justify-end gap-2 sm:w-auto">
          {provider !== "disabled" && (
            <>
              <Input
                type="email"
                value={form.testTo || ""}
                disabled={testing}
                placeholder={t("测试收件邮箱")}
                className="w-full font-mono text-xs sm:w-52"
                onChange={(e) => onChange((prev) => ({ ...prev, testTo: e.target.value }))}
              />
              <Button
                variant="secondary"
                loading={testing}
                icon={<Send className="h-3.5 w-3.5" />}
                onClick={onTest}
              >
                {t("发送测试邮件")}
              </Button>
            </>
          )}
          {!locked && (
            <Button variant="primary" loading={saving} disabled={!dirty || saving} onClick={onSave}>
              {t("保存配置")}
            </Button>
          )}
        </div>
      </div>
    </>
  );
}
