"use client";

import { FormEvent, useEffect, useState } from "react";
import { errorMessage } from "../../console/lib/session";
import { Button, Input, Modal } from "./ui";
import { useWebI18n } from "@/app/lib/i18n";

interface ChangeEmailModalProps {
  open: boolean;
  username: string;
  currentEmail: string;
  defaultMailConfigured: boolean;
  apiFetch: (path: string, init?: RequestInit) => Promise<Response>;
  onClose: () => void;
  onChanged: (nextEmail: string) => Promise<void> | void;
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function ChangeEmailModal({
  open,
  username,
  currentEmail,
  defaultMailConfigured,
  apiFetch,
  onClose,
  onChanged,
}: ChangeEmailModalProps) {
  const { t, tf } = useWebI18n();
  const [step, setStep] = useState<1 | 2>(1);
  const [password, setPassword] = useState("");
  const [pwdError, setPwdError] = useState<string | null>(null);
  const [verifyingPwd, setVerifyingPwd] = useState(false);

  const [reauthToken, setReauthToken] = useState("");
  const [mailConfigured, setMailConfigured] = useState(defaultMailConfigured);
  const [newEmail, setNewEmail] = useState("");
  const [code, setCode] = useState("");
  const [codeHint, setCodeHint] = useState<string | null>(null);
  const [step2Error, setStep2Error] = useState<string | null>(null);
  const [sendingCode, setSendingCode] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [cooldown, setCooldown] = useState(0);

  useEffect(() => {
    if (!open) return;
    setStep(1);
    setPassword("");
    setPwdError(null);
    setReauthToken("");
    setMailConfigured(defaultMailConfigured);
    setNewEmail("");
    setCode("");
    setCodeHint(null);
    setStep2Error(null);
    setCooldown(0);
  }, [open, defaultMailConfigured]);

  useEffect(() => {
    if (cooldown <= 0) return;
    const timer = window.setInterval(() => {
      setCooldown((prev) => (prev <= 1 ? 0 : prev - 1));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [cooldown]);

  async function handleVerifyPassword(e: FormEvent) {
    e.preventDefault();
    if (!password) {
      setPwdError(t("请输入当前登录密码"));
      return;
    }
    setPwdError(null);
    setVerifyingPwd(true);
    try {
      const res = await apiFetch("/apis/iam.gamepanel.io/v1/verificationcodes", {
        method: "POST",
        body: JSON.stringify({
          apiVersion: "iam.gamepanel.io/v1",
          kind: "VerificationCode",
          purpose: "reauth",
          currentPassword: password,
        }),
      });
      if (!res.ok) {
        throw new Error(await errorMessage(res, t("当前密码不正确")));
      }
      const data = await res.json().catch(() => ({}));
      const token = typeof data?.reauthToken === "string" ? data.reauthToken : "";
      if (!token) throw new Error(t("身份验证凭证无效，请重试"));
      setReauthToken(token);
      if (typeof data?.mailConfigured === "boolean") {
        setMailConfigured(data.mailConfigured);
      }
      setStep(2);
    } catch (err) {
      setPwdError(err instanceof Error ? err.message : t("密码验证失败"));
    } finally {
      setVerifyingPwd(false);
    }
  }

  async function handleSendCode() {
    const trimmed = newEmail.trim();
    if (!trimmed || !EMAIL_RE.test(trimmed)) {
      setStep2Error(t("请输入有效的新邮箱地址"));
      return;
    }
    if (currentEmail && trimmed.toLowerCase() === currentEmail.trim().toLowerCase()) {
      setStep2Error(t("新邮箱不能与当前邮箱相同"));
      return;
    }
    setStep2Error(null);
    setSendingCode(true);
    try {
      const res = await apiFetch("/apis/iam.gamepanel.io/v1/verificationcodes", {
        method: "POST",
        body: JSON.stringify({
          apiVersion: "iam.gamepanel.io/v1",
          kind: "VerificationCode",
          purpose: "change_email",
          email: trimmed,
          reauthToken,
        }),
      });
      if (!res.ok) {
        throw new Error(await errorMessage(res, t("发送验证码失败")));
      }
      const data = await res.json().catch(() => ({}));
      const cd = typeof data?.cooldownSeconds === "number" && data.cooldownSeconds > 0 ? data.cooldownSeconds : 60;
      setCooldown(cd);
      setCodeHint(tf("验证码已发送至 {trimmed}，10 分钟内有效", { trimmed }));
    } catch (err) {
      setStep2Error(err instanceof Error ? err.message : t("发送验证码失败"));
    } finally {
      setSendingCode(false);
    }
  }

  async function handleConfirmChange(e: FormEvent) {
    e.preventDefault();
    const trimmed = newEmail.trim();
    if (!trimmed || !EMAIL_RE.test(trimmed)) {
      setStep2Error(t("请输入有效的新邮箱地址"));
      return;
    }
    if (currentEmail && trimmed.toLowerCase() === currentEmail.trim().toLowerCase()) {
      setStep2Error(t("新邮箱不能与当前邮箱相同"));
      return;
    }
    if (mailConfigured && code.trim().length < 6) {
      setStep2Error(t("请输入 6 位数字验证码"));
      return;
    }
    setStep2Error(null);
    setSubmitting(true);
    try {
      const spec: Record<string, string> = {
        email: trimmed,
        reauthToken,
      };
      if (mailConfigured) {
        spec.verificationCode = code.trim();
      }
      const res = await apiFetch(`/apis/iam.gamepanel.io/v1/users/${encodeURIComponent(username)}`, {
        method: "PATCH",
        body: JSON.stringify({ spec }),
      });
      if (!res.ok) {
        throw new Error(await errorMessage(res, t("更换邮箱失败")));
      }
      await onChanged(trimmed);
      onClose();
    } catch (err) {
      setStep2Error(err instanceof Error ? err.message : t("更换邮箱失败"));
    } finally {
      setSubmitting(false);
    }
  }

  const titleLabel = currentEmail ? t("更换绑定邮箱") : t("绑定邮箱");

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={
        <div className="flex items-center gap-2">
          <span>{titleLabel}</span>
          <span className="text-xs font-normal text-[#8A90A6]">{t("第")} {step} {t("步 / 共 2 步")}</span>
        </div>
      }
      width="max-w-[420px]"
    >
      {/* Slim 2-step indicator bar */}
      <div className="mb-4 grid grid-cols-2 gap-1.5" aria-hidden="true">
        <div className="h-1 rounded-full bg-[var(--gp-accent)]" />
        <div
          className={`h-1 rounded-full transition-colors ${
            step >= 2 ? "bg-[var(--gp-accent)]" : "bg-[#E7EAF5]"
          }`}
        />
      </div>

      {/* Fixed height container across Step 1 & Step 2 — zero vertical jitter */}
      <div className="flex h-[252px] flex-col">
        {step === 1 ? (
          <form onSubmit={(e) => void handleVerifyPassword(e)} noValidate className="flex flex-1 flex-col justify-between">
            <div className="space-y-3.5">
              <p className="text-xs leading-relaxed text-[#5B6075]">
                {t("先验证当前登录密码确认本人操作，通过后再进入新邮箱绑定（密码错误不会发送邮件）。")}
              </p>
              <div className="flex items-center justify-between gap-2 rounded-xl bg-[#F7F8FC] px-3.5 py-2.5 text-xs">
                <span className="shrink-0 text-[#8A90A6]">{t("当前邮箱")}</span>
                <span className="min-w-0 truncate font-mono font-medium text-[#14161F]">
                  {currentEmail || t("未绑定")}
                </span>
              </div>
              <div className="space-y-1.5">
                <label htmlFor="change-email-pwd" className="block text-xs font-medium text-[#3D4258]">
                  {t("当前登录密码")}
                </label>
                <Input
                  id="change-email-pwd"
                  type="password"
                  autoComplete="current-password"
                  value={password}
                  onChange={(e) => {
                    setPassword(e.target.value);
                    if (pwdError) setPwdError(null);
                  }}
                  placeholder={t("输入当前登录密码")}
                />
                <p
                  role={pwdError ? "alert" : undefined}
                  className={`min-h-[16px] text-[11.5px] leading-4 ${
                    pwdError ? "font-medium text-[#B42318]" : "text-transparent select-none"
                  }`}
                >
                  {pwdError || "."}
                </p>
              </div>
            </div>
            <div className="flex items-center justify-end gap-2 pt-2">
              <Button type="button" variant="secondary" onClick={onClose} disabled={verifyingPwd}>
                {t("取消")}
              </Button>
              <Button type="submit" variant="primary" loading={verifyingPwd} disabled={!password || verifyingPwd}>
                {t("下一步")}
              </Button>
            </div>
          </form>
        ) : (
          <form onSubmit={(e) => void handleConfirmChange(e)} noValidate className="flex flex-1 flex-col justify-between">
            <div className="space-y-3.5">
              <div className="flex items-center justify-between text-xs">
                <span className="inline-flex items-center gap-1.5 font-medium text-[#067647]">
                  <span className="h-1.5 w-1.5 rounded-full bg-[#1F9D55]" aria-hidden />
                  {t("密码已验证")}
                </span>
                <button
                  type="button"
                  onClick={() => {
                    setStep(1);
                    setStep2Error(null);
                  }}
                  className="text-[#5B6075] transition-colors hover:text-[#14161F]"
                >
                  {t("返回上一步")}
                </button>
              </div>
              <div className="space-y-1.5">
                <label htmlFor="change-email-next" className="block text-xs font-medium text-[#3D4258]">
                  {t("新邮箱地址")}
                </label>
                <Input
                  id="change-email-next"
                  type="email"
                  autoComplete="email"
                  value={newEmail}
                  onChange={(e) => {
                    setNewEmail(e.target.value);
                    if (step2Error) setStep2Error(null);
                  }}
                  placeholder="name@example.com"
                  className="font-mono text-[13px]"
                />
              </div>
              {mailConfigured ? (
                <div className="space-y-1.5">
                  <label htmlFor="change-email-code" className="block text-xs font-medium text-[#3D4258]">
                    {t("新邮箱验证码")}
                  </label>
                  <div className="flex items-center gap-2">
                    <Input
                      id="change-email-code"
                      type="text"
                      inputMode="numeric"
                      maxLength={6}
                      value={code}
                      onChange={(e) => {
                        setCode(e.target.value.replace(/\D/g, "").slice(0, 6));
                        if (step2Error) setStep2Error(null);
                      }}
                      placeholder={t("6 位数字验证码")}
                      className="min-w-0 flex-1 font-mono tracking-widest"
                    />
                    <Button
                      type="button"
                      variant="secondary"
                      loading={sendingCode}
                      disabled={sendingCode || cooldown > 0 || !newEmail.trim()}
                      onClick={() => void handleSendCode()}
                      className="shrink-0"
                    >
                      {cooldown > 0 ? tf("{cooldown}s 后重发", { cooldown }) : t("发送验证码")}
                    </Button>
                  </div>
                  <p
                    role={step2Error ? "alert" : undefined}
                    className={`min-h-[16px] text-[11.5px] leading-4 ${
                      step2Error
                        ? "font-medium text-[#B42318]"
                        : codeHint
                          ? "text-[#067647]"
                          : "text-[#8A90A6]"
                    }`}
                  >
                    {step2Error || codeHint || t("验证码仅发送至新邮箱，10 分钟内有效。")}
                  </p>
                </div>
              ) : (
                <div className="space-y-1.5">
                  <div className="rounded-xl border border-[#E3E6F2] bg-[#FAFBFD] px-3.5 py-2.5 text-xs leading-relaxed text-[#5B6075]">
                    {t("当前实例未配置邮件发信服务，验证密码后即可直接更新邮箱。")}
                  </div>
                  <p
                    role={step2Error ? "alert" : undefined}
                    className={`min-h-[16px] text-[11.5px] leading-4 ${
                      step2Error ? "font-medium text-[#B42318]" : "text-transparent select-none"
                    }`}
                  >
                    {step2Error || "."}
                  </p>
                </div>
              )}
            </div>
            <div className="flex items-center justify-end gap-2 pt-2">
              <Button type="button" variant="secondary" onClick={onClose} disabled={submitting}>
                {t("取消")}
              </Button>
              <Button
                type="submit"
                variant="primary"
                loading={submitting}
                disabled={submitting || !newEmail.trim() || (mailConfigured && code.trim().length < 6)}
              >
                {t("确认更换")}
              </Button>
            </div>
          </form>
        )}
      </div>
    </Modal>
  );
}
