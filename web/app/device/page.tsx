"use client";

import Link from "next/link";
import { FormEvent, useEffect, useState } from "react";
import { CheckCircle2, Laptop, XCircle } from "lucide-react";
import LogoMark from "../components/landing/LogoMark";
import { Button, Card, Field, Input, LinkButton, Select, Skeleton } from "../components/console/ui";
import { clearSession, localizeApiError, readToken, readUserName } from "../console/lib/session";
import { tenantRoute } from "../console/lib/routes";
import type { Tenant } from "../console/lib/types";
import { useWebI18n } from "@/app/lib/i18n";

export default function DeviceAuthorizationPage() {
  const { t: tr, tf } = useWebI18n();
  const [token, setToken] = useState<string | null>(null);
  const [verifying, setVerifying] = useState(true);
  const [sessionExpired, setSessionExpired] = useState(false);
  const [userName, setUserName] = useState("");
  const [tenants, setTenants] = useState<Tenant[]>([]);
  const [deviceCode, setDeviceCode] = useState("");
  const [userCode, setUserCode] = useState("");
  const [hasUrlUserCode, setHasUrlUserCode] = useState(false);
  const [loginHref, setLoginHref] = useState("/login");
  const [tenant, setTenant] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<{ status: "Approved" | "Denied"; tenant?: string } | null>(null);

  useEffect(() => {
    const t = readToken();
    const u = readUserName(t);
    setToken(t);
    setUserName(u);
    if (typeof window !== "undefined") {
      const next = `${window.location.pathname}${window.location.search}`;
      setLoginHref(`/login?next=${encodeURIComponent(next)}`);
      const sp = new URLSearchParams(window.location.search);
      const uc = (sp.get("user_code") || "").trim().toUpperCase();
      const dc = (sp.get("device_code") || "").trim();
      if (uc) {
        setUserCode(uc);
        setHasUrlUserCode(true);
      }
      if (dc) setDeviceCode(dc);
    }
    if (!t) {
      setVerifying(false);
      return;
    }
    let alive = true;
    void (async () => {
      try {
        const res = await fetch("/apis/core.gamepanel.io/v1/tenants", {
          headers: { Authorization: `Bearer ${t}` },
        });
        if (!alive) return;
        if (res.status === 401) {
          clearSession();
          setToken(null);
          setUserName("");
          setSessionExpired(true);
          return;
        }
        if (res.ok) {
          const data = (await res.json()) as { items?: Tenant[] };
          const list = data.items || [];
          setTenants(list);
          const preferred = list.find((item) => item.metadata.name === u) || list[0];
          if (preferred) {
            setTenant((prev) => prev || preferred.metadata.name);
          } else if (u) {
            setTenant((prev) => prev || u);
          }
        }
      } catch {
        if (alive && u) setTenant((prev) => prev || u);
      } finally {
        if (alive) setVerifying(false);
      }
    })();
    return () => {
      alive = false;
    };
  }, []);

  async function submitDecision(decision: "Approved" | "Denied") {
    if (!token) return;
    const code = deviceCode.trim();
    if (!code) {
      setError(tr("授权链接缺少参数，请返回客户端重新点击「打开浏览器确认」。"));
      return;
    }
    setError(null);
    setSubmitting(true);
    try {
      const res = await fetch(`/apis/iam.gamepanel.io/v1/deviceauthorizations/${encodeURIComponent(code)}`, {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          status: decision,
          userCode: userCode.trim(),
          tenant: tenant.trim() || userName,
        }),
      });
      if (res.status === 401) {
        clearSession();
        setToken(null);
        setUserName("");
        setSessionExpired(true);
        return;
      }
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        const raw = body?.message || body?.error || tf("操作失败 ({status})", { status: res.status });
        setError(localizeApiError(String(raw), res.status));
        return;
      }
      setResult({
        status: decision,
        tenant: typeof body?.tenant === "string" ? body.tenant : tenant || userName,
      });
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setSubmitting(false);
    }
  }

  function handleApprove(e: FormEvent) {
    e.preventDefault();
    void submitDecision("Approved");
  }

  return (
    <div className="min-h-screen bg-[#F5F7FD] px-4 py-14">
      <div className="mx-auto max-w-[420px]">
        <div className="mb-8 flex items-center justify-center gap-2.5">
          <Link href="/" className="inline-flex items-center gap-2.5">
            <LogoMark />
            <span className="text-[16px] font-semibold tracking-tight text-[#14161F]">GamePanel Cloud</span>
          </Link>
        </div>

        <Card className="p-7">
          {verifying ? (
            <div className="space-y-4 py-4">
              <Skeleton className="mx-auto h-11 w-11 rounded-full" />
              <Skeleton className="mx-auto h-5 w-40" />
              <Skeleton className="h-16 w-full rounded-xl" />
              <Skeleton className="h-10 w-full rounded-full" />
            </div>
          ) : result ? (
            <div className="space-y-5 text-center">
              <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-[#EEF1FF]">
                {result.status === "Approved" ? (
                  <CheckCircle2 className="h-6 w-6 text-[#1F9D55]" />
                ) : (
                  <XCircle className="h-6 w-6 text-[#D92D20]" />
                )}
              </div>
              <div>
                <h1 className="text-lg font-semibold text-[#14161F]">
                  {result.status === "Approved" ? tr("已授权桌面端登录") : tr("已拒绝本次登录授权")}
                </h1>
                <p className="mt-1.5 text-sm text-[#5B6075]">
                  {result.status === "Approved"
                    ? tr("你可以关闭此页面，返回 GamePanel Desktop 继续使用。")
                    : tr("本次授权码已失效，客户端不会获得任何登录凭证。")}
                </p>
              </div>
              <div className="flex justify-center gap-2.5 pt-1">
                <LinkButton href={tenantRoute(result.tenant || tenant || userName, "/devices")} variant="secondary">
                  {tr("查看我的设备")}
                </LinkButton>
                <LinkButton href="/console" variant="primary">
                  {tr("进入控制台")}
                </LinkButton>
              </div>
            </div>
          ) : !token ? (
            <div className="space-y-5 text-center">
              <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-[#EEF1FF] text-[#2B3AE8]">
                <Laptop className="h-6 w-6" />
              </div>
              <div>
                <h1 className="text-lg font-semibold text-[#14161F]">
                  {sessionExpired ? tr("登录态已过期") : tr("登录后授权桌面端")}
                </h1>
                <p className="mt-1.5 text-sm text-[#5B6075]">
                  {sessionExpired
                    ? tr("请重新登录 GamePanel Cloud 账号，登录后将自动返回此授权页。")
                    : tr("请先登录你的 GamePanel Cloud 账号，再确认本次桌面端登录授权。")}
                </p>
              </div>
              {userCode && (
                <div className="rounded-xl bg-[#F7F8FC] py-3 font-mono text-xl font-semibold tracking-[0.14em] text-[#2B3AE8]">
                  {userCode}
                </div>
              )}
              <div className="flex justify-center">
                <LinkButton href={loginHref} variant="primary" className="w-full">
                  {sessionExpired ? tr("重新登录并继续") : tr("前往登录")}
                </LinkButton>
              </div>
            </div>
          ) : (
            <form onSubmit={handleApprove} className="space-y-5">
              <div className="text-center">
                <div className="mx-auto mb-3 flex h-11 w-11 items-center justify-center rounded-full bg-[#EEF1FF] text-[#2B3AE8]">
                  <Laptop className="h-5 w-5" />
                </div>
                <h1 className="text-lg font-semibold text-[#14161F]">{tr("授权桌面端登录")}</h1>
                <p className="mt-1 text-sm text-[#5B6075]">
                  {tr("将以账号")} <span className="font-medium text-[#14161F]">{userName}</span> {tr("登录，请核对客户端显示的确认码。")}
                </p>
              </div>

              {hasUrlUserCode ? (
                <div className="rounded-xl border border-[#E3E6F2] bg-[#F7F8FC] py-4 text-center">
                  <div className="text-xs text-[#8A90A6]">{tr("客户端确认码")}</div>
                  <div className="mt-1.5 font-mono text-2xl font-semibold tracking-[0.16em] text-[#2B3AE8]">
                    {userCode}
                  </div>
                </div>
              ) : (
                <Field label={tr("客户端确认码")} htmlFor="device-user-code">
                  <Input
                    id="device-user-code"
                    value={userCode}
                    onChange={(e) => setUserCode(e.target.value.toUpperCase())}
                    placeholder={tr("例如：ABCD-EFGH")}
                    className="font-mono tracking-wider uppercase"
                    required
                  />
                </Field>
              )}

              {tenants.length > 1 && (
                <Field label={tr("登录工作区")} htmlFor="device-tenant">
                  <Select id="device-tenant" value={tenant} onChange={(e) => setTenant(e.target.value)}>
                    {tenants.map((t) => (
                      <option key={t.metadata.name} value={t.metadata.name}>
                        {t.spec.displayName || t.metadata.name}（{t.metadata.name}）
                      </option>
                    ))}
                  </Select>
                </Field>
              )}

              {!deviceCode && (
                <div className="rounded-xl border border-[#F4C7C3] bg-[#FEF3F2] px-3.5 py-2.5 text-xs text-[#D92D20]">
                  {tr("未检测到授权参数，请从桌面端点击「打开浏览器确认」打开此页面。")}
                </div>
              )}

              {error && (
                <div className="rounded-xl border border-[#F4C7C3] bg-[#FEF3F2] px-3.5 py-2.5 text-sm text-[#D92D20]">
                  {error}
                </div>
              )}

              <div className="flex items-center gap-2.5 pt-1">
                <Button
                  variant="secondary"
                  disabled={submitting}
                  className="flex-1"
                  onClick={() => void submitDecision("Denied")}
                >
                  {tr("拒绝")}
                </Button>
                <Button
                  type="submit"
                  variant="primary"
                  loading={submitting}
                  disabled={!deviceCode || !userCode.trim()}
                  className="flex-1"
                >
                  {tr("确认登录")}
                </Button>
              </div>

              <p className="text-center text-xs text-[#8A90A6]">
                {tr("仅授予本机使用公网联机、大厅与好友权限，可随时在「我的设备」中撤销。")}
              </p>
            </form>
          )}
        </Card>
      </div>
    </div>
  );
}
