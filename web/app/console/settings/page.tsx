"use client";

import { FormEvent, useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { ImagePlus, Laptop, LogOut, RefreshCw, ShieldOff, Smartphone, X } from "lucide-react";
import { useConsole } from "../ConsoleProvider";
import { clearSession, errorMessage } from "../lib/session";
import { formatDateTime, relativeTime } from "../lib/format";
import {
  WEB_EFFECT_OPTIONS,
  WEB_SKIN_OPTIONS,
  WEB_WALLPAPER_INTENSITY_OPTIONS,
  WEB_WALLPAPER_PRESETS,
  useAppearance,
} from "../../components/console/AppearanceProvider";
import { Avatar } from "../../components/console/TopBar";
import { ChangeEmailModal } from "../../components/console/ChangeEmailModal";
import { Badge, Button, Card, CardHeader, EmptyState, Field, Input, Mono, PageHeader, PageTabs, Segmented, Skeleton } from "../../components/console/ui";
import { trWeb, useWebI18n } from "../../lib/i18n";

interface PwErrors {
  current?: string;
  next?: string;
  confirm?: string;
}

interface SessionItem {
  metadata: {
    name: string;
    creationTimestamp?: string;
    annotations?: Record<string, string>;
  };
  user?: string;
  defaultTenant?: string;
  expiresAt?: string;
}

function describeUserAgent(ua?: string): { label: string; isMobile: boolean } {
  const raw = (ua || "").trim();
  if (!raw) return { label: trWeb("Web 控制台会话"), isMobile: false };
  const isMobile = /Mobile|Android|iPhone|iPad/i.test(raw);
  let browser = trWeb("浏览器");
  if (/Edg\//i.test(raw)) browser = "Edge";
  else if (/Chrome\//i.test(raw) && !/Chromium/i.test(raw)) browser = "Chrome";
  else if (/Firefox\//i.test(raw)) browser = "Firefox";
  else if (/Safari\//i.test(raw) && !/Chrome\//i.test(raw)) browser = "Safari";
  else if (/curl\//i.test(raw)) browser = "CLI / curl";

  let os = "";
  if (/Mac OS X|Macintosh/i.test(raw)) os = "macOS";
  else if (/Windows NT/i.test(raw)) os = "Windows";
  else if (/iPhone|iPad/i.test(raw)) os = "iOS";
  else if (/Android/i.test(raw)) os = "Android";
  else if (/Linux/i.test(raw)) os = "Linux";

  return {
    label: os ? `${browser} · ${os}` : browser,
    isMobile,
  };
}

export default function SettingsPage() {
  const router = useRouter();
  const { me, userName, loading, capabilities, apiFetch, toast, reload, logout } = useConsole();
  const { locale, setLocale, t, tf } = useWebI18n();
  const {
    skin,
    setSkin,
    ambientEffect,
    setAmbientEffect,
    wallpaper,
    setWallpaper,
    wallpaperIntensity,
    setWallpaperIntensity,
    customWallpaperUrl,
    uploadCustomWallpaper,
    clearCustomWallpaper,
  } = useAppearance();
  const wallpaperInputRef = useRef<HTMLInputElement | null>(null);
  const [uploadingWallpaper, setUploadingWallpaper] = useState(false);
  const [tab, setTab] = useState<"profile" | "appearance" | "password" | "sessions">("profile");

  useEffect(() => {
    if (typeof window === "undefined") return;
    const sp = new URLSearchParams(window.location.search);
    const t = sp.get("tab");
    if (t === "appearance" || t === "password" || t === "sessions") setTab(t);
  }, []);

  function changeTab(next: "profile" | "appearance" | "password" | "sessions") {
    setTab(next);
    if (typeof window === "undefined") return;
    const sp = new URLSearchParams(window.location.search);
    if (next === "profile") sp.delete("tab");
    else sp.set("tab", next);
    const qs = sp.toString();
    window.history.replaceState(
      window.history.state,
      "",
      qs ? `${window.location.pathname}?${qs}` : window.location.pathname,
    );
  }

  const [displayName, setDisplayName] = useState("");
  const [changeEmailOpen, setChangeEmailOpen] = useState(false);
  const [savingProfile, setSavingProfile] = useState(false);

  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [confirm, setConfirm] = useState("");
  const [errors, setErrors] = useState<PwErrors>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [loggingOut, setLoggingOut] = useState(false);

  const [sessions, setSessions] = useState<SessionItem[]>([]);
  const [loadingSessions, setLoadingSessions] = useState(false);
  const [revokingId, setRevokingId] = useState<string | null>(null);

  const loadSessions = useCallback(async () => {
    setLoadingSessions(true);
    try {
      const res = await apiFetch("/apis/iam.gamepanel.io/v1/sessions");
      if (res.ok) {
        const body = await res.json().catch(() => ({}));
        setSessions(Array.isArray(body?.items) ? body.items : []);
      }
    } finally {
      setLoadingSessions(false);
    }
  }, [apiFetch]);

  useEffect(() => {
    if (tab === "sessions") {
      void loadSessions();
    }
  }, [tab, loadSessions]);

  useEffect(() => {
    if (me) {
      setDisplayName(me.spec?.displayName || "");
    }
  }, [me]);

  const username = me?.metadata.name || userName;
  const currentEmail = (me?.spec?.email || "").trim();
  const profileDirty = !!me && displayName.trim() !== (me.spec?.displayName || "").trim();

  async function handleSaveProfile(ev: FormEvent) {
    ev.preventDefault();
    if (!username || !profileDirty || savingProfile) return;
    setSavingProfile(true);
    try {
      const res = await apiFetch(`/apis/iam.gamepanel.io/v1/users/${encodeURIComponent(username)}`, {
        method: "PATCH",
        body: JSON.stringify({
          spec: {
            displayName: displayName.trim(),
          },
        }),
      });
      if (!res.ok) throw new Error(await errorMessage(res, t("保存个人资料失败")));
      toast("success", t("个人资料已保存"));
      await reload();
    } catch (err) {
      toast("error", err instanceof Error ? err.message : t("保存个人资料失败"));
    } finally {
      setSavingProfile(false);
    }
  }

  function validate(): PwErrors {
    const e: PwErrors = {};
    if (!current) e.current = t("请输入当前密码");
    if (!next) e.next = t("请输入新密码");
    else if (next.length < 8) e.next = t("新密码至少 8 位");
    else if (current && next === current) e.next = t("新密码不能与当前密码相同");
    if (!confirm) e.confirm = t("请再次输入新密码");
    else if (next && confirm !== next) e.confirm = t("两次输入的新密码不一致");
    return e;
  }

  async function handleChangePassword(ev: FormEvent) {
    ev.preventDefault();
    setFormError(null);
    const e = validate();
    setErrors(e);
    if (Object.keys(e).length || !username) return;

    setSaving(true);
    try {
      const res = await apiFetch(`/apis/iam.gamepanel.io/v1/users/${encodeURIComponent(username)}`, {
        method: "PATCH",
        body: JSON.stringify({ spec: { currentPassword: current, password: next } }),
      });
      if (res.ok) {
        toast("success", t("密码已更新，请重新登录"));
        clearSession();
        router.replace("/login");
        return;
      }
      if (res.status === 403) {
        setErrors({ current: t("当前密码不正确") });
        setSaving(false);
        return;
      }
      setFormError(await errorMessage(res, tf("修改密码失败（{status}），请稍后重试", { status: res.status })));
      setSaving(false);
    } catch (err) {
      setFormError(err instanceof Error ? err.message : t("修改密码失败，请稍后重试"));
      setSaving(false);
    }
  }

  async function handleLogout() {
    setLoggingOut(true);
    await logout();
  }

  async function handleRevokeSession(sid: string) {
    setRevokingId(sid);
    try {
      const res = await apiFetch(`/apis/iam.gamepanel.io/v1/sessions/${encodeURIComponent(sid)}`, {
        method: "DELETE",
      });
      if (!res.ok) throw new Error(await errorMessage(res, t("下线会话失败")));
      toast("success", t("已将该设备下线"));
      await loadSessions();
    } catch (err) {
      toast("error", err instanceof Error ? err.message : t("下线会话失败"));
    } finally {
      setRevokingId(null);
    }
  }

  async function handleRevokeOtherSessions() {
    setRevokingId("others");
    try {
      const currentSess = sessions.find((s) => s.metadata.annotations?.["iam.gamepanel.io/current"] === "true");
      if (currentSess?.metadata.name) {
        const selector = `metadata.name!=${currentSess.metadata.name}`;
        const res = await apiFetch(`/apis/iam.gamepanel.io/v1/sessions?fieldSelector=${encodeURIComponent(selector)}`, {
          method: "DELETE",
        });
        if (!res.ok) throw new Error(await errorMessage(res, t("下线其他设备失败")));
      } else {
        for (const s of sessions) {
          const res = await apiFetch(`/apis/iam.gamepanel.io/v1/sessions/${encodeURIComponent(s.metadata.name)}`, {
            method: "DELETE",
          });
          if (!res.ok) throw new Error(await errorMessage(res, t("下线其他设备失败")));
        }
      }
      toast("success", t("已下线其他登录设备"));
      await loadSessions();
    } catch (err) {
      toast("error", err instanceof Error ? err.message : t("下线其他设备失败"));
    } finally {
      setRevokingId(null);
    }
  }

  const otherSessionCount = sessions.filter((s) => s.metadata.annotations?.["iam.gamepanel.io/current"] !== "true").length;

  return (
    <>
      <PageHeader
        title={t("账号设置")}
        description={t("管理个人资料、登录密码与活跃设备")}
        actions={
          <Button
            variant="secondary"
            icon={<LogOut className="h-4 w-4" />}
            loading={loggingOut}
            onClick={() => void handleLogout()}
          >
            {t("退出登录")}
          </Button>
        }
      />

      <PageTabs<"profile" | "appearance" | "password" | "sessions">
        className="mb-6"
        label={t("账号设置分类")}
        value={tab}
        onChange={changeTab}
        items={[
          { value: "profile", label: t("基本资料") },
          { value: "appearance", label: t("外观") },
          { value: "password", label: t("修改密码") },
          { value: "sessions", label: t("登录设备") },
        ]}
      />

      {tab === "appearance" ? (
        <Card>
          <div className="divide-y divide-[#EEF0F7]">
            <div className="flex flex-wrap items-center justify-between gap-4 px-6 py-4">
              <span className="text-sm font-medium text-[#14161F]">{t("语言")}</span>
              <Segmented
                size="sm"
                label={t("界面语言")}
                value={locale}
                onChange={setLocale}
                items={[
                  { value: "zh", label: "简体中文" },
                  { value: "en", label: "English" },
                ]}
              />
            </div>

            <div className="flex flex-wrap items-center justify-between gap-4 px-6 py-4">
              <span className="text-sm font-medium text-[#14161F]">{t("主题配色")}</span>
              <div role="radiogroup" aria-label={t("主题配色")} className="flex flex-wrap items-center gap-2">
                {WEB_SKIN_OPTIONS.map(({ key, label, swatch }) => {
                  const active = skin === key;
                  return (
                    <button
                      key={key}
                      type="button"
                      role="radio"
                      aria-checked={active}
                      onClick={() => setSkin(key)}
                      className={`inline-flex items-center gap-2 rounded-lg border px-3 py-1.5 text-xs font-medium transition-all active:scale-[0.97] ${
                        active
                          ? "border-[var(--gp-accent)] bg-[var(--gp-accent-soft)] text-[#14161F]"
                          : "border-[#D5DAEE] bg-white text-[#5B6075] hover:text-[#14161F]"
                      }`}
                    >
                      <span className="h-2.5 w-2.5 rounded-full" style={{ backgroundColor: swatch }} />
                      <span>{t(label)}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="space-y-3.5 px-6 py-4">
              <div className="flex min-h-9 flex-wrap items-center justify-between gap-3">
                <span className="text-sm font-medium text-[#14161F]">{t("背景壁纸")}</span>
                {wallpaper !== "none" && (
                  <Segmented
                    size="sm"
                    label={t("壁纸质感")}
                    value={wallpaperIntensity}
                    onChange={setWallpaperIntensity}
                    items={WEB_WALLPAPER_INTENSITY_OPTIONS.map((o) => ({
                      value: o.key,
                      label: t(o.label),
                    }))}
                  />
                )}
              </div>

              <input
                ref={wallpaperInputRef}
                type="file"
                accept="image/png,image/jpeg,image/webp"
                className="hidden"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  e.target.value = "";
                  if (!file) return;
                  setUploadingWallpaper(true);
                  void uploadCustomWallpaper(file)
                    .then(() => toast("success", t("已更新自定义壁纸")))
                    .catch((err) =>
                      toast("error", err instanceof Error ? err.message : t("上传壁纸失败")),
                    )
                    .finally(() => setUploadingWallpaper(false));
                }}
              />

              <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                {WEB_WALLPAPER_PRESETS.map((item) => {
                  const active = wallpaper === item.key;
                  return (
                    <button
                      key={item.key}
                      type="button"
                      onClick={() => setWallpaper(item.key)}
                      className={`group overflow-hidden rounded-xl border text-left transition-all active:scale-[0.98] ${
                        active
                          ? "border-[var(--gp-accent)] ring-2 ring-[var(--gp-accent-soft)]"
                          : "border-[#E3E6F2] hover:border-[#B8C0E6]"
                      }`}
                    >
                      <div className="h-20 w-full overflow-hidden bg-[#F5F7FD]">
                        {item.url ? (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img
                            src={item.url}
                            alt={t(item.label)}
                            className="h-full w-full object-cover object-right transition-transform duration-300 group-hover:scale-[1.03]"
                          />
                        ) : (
                          <div className="flex h-full w-full items-center justify-center text-xs text-[#8A90A6]">
                            {t("纯色画布")}
                          </div>
                        )}
                      </div>
                      <div className="flex items-center justify-between bg-white px-2.5 py-1.5 text-xs font-medium text-[#3D4258]">
                        <span className="truncate">{t(item.label)}</span>
                        {active && (
                          <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-[var(--gp-accent)]" />
                        )}
                      </div>
                    </button>
                  );
                })}

                <div
                  className={`group relative overflow-hidden rounded-xl border text-left transition-all ${
                    wallpaper === "custom" && customWallpaperUrl
                      ? "border-[var(--gp-accent)] ring-2 ring-[var(--gp-accent-soft)]"
                      : "border-[#E3E6F2] hover:border-[#B8C0E6]"
                  }`}
                >
                  <button
                    type="button"
                    disabled={uploadingWallpaper}
                    onClick={() => {
                      if (customWallpaperUrl && wallpaper !== "custom") {
                        setWallpaper("custom");
                      } else {
                        wallpaperInputRef.current?.click();
                      }
                    }}
                    className="block w-full text-left"
                  >
                    <div className="h-20 w-full overflow-hidden bg-[#F5F7FD]">
                      {customWallpaperUrl ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img
                          src={customWallpaperUrl}
                          alt={t("自定义壁纸")}
                          className="h-full w-full object-cover object-right transition-transform duration-300 group-hover:scale-[1.03]"
                        />
                      ) : (
                        <div className="flex h-full w-full flex-col items-center justify-center gap-1 text-xs text-[#697089]">
                          <ImagePlus className="h-4 w-4" />
                          <span>{uploadingWallpaper ? t("处理中...") : t("上传人物图")}</span>
                        </div>
                      )}
                    </div>
                    <div className="flex items-center justify-between bg-white px-2.5 py-1.5 text-xs font-medium text-[#3D4258]">
                      <span className="truncate">
                        {customWallpaperUrl ? t("自定义壁纸") : t("本地上传")}
                      </span>
                      {customWallpaperUrl && (
                        <span
                          role="button"
                          tabIndex={0}
                          onClick={(ev) => {
                            ev.stopPropagation();
                            wallpaperInputRef.current?.click();
                          }}
                          onKeyDown={(ev) => {
                            if (ev.key === "Enter" || ev.key === " ") {
                              ev.preventDefault();
                              ev.stopPropagation();
                              wallpaperInputRef.current?.click();
                            }
                          }}
                          className="text-[11px] font-normal text-[var(--gp-accent)] hover:underline"
                        >
                          {t("更换")}
                        </span>
                      )}
                    </div>
                  </button>
                  {customWallpaperUrl && (
                    <button
                      type="button"
                      aria-label={t("清除自定义壁纸")}
                      onClick={() => void clearCustomWallpaper()}
                      className="absolute right-1.5 top-1.5 inline-flex h-5 w-5 items-center justify-center rounded-full bg-black/55 text-white opacity-100 transition-opacity hover:bg-black/75 sm:opacity-0 sm:group-hover:opacity-100"
                    >
                      <X className="h-3 w-3" />
                    </button>
                  )}
                </div>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-4 sm:gap-4 sm:px-6">
              <span className="text-sm font-medium text-[#14161F]">{t("季节氛围")}</span>
              <Segmented
                size="sm"
                label={t("季节氛围")}
                value={ambientEffect}
                onChange={setAmbientEffect}
                items={WEB_EFFECT_OPTIONS.map((o) => ({
                  value: o.key,
                  label: o.key === "off" ? t("关闭特效") : t(o.label),
                }))}
              />
            </div>
          </div>
        </Card>
      ) : tab === "profile" ? (
        <Card>
          {loading && !me ? (
            <div className="space-y-3 px-6 py-5">
              <Skeleton className="h-12 w-60" />
              <Skeleton className="h-10" />
            </div>
          ) : (
            <form onSubmit={handleSaveProfile} noValidate>
              <div className="flex items-center justify-between gap-4 border-b border-[#EEF0F7] px-4 py-4 sm:px-6">
                <div className="flex min-w-0 items-center gap-3.5">
                  {username && <Avatar name={username} size={42} round />}
                  <div className="min-w-0">
                    <div className="text-xs text-[#8A90A6]">{t("登录账号")}</div>
                    <div className="mt-0.5 flex items-center gap-2">
                      <Mono className="truncate text-sm font-semibold text-[#14161F]">{username || "—"}</Mono>
                      <span className="shrink-0 whitespace-nowrap text-xs text-[#8A90A6]">{t("不可修改")}</span>
                    </div>
                  </div>
                </div>
              </div>
              <div className="space-y-5 px-4 py-5 sm:px-6">
                <div className="grid gap-4 sm:grid-cols-2">
                  <Field label={t("显示名称")} htmlFor="prof-display">
                    <Input
                      id="prof-display"
                      value={displayName}
                      placeholder={username || t("输入显示名称")}
                      onChange={(e) => setDisplayName(e.target.value)}
                    />
                  </Field>
                  <Field label={t("联系邮箱")}>
                    <div className="flex h-9 items-center justify-between gap-3 px-0.5">
                      <span
                        className={`min-w-0 truncate font-mono text-[13.5px] ${
                          currentEmail ? "text-[#14161F]" : "text-[#8A90A6]"
                        }`}
                      >
                        {currentEmail || t("未绑定邮箱")}
                      </span>
                      <button
                        type="button"
                        onClick={() => setChangeEmailOpen(true)}
                        className="shrink-0 cursor-pointer text-xs font-medium text-[var(--gp-accent)] transition-opacity hover:underline"
                      >
                        {currentEmail ? t("更换") : t("绑定")}
                      </button>
                    </div>
                  </Field>
                </div>
                <div className="flex justify-end">
                  <Button type="submit" variant="primary" loading={savingProfile} disabled={!profileDirty || savingProfile}>
                    {t("保存资料")}
                  </Button>
                </div>
              </div>
            </form>
          )}
        </Card>
      ) : tab === "password" ? (
        <Card>
          <form onSubmit={handleChangePassword} noValidate className="space-y-5 px-4 py-5 sm:px-6">
            <input type="text" name="username" autoComplete="username" value={username} readOnly hidden />
            <Field label={t("当前密码")} htmlFor="pw-current" error={errors.current}>
              <Input
                id="pw-current"
                type="password"
                autoComplete="current-password"
                value={current}
                aria-invalid={!!errors.current}
                onChange={(e) => setCurrent(e.target.value)}
              />
            </Field>
            <div className="grid gap-5 sm:grid-cols-2">
              <Field label={t("新密码")} htmlFor="pw-new" error={errors.next} hint={t("至少 8 位；修改后需重新登录")}>
                <Input
                  id="pw-new"
                  type="password"
                  autoComplete="new-password"
                  value={next}
                  aria-invalid={!!errors.next}
                  onChange={(e) => setNext(e.target.value)}
                />
              </Field>
              <Field label={t("确认新密码")} htmlFor="pw-confirm" error={errors.confirm}>
                <Input
                  id="pw-confirm"
                  type="password"
                  autoComplete="new-password"
                  value={confirm}
                  aria-invalid={!!errors.confirm}
                  onChange={(e) => setConfirm(e.target.value)}
                />
              </Field>
            </div>
            {formError && (
              <p role="alert" className="rounded-2xl border border-[#F4C7C3] bg-[#FEF3F2] px-4 py-3 text-sm text-[#B42318]">
                {formError}
              </p>
            )}
            <div className="flex justify-end">
              <Button
                type="submit"
                variant="primary"
                loading={saving}
                disabled={!current.trim() || !next.trim() || !confirm.trim() || saving}
              >
                {t("更新密码")}
              </Button>
            </div>
          </form>
        </Card>
      ) : (
        <Card>
          <CardHeader
            title={t("已登录设备与活跃会话")}
            actions={
              <div className="flex flex-wrap items-center gap-2">
                <Button
                  size="sm"
                  variant="secondary"
                  icon={<RefreshCw className="h-3.5 w-3.5" />}
                  loading={loadingSessions}
                  onClick={() => void loadSessions()}
                >
                  {t("刷新")}
                </Button>
                {otherSessionCount > 0 && (
                  <Button
                    size="sm"
                    variant="secondary"
                    icon={<ShieldOff className="h-3.5 w-3.5" />}
                    loading={revokingId === "others"}
                    disabled={revokingId !== null}
                    onClick={() => void handleRevokeOtherSessions()}
                  >
                    {t("下线其他设备")}
                  </Button>
                )}
              </div>
            }
          />
          {loadingSessions && sessions.length === 0 ? (
            <div className="space-y-3 px-6 py-5">
              <Skeleton className="h-14" />
              <Skeleton className="h-14" />
            </div>
          ) : sessions.length === 0 ? (
            <EmptyState image={null} size="sm" title={t("暂无活跃会话")} body={t("当前没有查询到已记录的登录会话。")} />
          ) : (
            <ul className="divide-y divide-[#EEF0F7]">
              {sessions.map((s) => {
                const isCurrent = s.metadata.annotations?.["iam.gamepanel.io/current"] === "true";
                const uaInfo = describeUserAgent(s.metadata.annotations?.["iam.gamepanel.io/user-agent"]);
                const clientIP = s.metadata.annotations?.["iam.gamepanel.io/client-ip"];
                const shortID = s.metadata.name.slice(-8);
                return (
                  <li key={s.metadata.name} className="flex flex-col gap-3 px-4 py-4 hover:bg-[#F7F8FC]/60 sm:flex-row sm:items-center sm:justify-between sm:gap-4 sm:px-6">
                    <div className="flex min-w-0 items-center gap-3.5">
                      <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#EEF2FF] text-[#2B3AE8]">
                        {uaInfo.isMobile ? <Smartphone className="h-5 w-5" /> : <Laptop className="h-5 w-5" />}
                      </div>
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="truncate text-sm font-semibold text-[#14161F]">{uaInfo.label}</span>
                          {isCurrent ? (
                            <Badge tone="accent">{t("当前设备")}</Badge>
                          ) : (
                            <Badge tone="success">{t("在线")}</Badge>
                          )}
                        </div>
                        <div className="mt-0.5 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-xs text-[#5B6075]">
                          {clientIP ? <span className="font-mono">IP: {clientIP}</span> : null}
                          <span className="font-mono text-[#8A90A6]">{tf("会话 #{id}", { id: shortID })}</span>
                          <span>{tf("登录于 {time}", { time: relativeTime(s.metadata.creationTimestamp) })}</span>
                          {s.expiresAt ? (
                            <span className="text-[#8A90A6]">{tf("有效期至 {time}", { time: formatDateTime(s.expiresAt) })}</span>
                          ) : null}
                        </div>
                      </div>
                    </div>
                    <div className="shrink-0">
                      {isCurrent ? (
                        <Button
                          size="sm"
                          variant="ghost"
                          loading={loggingOut}
                          disabled={loggingOut || revokingId !== null}
                          onClick={() => void handleLogout()}
                        >
                          {t("退出当前设备")}
                        </Button>
                      ) : (
                        <Button
                          size="sm"
                          variant="ghost"
                          loading={revokingId === s.metadata.name}
                          disabled={revokingId !== null}
                          onClick={() => void handleRevokeSession(s.metadata.name)}
                        >
                          {t("下线")}
                        </Button>
                      )}
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </Card>
      )}

      <ChangeEmailModal
        open={changeEmailOpen}
        username={username}
        currentEmail={currentEmail}
        defaultMailConfigured={Boolean(capabilities.features.emailAuth)}
        apiFetch={apiFetch}
        onClose={() => setChangeEmailOpen(false)}
        onChanged={async (nextEmail) => {
          toast("success", tf("绑定邮箱已更新为 {email}", { email: nextEmail }));
          await reload();
        }}
      />
    </>
  );
}
