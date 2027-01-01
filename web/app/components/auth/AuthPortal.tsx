"use client";

import { FormEvent, useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import {
  ArrowUpRight,
  Check,
  Copy,
  Eye,
  EyeOff,
  FileText,
  KeyRound,
  Languages,
  Loader2,
  Lock,
  Mail,
  Monitor,
  Moon,
  Sun,
  Terminal,
  User,
  X,
} from "lucide-react";
import LogoMark from "../landing/LogoMark";
import { localizeApiError, readToken, saveSession } from "../../console/lib/session";
import { formatServerError } from "../console/servers/error-copy";
import type { PlatformCapabilities } from "../../console/lib/types";
import { getWebLocale, useWebI18n } from "../../lib/i18n";

type PortalEdition = "cloud" | "lite";
type PortalTheme = "light" | "dark";
type PortalMode = "login" | "register" | "reset";
type SavedWallpaperMode = "none" | "sky" | "forest" | "newyear" | "custom";

const EDITION_CACHE_KEY = "gp.portal.edition";
const PORTAL_THEME_KEY = "gp.portal.theme";
const WALLPAPER_STORAGE_KEY = "gp.web.wallpaper";
const WALLPAPER_IDB_NAME = "gp_web_appearance";
const WALLPAPER_IDB_STORE = "wallpapers";
const WALLPAPER_IDB_KEY = "custom";

const SITE_URL = "https://gamepanel.site";
const DESKTOP_DOWNLOAD_URL = "https://gamepanel.site/#download";
const DOCS_URL = "https://gamepanel.site/docs";
const CHANGELOG_URL = "https://gamepanel.site/changelog";
const LITE_GITHUB_URL = "https://github.com/smartcat999/game-panel-lite";
const LITE_RESET_CMD = "docker exec gamepanel-lite gamepanel-lite reset-password --user admin";

const PRESET_WALLPAPER_URLS: Record<"sky" | "forest" | "newyear", string> = {
  sky: "/wallpapers/sky-adventurer.jpg",
  forest: "/wallpapers/forest-explorer.jpg",
  newyear: "/wallpapers/newyear-lantern.jpg",
};

const COVER_COLUMNS: ReadonlyArray<ReadonlyArray<{ src: string; alt: string }>> = [
  [
    { src: "/images/minecraft-cover.jpg", alt: "Minecraft" },
    { src: "/landing/games/satisfactory-dedicated.jpg", alt: "Satisfactory" },
    { src: "/landing/games/counter-strike-2.jpg", alt: "Counter-Strike 2" },
    { src: "/landing/games/enshrouded-dedicated.jpg", alt: "Enshrouded" },
    { src: "/landing/games/vintage-story.jpg", alt: "Vintage Story" },
  ],
  [
    { src: "/images/palworld-cover.jpg", alt: "Palworld" },
    { src: "/landing/games/factorio-dedicated.jpg", alt: "Factorio" },
    { src: "/landing/games/project-zomboid.jpg", alt: "Project Zomboid" },
    { src: "/landing/games/seven-days-to-die.jpg", alt: "7 Days to Die" },
    { src: "/landing/games/abiotic-factor.jpg", alt: "Abiotic Factor" },
  ],
  [
    { src: "/images/dst-cover.jpg", alt: "Don't Starve Together" },
    { src: "/landing/games/rust-dedicated.jpg", alt: "Rust" },
    { src: "/landing/games/ark-survival-evolved.jpg", alt: "ARK" },
    { src: "/landing/games/soulmask-dedicated.jpg", alt: "Soulmask" },
    { src: "/landing/games/left-4-dead-2.jpg", alt: "Left 4 Dead 2" },
  ],
  [
    { src: "/images/terraria-official-cover.jpg", alt: "Terraria" },
    { src: "/landing/games/core-keeper.jpg", alt: "Core Keeper" },
    { src: "/landing/games/conan-exiles.jpg", alt: "Conan Exiles" },
    { src: "/landing/games/dayz.jpg", alt: "DayZ" },
    { src: "/landing/games/barotrauma.jpg", alt: "Barotrauma" },
  ],
];

const DRIFT_CLASSES = [
  "gp-cover-drift-up",
  "gp-cover-drift-down",
  "gp-cover-drift-up-slow",
  "gp-cover-drift-down-slow",
] as const;

function GitHubIcon({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 16 16" fill="currentColor" aria-hidden="true" className={className}>
      <path d="M8 0C3.58 0 0 3.58 0 8a8 8 0 0 0 5.47 7.59c.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82a7.65 7.65 0 0 1 4 0c1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8 8 0 0 0 16 8c0-4.42-3.58-8-8-8Z" />
    </svg>
  );
}

function safeNextTarget(): string {
  if (typeof window === "undefined") return "/console";
  const next = new URLSearchParams(window.location.search).get("next");
  return next && next.startsWith("/") && !next.startsWith("//") ? next : "/console";
}

function readCachedEdition(): PortalEdition | null {
  if (typeof window === "undefined") return null;
  const cached = window.sessionStorage.getItem(EDITION_CACHE_KEY);
  return cached === "lite" || cached === "cloud" ? cached : null;
}

function readSavedWallpaperMode(): SavedWallpaperMode {
  if (typeof window === "undefined") return "none";
  const raw = window.localStorage.getItem(WALLPAPER_STORAGE_KEY);
  if (raw === "sky" || raw === "forest" || raw === "newyear" || raw === "custom" || raw === "none") return raw;
  return "none";
}

function readCustomWallpaperFromIDB(): Promise<string> {
  if (typeof window === "undefined" || !("indexedDB" in window)) return Promise.resolve("");
  return new Promise((resolve) => {
    try {
      const openReq = window.indexedDB.open(WALLPAPER_IDB_NAME, 1);
      openReq.onupgradeneeded = () => {
        const db = openReq.result;
        if (!db.objectStoreNames.contains(WALLPAPER_IDB_STORE)) {
          db.createObjectStore(WALLPAPER_IDB_STORE);
        }
      };
      openReq.onsuccess = () => {
        try {
          const tx = openReq.result.transaction(WALLPAPER_IDB_STORE, "readonly");
          const getReq = tx.objectStore(WALLPAPER_IDB_STORE).get(WALLPAPER_IDB_KEY);
          getReq.onsuccess = () => resolve(typeof getReq.result === "string" ? getReq.result : "");
          getReq.onerror = () => resolve("");
        } catch {
          resolve("");
        }
      };
      openReq.onerror = () => resolve("");
    } catch {
      resolve("");
    }
  });
}

function readInitialTheme(edition: PortalEdition): PortalTheme {
  if (typeof window === "undefined") return edition === "cloud" ? "dark" : "light";
  const saved = window.localStorage.getItem(PORTAL_THEME_KEY);
  if (saved === "dark" || saved === "light") return saved;
  return edition === "cloud" ? "dark" : "light";
}

function CoverWallStage() {
  return (
    <div className="relative hidden flex-col justify-between overflow-hidden bg-[#080B18] lg:flex lg:w-[56%]">
      {/* Refined 4-column diagonal slow-drifting real game cover gallery */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-[-3%] inset-y-[-12%] grid grid-cols-4 gap-3 -rotate-[7deg]"
      >
        {COVER_COLUMNS.map((col, colIdx) => {
          const doubled = [...col, ...col];
          return (
            <div key={colIdx} className={`flex flex-col gap-3 ${DRIFT_CLASSES[colIdx]}`}>
              {doubled.map((item, idx) => (
                <div
                  key={`${colIdx}-${idx}`}
                  className="aspect-[3/4] w-full overflow-hidden rounded-xl border border-white/10 bg-[#12182E] shadow-[0_14px_34px_-16px_rgba(0,0,0,0.88)]"
                >
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={item.src}
                    alt={item.alt}
                    loading="eager"
                    decoding="async"
                    className="h-full w-full object-cover opacity-95"
                  />
                </div>
              ))}
            </div>
          );
        })}
      </div>

      {/* Subtle atmospheric vignette keeping all 4 columns vivid & crisp */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0"
        style={{
          background:
            "radial-gradient(circle at 48% 50%, rgba(8,11,24,0.06) 0%, rgba(8,11,24,0.34) 68%, rgba(8,11,24,0.78) 100%)",
        }}
      />
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-0 top-0 h-24 bg-gradient-to-b from-[#080B18]/80 to-transparent"
      />
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-y-0 right-0 w-16 bg-gradient-to-l from-[#0B0F1E]/85 via-[#0B0F1E]/25 to-transparent"
      />
      {/* Luminous hairline vertical divider */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-y-0 right-0 w-px bg-gradient-to-b from-transparent via-[#5265FF]/35 to-transparent"
      />

      {/* Minimal top-left brand */}
      <div className="relative z-10 flex items-center gap-2.5 p-8">
        <LogoMark />
        <span className="text-[15px] font-semibold tracking-tight text-white">GamePanel Cloud</span>
      </div>

      <div className="relative z-10 h-6" />
    </div>
  );
}

interface AuthFormProps {
  edition: PortalEdition;
  mode: PortalMode;
  dark: boolean;
  centered?: boolean;
  showLogo?: boolean;
  emailAuth: boolean;
  selfRegister: boolean;
  username: string;
  email: string;
  verificationCode: string;
  password: string;
  showPassword: boolean;
  loading: boolean;
  demoUser: string | null;
  demoLoading: boolean;
  sendingCode: boolean;
  cooldown: number;
  error: string | null;
  notice: string | null;
  onModeChange: (next: PortalMode) => void;
  onOpenLiteResetModal: () => void;
  onUsernameChange: (v: string) => void;
  onEmailChange: (v: string) => void;
  onCodeChange: (v: string) => void;
  onPasswordChange: (v: string) => void;
  onTogglePassword: () => void;
  onSendCode: () => void;
  onDemoLogin: () => void;
  onSubmit: (e: FormEvent) => void;
}

function AuthForm({
  edition,
  mode,
  dark,
  centered,
  showLogo,
  emailAuth,
  selfRegister,
  username,
  email,
  verificationCode,
  password,
  showPassword,
  loading,
  demoUser,
  demoLoading,
  sendingCode,
  cooldown,
  error,
  notice,
  onModeChange,
  onOpenLiteResetModal,
  onUsernameChange,
  onEmailChange,
  onCodeChange,
  onPasswordChange,
  onTogglePassword,
  onSendCode,
  onDemoLogin,
  onSubmit,
}: AuthFormProps) {
  const { t } = useWebI18n();
  const inputCls = dark
    ? "h-11 w-full rounded-xl border border-white/12 bg-white/[0.045] pl-10 pr-3.5 text-[14px] text-white placeholder:text-[#7481A8] shadow-[inset_0_1px_0_rgba(255,255,255,0.04)] transition hover:border-white/22 focus:border-[#5B6EFF] focus:bg-white/[0.07] focus:outline-none focus:ring-4 focus:ring-[#5B6EFF]/20"
    : "h-11 w-full rounded-xl border border-[#D4DAEE] bg-white/90 pl-10 pr-3.5 text-[14px] text-[#14161F] placeholder:text-[#8E95AC] shadow-[inset_0_1px_2px_rgba(20,22,31,0.03)] transition hover:border-[#B6C0E8] focus:border-[#2B3AE8] focus:bg-white focus:outline-none focus:ring-4 focus:ring-[#2B3AE8]/14";

  const labelCls = dark
    ? "block text-[13px] font-medium text-[#B7C3E4]"
    : "block text-[13px] font-medium text-[#3D4258]";
  const iconCls = dark ? "text-[#7A87AD]" : "text-[#8A92AA]";
  const linkCls = dark
    ? "cursor-pointer font-medium text-[#8192FF] transition hover:text-[#A3B0FF]"
    : "cursor-pointer font-medium text-[#2B3AE8] transition hover:text-[#1E2BC4]";

  const isRegister = mode === "register";
  const isReset = mode === "reset";
  const showUsername = !isReset;
  const showEmail = isRegister || isReset;
  const showCode = (isRegister && emailAuth) || isReset;
  const showForgotPassword = mode === "login" && (emailAuth || edition === "lite");

  const title = isRegister
    ? t("创建账号")
    : isReset
      ? t("重置密码")
      : edition === "lite"
        ? t("登录控制台")
        : t("欢迎回来");

  const submitLabel = isRegister
    ? loading
      ? t("正在创建…")
      : t("创建账号并进入")
    : isReset
      ? loading
        ? t("正在重置…")
        : t("确认重置密码")
      : loading
        ? t("正在登录…")
        : t("进入控制台");

  const showBottomSwitch = (mode === "login" && selfRegister) || isRegister || isReset;
  const switchPrompt = isRegister ? t("已有账号？") : isReset ? t("想起密码了？") : t("还没有账号？");
  const switchActionLabel = isRegister ? t("直接登录") : isReset ? t("返回登录") : t("创建账号");
  const switchTarget: PortalMode = mode === "login" ? "register" : "login";

  return (
    <div className="w-full">
      {showLogo && (
        <div className={centered ? "mb-4 flex justify-center" : "mb-4 flex"}>
          <LogoMark className="h-9 w-9" />
        </div>
      )}

      {/* Scheme A: Fixed 0px top anchor title — zero vertical jump across modes */}
      <h1
        className={
          (centered ? "text-center " : "") +
          "text-[26px] font-bold leading-tight tracking-tight " +
          (dark ? "text-white" : "text-[#14161F]")
        }
      >
        {title}
      </h1>

      <form onSubmit={onSubmit} className="mt-6">
        {/* Username / Identifier Slot */}
        <div
          className={
            "grid transition-[grid-template-rows,opacity] duration-200 ease-out " +
            (showUsername ? "grid-rows-[1fr] opacity-100" : "grid-rows-[0fr] opacity-0")
          }
          aria-hidden={!showUsername}
        >
          <div className="overflow-hidden">
            <div className="space-y-1.5">
              <label htmlFor="portal-username" className={labelCls}>
                {isRegister ? t("用户名") : t("账号")}
              </label>
              <div className="relative">
                <User
                  className={`pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 ${iconCls}`}
                />
                <input
                  id="portal-username"
                  type="text"
                  value={username}
                  onChange={(e) => onUsernameChange(e.target.value)}
                  placeholder={isRegister ? t("字母、数字或连字符（如 alex）") : t("请输入账号 / 邮箱")}
                  autoComplete="username"
                  autoFocus
                  required={showUsername}
                  disabled={!showUsername}
                  tabIndex={showUsername ? 0 : -1}
                  className={inputCls}
                />
              </div>
            </div>
          </div>
        </div>

        {/* Email Slot (in-place smooth expand) */}
        <div
          className={
            "grid transition-[grid-template-rows,opacity] duration-200 ease-out " +
            (showEmail ? "grid-rows-[1fr] opacity-100" : "grid-rows-[0fr] opacity-0")
          }
          aria-hidden={!showEmail}
        >
          <div className="overflow-hidden">
            <div className={(isReset ? "pt-0 " : "pt-4 ") + "space-y-1.5"}>
              <label htmlFor="portal-email" className={labelCls}>
                {isReset ? t("注册邮箱") : t("邮箱")}
              </label>
              <div className="relative">
                <Mail
                  className={`pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 ${iconCls}`}
                />
                <input
                  id="portal-email"
                  type="email"
                  value={email}
                  onChange={(e) => onEmailChange(e.target.value)}
                  placeholder="name@example.com"
                  autoComplete="email"
                  required={showEmail}
                  disabled={!showEmail}
                  tabIndex={showEmail ? 0 : -1}
                  className={inputCls}
                />
              </div>
            </div>
          </div>
        </div>

        {/* Verification Code Slot (in-place smooth expand when mail enabled) */}
        <div
          className={
            "grid transition-[grid-template-rows,opacity] duration-200 ease-out " +
            (showCode ? "grid-rows-[1fr] opacity-100" : "grid-rows-[0fr] opacity-0")
          }
          aria-hidden={!showCode}
        >
          <div className="overflow-hidden">
            <div className="space-y-1.5 pt-4">
              <label htmlFor="portal-code" className={labelCls}>
                {t("邮箱验证码")}
              </label>
              <div className="flex items-center gap-2">
                <div className="relative flex-1">
                  <KeyRound
                    className={`pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 ${iconCls}`}
                  />
                  <input
                    id="portal-code"
                    type="text"
                    inputMode="numeric"
                    maxLength={6}
                    value={verificationCode}
                    onChange={(e) => onCodeChange(e.target.value.replace(/\D/g, "").slice(0, 6))}
                    placeholder={t("6 位数字验证码")}
                    autoComplete="one-time-code"
                    required={showCode}
                    disabled={!showCode}
                    tabIndex={showCode ? 0 : -1}
                    className={`${inputCls} font-mono tracking-[0.18em]`}
                  />
                </div>
                <button
                  type="button"
                  disabled={!showCode || sendingCode || cooldown > 0}
                  tabIndex={showCode ? 0 : -1}
                  onClick={onSendCode}
                  className={
                    "h-11 shrink-0 cursor-pointer rounded-xl border px-3.5 text-[13px] font-medium transition disabled:cursor-not-allowed disabled:opacity-55 " +
                    (dark
                      ? "border-white/14 bg-white/[0.06] text-white/90 hover:bg-white/[0.11]"
                      : "border-[#D4DAEE] bg-white text-[#2B3AE8] hover:border-[#B6C0E8] hover:bg-[#F6F8FF]")
                  }
                >
                  {sendingCode ? t("发送中…") : cooldown > 0 ? `${cooldown}s` : t("获取验证码")}
                </button>
              </div>
            </div>
          </div>
        </div>

        {/* Password Field */}
        <div className="space-y-1.5 pt-4">
          <div className="flex items-center justify-between gap-2">
            <label htmlFor="portal-password" className={labelCls}>
              {isReset ? t("新密码") : isRegister ? t("设置密码") : t("密码")}
            </label>
            {showForgotPassword && (
              <button
                type="button"
                onClick={() => {
                  if (emailAuth) {
                    onModeChange("reset");
                  } else {
                    onOpenLiteResetModal();
                  }
                }}
                className={
                  "cursor-pointer text-xs transition " +
                  (dark ? "text-[#8E9CC4] hover:text-white" : "text-[#6D748B] hover:text-[#2B3AE8]")
                }
              >
                {t("忘记密码？")}
              </button>
            )}
          </div>
          <div className="relative">
            <Lock className={`pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 ${iconCls}`} />
            <input
              id="portal-password"
              type={showPassword ? "text" : "password"}
              value={password}
              onChange={(e) => onPasswordChange(e.target.value)}
              placeholder={mode === "login" ? t("请输入密码") : t("至少 8 位字符")}
              autoComplete={mode === "login" ? "current-password" : "new-password"}
              minLength={mode === "login" ? undefined : 8}
              required
              className={`${inputCls} pr-10`}
            />
            <button
              type="button"
              onClick={onTogglePassword}
              aria-label={showPassword ? t("隐藏密码") : t("显示密码")}
              className={
                "absolute right-2.5 top-1/2 -translate-y-1/2 cursor-pointer rounded-lg p-1.5 transition " +
                (dark ? "text-[#8C99BD] hover:text-white" : "text-[#8A90A6] hover:text-[#14161F]")
              }
            >
              {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
            </button>
          </div>
        </div>

        {notice && (
          <div
            role="status"
            className={
              "mt-4 rounded-xl border px-3.5 py-2.5 text-[13px] leading-relaxed " +
              (dark
                ? "border-emerald-400/30 bg-emerald-500/12 text-emerald-200"
                : "border-emerald-200 bg-emerald-50 text-emerald-800")
            }
          >
            {notice}
          </div>
        )}

        {error && (
          <div
            role="alert"
            className={
              "mt-4 rounded-xl border px-3.5 py-2.5 text-[13px] leading-relaxed " +
              (dark
                ? "border-rose-400/30 bg-rose-500/12 text-rose-200"
                : "border-[#F5C2C0] bg-[#FFF5F5] text-[#C8232C]")
            }
          >
            {error}
          </div>
        )}

        <div className="space-y-2.5 pt-5">
          <button
            type="submit"
            disabled={loading || demoLoading}
            className="relative inline-flex h-11 w-full cursor-pointer items-center justify-center gap-2 overflow-hidden rounded-xl bg-gradient-to-b from-[#3446F5] to-[#2635DF] text-[14px] font-medium text-white shadow-[0_14px_30px_-12px_rgba(43,58,232,0.78),inset_0_1px_0_rgba(255,255,255,0.28)] transition hover:from-[#3D4FFF] hover:to-[#2B3AE8] active:scale-[0.99] disabled:cursor-not-allowed disabled:opacity-60"
          >
            {loading && <Loader2 className="h-4 w-4 animate-spin" />}
            <span>{submitLabel}</span>
          </button>

          {mode === "login" && demoUser && (
            <button
              type="button"
              onClick={onDemoLogin}
              disabled={loading || demoLoading}
              className={
                "inline-flex h-11 w-full cursor-pointer items-center justify-center gap-2 rounded-xl border text-[14px] font-medium transition active:scale-[0.99] disabled:cursor-not-allowed disabled:opacity-60 " +
                (dark
                  ? "border-white/14 bg-white/[0.05] text-[#DCE3FF] hover:border-[#6F82FF]/60 hover:bg-white/[0.09]"
                  : "border-[#D4DAEE] bg-white/90 text-[#2B3AE8] hover:border-[#2B3AE8]/45 hover:bg-[#F3F5FE]")
              }
            >
              {demoLoading && <Loader2 className="h-4 w-4 animate-spin" />}
              <span>{demoLoading ? t("正在进入演示…") : t("游客体验")}</span>
            </button>
          )}
        </div>

        {/* Scheme A: Symmetrical bottom action line */}
        {showBottomSwitch && (
          <div
            className={
              "mt-5 flex h-5 items-center justify-center gap-1.5 text-[13px] " +
              (dark ? "text-[#8E9CC4]" : "text-[#6D748B]")
            }
          >
            <span>{switchPrompt}</span>
            <button type="button" onClick={() => onModeChange(switchTarget)} className={linkCls}>
              {switchActionLabel}
            </button>
          </div>
        )}
      </form>
    </div>
  );
}

function LiteResetModal({
  open,
  dark,
  onClose,
}: {
  open: boolean;
  dark: boolean;
  onClose: () => void;
}) {
  const { t } = useWebI18n();
  const [copied, setCopied] = useState(false);

  if (!open) return null;

  const copyCommand = async () => {
    try {
      await navigator.clipboard.writeText(LITE_RESET_CMD);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      // ignore clipboard restrictions
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 px-4 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-labelledby="lite-reset-title"
      onClick={onClose}
    >
      <div
        className={
          "w-full max-w-[440px] rounded-2xl border p-6 shadow-2xl " +
          (dark
            ? "border-white/14 bg-[#11172B] text-white"
            : "border-[#E2E6F4] bg-white text-[#14161F]")
        }
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Terminal className="h-4 w-4 text-[#3446F5]" />
            <h2 id="lite-reset-title" className="text-[16px] font-semibold">
              {t("重置本机账号密码")}
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={t("关闭")}
            className={
              "cursor-pointer rounded-lg p-1.5 transition " +
              (dark ? "text-[#8E9CC4] hover:bg-white/10 hover:text-white" : "text-[#6D748B] hover:bg-[#F3F5FB]")
            }
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <p className={"mt-3 text-[13px] leading-relaxed " + (dark ? "text-[#A7B3D6]" : "text-[#5B6075]")}>
          {t("当前实例尚未配置邮件服务。如为普通成员，请联系管理员在控制台重置；如为管理员本人，可在宿主机终端执行以下命令重置密码：")}
        </p>

        <div
          className={
            "mt-4 flex items-center justify-between gap-2 rounded-xl border px-3.5 py-2.5 font-mono text-[12px] " +
            (dark
              ? "border-white/12 bg-black/35 text-[#CBD5F5]"
              : "border-[#E1E5F2] bg-[#F7F8FC] text-[#1D243D]")
          }
        >
          <code className="overflow-x-auto whitespace-nowrap">{LITE_RESET_CMD}</code>
          <button
            type="button"
            onClick={() => void copyCommand()}
            className={
              "inline-flex shrink-0 cursor-pointer items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-sans font-medium transition " +
              (dark
                ? "bg-white/10 text-white hover:bg-white/16"
                : "bg-white text-[#2B3AE8] shadow-xs hover:bg-[#EEF1FF]")
            }
          >
            {copied ? <Check className="h-3.5 w-3.5 text-emerald-500" /> : <Copy className="h-3.5 w-3.5" />}
            <span>{copied ? t("已复制") : t("复制")}</span>
          </button>
        </div>

        <p className={"mt-3 text-[12px] leading-relaxed " + (dark ? "text-[#7A87AD]" : "text-[#8A90A6]")}>
          {t("提示：如需重置其他账号可将")} <code className="font-mono">--user admin</code> {t("替换为对应用户名；也可在「系统设置 → 邮件服务」配置发信通道以开启邮箱找回密码。")}
        </p>

        <div className="mt-5 flex justify-end">
          <button
            type="button"
            onClick={onClose}
            className="h-9 cursor-pointer rounded-lg bg-[#2B3AE8] px-4 text-[13px] font-medium text-white transition hover:bg-[#2330C7]"
          >
            {t("知道了")}
          </button>
        </div>
      </div>
    </div>
  );
}

export default function AuthPortal() {
  const router = useRouter();
  const { locale, toggleLocale, t } = useWebI18n();
  const localizedSiteUrl = locale === "en" ? `${SITE_URL}/en` : SITE_URL;
  const localizedDocsUrl = locale === "en" ? `${SITE_URL}/en/docs` : DOCS_URL;
  const [edition, setEdition] = useState<PortalEdition>("cloud");
  const [editionReady, setEditionReady] = useState(false);
  const [emailAuth, setEmailAuth] = useState(false);
  const [selfRegister, setSelfRegister] = useState(false);
  const [theme, setTheme] = useState<PortalTheme>("dark");
  const [wallpaperUrl, setWallpaperUrl] = useState<string>("");
  const [checkingAuth, setCheckingAuth] = useState(true);

  const [mode, setMode] = useState<PortalMode>("login");
  const [liteResetModalOpen, setLiteResetModalOpen] = useState(false);

  const [username, setUsername] = useState("");
  const [email, setEmail] = useState("");
  const [verificationCode, setVerificationCode] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [demoUser, setDemoUser] = useState<string | null>(null);
  const [demoLoading, setDemoLoading] = useState(false);
  const autoDemoTriggeredRef = useRef(false);
  const [sendingCode, setSendingCode] = useState(false);
  const [cooldown, setCooldown] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    if (readToken()) {
      router.replace(safeNextTarget());
      return;
    }
    setCheckingAuth(false);

    const cached = readCachedEdition();
    if (cached) {
      setEdition(cached);
      setTheme(readInitialTheme(cached));
      setEditionReady(true);
    }

    let cancelled = false;
    const savedWp = readSavedWallpaperMode();
    if (savedWp === "sky" || savedWp === "forest") {
      setWallpaperUrl(PRESET_WALLPAPER_URLS[savedWp]);
    } else if (savedWp === "custom") {
      void readCustomWallpaperFromIDB().then((url) => {
        if (!cancelled && url) setWallpaperUrl(url);
      });
    } else {
      setWallpaperUrl("");
    }

    fetch("/apis/meta/v1/capabilities", { cache: "no-store" })
      .then((res) => (res.ok ? (res.json() as Promise<PlatformCapabilities>) : null))
      .then((data) => {
        if (cancelled) return;
        const resolved: PortalEdition = data?.edition === "lite" ? "lite" : "cloud";
        setEdition(resolved);
        setTheme(readInitialTheme(resolved));
        setEmailAuth(Boolean(data?.features?.emailAuth));
        setSelfRegister(resolved === "cloud" && data?.features?.selfRegister === true);
        setEditionReady(true);
        window.sessionStorage.setItem(EDITION_CACHE_KEY, resolved);
        document.title = resolved === "lite" ? "GamePanel Lite" : "GamePanel Cloud";
      })
      .catch(() => {
        if (!cancelled) {
          setTheme(readInitialTheme("cloud"));
          setSelfRegister(false);
          setEditionReady(true);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [router]);

  useEffect(() => {
    if (cooldown <= 0) return;
    const id = window.setInterval(() => {
      setCooldown((prev) => (prev <= 1 ? 0 : prev - 1));
    }, 1000);
    return () => window.clearInterval(id);
  }, [cooldown]);

  const handleDemoLogin = useCallback(async () => {
    setError(null);
    setNotice(null);
    setDemoLoading(true);
    try {
      const res = await fetch("/api/demo-login", { method: "POST", cache: "no-store" });
      const body = await res.json().catch(() => ({}));
      if (!res.ok || !body?.token) {
        setError(
          localizeApiError(
            typeof body?.message === "string" ? body.message : "",
            res.status,
            t("演示账号登录失败，请稍后重试"),
            typeof body?.reason === "string" ? body.reason : undefined,
          ),
        );
        return;
      }
      saveSession({
        token: body.token,
        sessionName: typeof body?.sessionName === "string" ? body.sessionName : undefined,
        userName: typeof body?.userName === "string" && body.userName ? body.userName : "viewer",
      });
      router.replace(safeNextTarget());
    } catch {
      setError(t("网络连接失败，请检查网络后重试"));
    } finally {
      setDemoLoading(false);
    }
  }, [router, t]);

  useEffect(() => {
    if (checkingAuth) return;
    let cancelled = false;
    fetch("/api/demo-login", { cache: "no-store" })
      .then((res) => (res.ok ? (res.json() as Promise<{ enabled?: boolean; username?: string }>) : null))
      .then((data) => {
        if (cancelled || !data?.enabled || !data.username) return;
        setDemoUser(data.username);
        const wantsAutoDemo = new URLSearchParams(window.location.search).get("demo") === "1";
        if (wantsAutoDemo && !autoDemoTriggeredRef.current) {
          autoDemoTriggeredRef.current = true;
          void handleDemoLogin();
        }
      })
      .catch(() => {
        // Optional demo login probe; ignored on self-hosted setups.
      });
    return () => {
      cancelled = true;
    };
  }, [checkingAuth, handleDemoLogin]);

  const switchMode = (next: PortalMode) => {
    setMode(next);
    setError(null);
    setNotice(null);
    setPassword("");
    setVerificationCode("");
  };

  const toggleTheme = () => {
    const next: PortalTheme = theme === "dark" ? "light" : "dark";
    setTheme(next);
    window.localStorage.setItem(PORTAL_THEME_KEY, next);
  };

  const authJsonHeaders = () => ({
    "Content-Type": "application/json",
    "Accept-Language": getWebLocale() === "en" ? "en" : "zh-CN",
  });

  async function loginWithCredentials(identifier: string, pwd: string) {
    const res = await fetch("/apis/iam.gamepanel.io/v1/sessions", {
      method: "POST",
      headers: authJsonHeaders(),
      body: JSON.stringify({
        apiVersion: "iam.gamepanel.io/v1",
        kind: "Session",
        subjectKind: "User",
        identifier: identifier.trim(),
        username: identifier.trim(),
        password: pwd,
      }),
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) {
      const raw = body?.message || body?.error || "";
      setError(formatServerError(String(raw), res.status, t("登录失败，请检查账号和密码")));
      return;
    }
    const token = body?.token;
    if (!token) {
      setError(t("登录失败：服务端没有返回会话凭证，请稍后重试"));
      return;
    }
    saveSession({
      token,
      sessionName: typeof body?.metadata?.name === "string" ? body.metadata.name : undefined,
      userName:
        body?.user?.metadata?.name ||
        (typeof body?.user === "string" ? body.user : "") ||
        identifier.trim(),
    });
    router.replace(safeNextTarget());
  }

  async function handleSendCode() {
    setError(null);
    setNotice(null);
    const trimmedEmail = email.trim();
    if (!trimmedEmail || !trimmedEmail.includes("@")) {
      setError(t("请先输入有效的邮箱地址"));
      return;
    }
    setSendingCode(true);
    try {
      const purpose = mode === "reset" ? "reset_password" : "register";
      const res = await fetch("/apis/iam.gamepanel.io/v1/verificationcodes", {
        method: "POST",
        headers: authJsonHeaders(),
        body: JSON.stringify({
          apiVersion: "iam.gamepanel.io/v1",
          kind: "VerificationCode",
          email: trimmedEmail,
          purpose,
        }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        const raw = body?.message || body?.error || "";
        setError(formatServerError(String(raw), res.status, t("验证码发送失败，请稍后重试")));
        return;
      }
      setCooldown(typeof body?.cooldownSeconds === "number" ? body.cooldownSeconds : 60);
      setNotice(
        typeof body?.message === "string" && body.message
          ? formatServerError(body.message)
          : t("验证码已发送，请查收邮箱"),
      );
    } catch (err) {
      setError(err instanceof Error ? formatServerError(err.message) : t("网络连接失败，请稍后重试"));
    } finally {
      setSendingCode(false);
    }
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setNotice(null);
    setLoading(true);
    try {
      if (mode === "login") {
        await loginWithCredentials(username, password);
        return;
      }

      if (mode === "register") {
        const res = await fetch("/apis/iam.gamepanel.io/v1/users", {
          method: "POST",
          headers: authJsonHeaders(),
          body: JSON.stringify({
            apiVersion: "iam.gamepanel.io/v1",
            kind: "User",
            metadata: { name: username.trim() },
            spec: {
              email: email.trim(),
              password,
              verificationCode: emailAuth ? verificationCode.trim() : undefined,
            },
          }),
        });
        const body = await res.json().catch(() => ({}));
        if (!res.ok) {
          const raw = body?.message || body?.error || "";
          setError(formatServerError(String(raw), res.status, t("注册失败")));
          return;
        }
        await loginWithCredentials(username.trim(), password);
        return;
      }

      const res = await fetch("/apis/iam.gamepanel.io/v1/passwordresets", {
        method: "POST",
        headers: authJsonHeaders(),
        body: JSON.stringify({
          apiVersion: "iam.gamepanel.io/v1",
          kind: "PasswordReset",
          email: email.trim(),
          verificationCode: verificationCode.trim(),
          newPassword: password,
        }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        const raw = body?.message || body?.error || "";
        setError(formatServerError(String(raw), res.status, t("重置密码失败")));
        return;
      }
      setUsername(email.trim());
      setMode("login");
      setPassword("");
      setVerificationCode("");
      setNotice(t("密码已重置，请使用新密码登录"));
    } catch (err) {
      setError(err instanceof Error ? formatServerError(err.message) : t("网络连接失败，请检查网络后重试"));
    } finally {
      setLoading(false);
    }
  }

  if (checkingAuth || !editionReady) {
    return <div className="min-h-[100dvh] bg-[#0B0F1E]" />;
  }

  const dark = theme === "dark";

  if (edition === "lite") {
    const hasWallpaper = Boolean(wallpaperUrl);
    const ambientBg = dark
      ? {
          backgroundColor: "#0B0F1E",
          backgroundImage:
            "radial-gradient(circle at 50% 18%, rgba(66, 86, 255, 0.18), transparent 48%), radial-gradient(rgba(255,255,255,0.06) 1px, transparent 1px)",
          backgroundSize: "100% 100%, 24px 24px",
        }
      : {
          backgroundColor: "#F5F7FC",
          backgroundImage:
            "radial-gradient(circle at 50% 14%, rgba(43, 58, 232, 0.11), transparent 48%), radial-gradient(rgba(20,22,31,0.06) 1px, transparent 1px)",
          backgroundSize: "100% 100%, 24px 24px",
        };

    return (
      <div
        className="relative flex min-h-[100dvh] flex-col justify-between overflow-hidden antialiased transition-colors"
        style={!hasWallpaper ? ambientBg : undefined}
      >
        {hasWallpaper && (
          <>
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-0 bg-cover bg-center"
              style={{ backgroundImage: `url(${wallpaperUrl})` }}
            />
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-0 transition-colors duration-300"
              style={{
                background: dark
                  ? "linear-gradient(105deg, rgba(9,13,28,0.72) 0%, rgba(11,16,34,0.48) 52%, rgba(9,13,28,0.62) 100%)"
                  : "linear-gradient(105deg, rgba(255,255,255,0.28) 0%, rgba(255,255,255,0.08) 55%, rgba(20,26,46,0.16) 100%)",
              }}
            />
          </>
        )}

        {/* Borderless top bar (no anonymous wallpaper switcher) */}
        <header className="relative z-10 flex items-center justify-between gap-2 px-4 py-4 sm:px-9 sm:py-5">
          <div className="flex items-center gap-2.5">
            <LogoMark />
            <span
              className={
                "text-[15px] font-semibold tracking-tight " +
                (dark
                  ? "text-white"
                  : hasWallpaper
                    ? "text-[#14161F] drop-shadow-[0_1px_10px_rgba(255,255,255,0.85)]"
                    : "text-[#14161F]")
              }
            >
              GamePanel Lite
            </span>
          </div>
          <div className="flex items-center gap-2 text-xs">
            <button
              type="button"
              onClick={toggleLocale}
              aria-label={t("切换语言")}
              title={locale === "zh" ? t("切换为 English") : t("切换为 简体中文")}
              className={
                "inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded-lg border backdrop-blur-md transition " +
                (dark
                  ? "border-white/14 bg-white/[0.06] text-white/85 hover:bg-white/[0.12]"
                  : hasWallpaper
                    ? "border-white/75 bg-white/60 text-[#2C334A] hover:bg-white/85"
                    : "border-[#DCE1F2] bg-white/80 text-[#3D4258] hover:bg-white")
              }
            >
              <Languages className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={toggleTheme}
              aria-label={t("切换明暗主题")}
              className={
                "inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded-lg border backdrop-blur-md transition " +
                (dark
                  ? "border-white/14 bg-white/[0.06] text-white/85 hover:bg-white/[0.12]"
                  : hasWallpaper
                    ? "border-white/75 bg-white/60 text-[#2C334A] hover:bg-white/85"
                    : "border-[#DCE1F2] bg-white/80 text-[#3D4258] hover:bg-white")
              }
            >
              {dark ? <Sun className="h-3.5 w-3.5" /> : <Moon className="h-3.5 w-3.5" />}
            </button>
            <a
              href={localizedSiteUrl}
              target="_blank"
              rel="noreferrer"
              className={
                "inline-flex h-8 items-center gap-1 rounded-lg border px-2.5 font-medium backdrop-blur-md transition " +
                (dark
                  ? "border-white/14 bg-white/[0.06] text-white/85 hover:bg-white/[0.12]"
                  : hasWallpaper
                    ? "border-white/75 bg-white/60 text-[#2C334A] hover:bg-white/85"
                    : "border-[#DCE1F2] bg-white/80 text-[#3D4258] hover:bg-white")
              }
            >
              <span>{t("官网")}</span>
              <ArrowUpRight className="h-3.5 w-3.5" />
            </a>
            <a
              href={localizedDocsUrl}
              target="_blank"
              rel="noreferrer"
              className={
                "inline-flex h-8 items-center gap-1 rounded-lg border px-2.5 font-medium backdrop-blur-md transition " +
                (dark
                  ? "border-white/14 bg-white/[0.06] text-white/85 hover:bg-white/[0.12]"
                  : hasWallpaper
                    ? "border-white/75 bg-white/60 text-[#2C334A] hover:bg-white/85"
                    : "border-[#DCE1F2] bg-white/80 text-[#3D4258] hover:bg-white")
              }
            >
              <span>{t("文档")}</span>
              <ArrowUpRight className="h-3.5 w-3.5" />
            </a>
          </div>
        </header>

        {/* Adaptive layout: golden-left asymmetric when wallpaper is active; centered when no wallpaper */}
        <main
          className={
            "relative z-10 my-auto w-full px-4 py-6 sm:px-5 sm:py-8 " +
            (hasWallpaper ? "mx-auto max-w-[404px] lg:mx-0 lg:ml-[9%] xl:ml-[11%]" : "mx-auto max-w-[404px]")
          }
        >
          <div
            className={
              "relative overflow-hidden rounded-[24px] border p-5 backdrop-blur-2xl transition-colors sm:p-8 " +
              (dark
                ? hasWallpaper
                  ? "border-white/16 bg-[#0E1428]/68 shadow-[0_32px_80px_-24px_rgba(0,0,0,0.85)]"
                  : "border-white/12 bg-[#11172B]/85 shadow-[0_30px_70px_-24px_rgba(0,0,0,0.75)]"
                : hasWallpaper
                  ? "border-white/80 bg-white/66 shadow-[0_28px_72px_-24px_rgba(20,28,60,0.24)]"
                  : "border-[#E2E6F4] bg-white/92 shadow-[0_24px_60px_-28px_rgba(20,28,60,0.16)]")
            }
          >
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-x-10 top-0 h-px bg-gradient-to-r from-transparent via-white/75 to-transparent"
            />
            <AuthForm
              edition="lite"
              mode={mode}
              dark={dark}
              centered={!hasWallpaper}
              showLogo
              emailAuth={emailAuth}
              selfRegister={false}
              username={username}
              email={email}
              verificationCode={verificationCode}
              password={password}
              showPassword={showPassword}
              loading={loading}
              demoUser={demoUser}
              demoLoading={demoLoading}
              sendingCode={sendingCode}
              cooldown={cooldown}
              error={error}
              notice={notice}
              onModeChange={switchMode}
              onOpenLiteResetModal={() => setLiteResetModalOpen(true)}
              onUsernameChange={setUsername}
              onEmailChange={setEmail}
              onCodeChange={setVerificationCode}
              onPasswordChange={setPassword}
              onTogglePassword={() => setShowPassword((v) => !v)}
              onSendCode={() => void handleSendCode()}
              onDemoLogin={() => void handleDemoLogin()}
              onSubmit={handleSubmit}
            />
          </div>

          <div
            className={
              "mt-4 flex flex-wrap items-center justify-center gap-x-3 gap-y-1.5 text-xs " +
              (dark
                ? "text-white/75"
                : hasWallpaper
                  ? "text-[#1E2438]/90 drop-shadow-[0_1px_6px_rgba(255,255,255,0.85)]"
                  : "text-[#6D748B]")
            }
          >
            <a
              href={DESKTOP_DOWNLOAD_URL}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1.5 transition hover:opacity-100 hover:underline"
            >
              <Monitor className="h-[13.5px] w-[13.5px] opacity-80" />
              <span>{t("下载桌面端")}</span>
            </a>
            <span className="opacity-40">·</span>
            <a
              href={CHANGELOG_URL}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1.5 transition hover:opacity-100 hover:underline"
            >
              <FileText className="h-[13.5px] w-[13.5px] opacity-80" />
              <span>{t("更新日志")}</span>
            </a>
            <span className="opacity-40">·</span>
            <a
              href={LITE_GITHUB_URL}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1.5 transition hover:opacity-100 hover:underline"
            >
              <GitHubIcon className="h-[13.5px] w-[13.5px] opacity-80" />
              <span>GitHub</span>
            </a>
          </div>
        </main>

        <div className="relative z-10 h-6" />

        <LiteResetModal open={liteResetModalOpen} dark={dark} onClose={() => setLiteResetModalOpen(false)} />
      </div>
    );
  }

  // Cloud Edition: 4-col Diagonal Real Game Cover Gallery + Atmospheric Textured Auth Surface
  const cloudRightStyle = dark
    ? {
        backgroundColor: "#0B0F1E",
        backgroundImage:
          "radial-gradient(circle at 50% 8%, rgba(62, 82, 255, 0.16), transparent 46%), radial-gradient(rgba(255,255,255,0.05) 1px, transparent 1px)",
        backgroundSize: "100% 100%, 24px 24px",
      }
    : {
        backgroundColor: "#FAFBFD",
        backgroundImage:
          "radial-gradient(circle at 50% 6%, rgba(43, 58, 232, 0.08), transparent 44%), radial-gradient(rgba(20,22,31,0.05) 1px, transparent 1px)",
        backgroundSize: "100% 100%, 24px 24px",
      };

  return (
    <div className="flex min-h-[100dvh] w-full antialiased">
      <CoverWallStage />

      <div
        className={
          "relative flex min-h-[100dvh] flex-1 flex-col transition-colors lg:w-[44%] " +
          (dark ? "text-white" : "text-[#14161F]")
        }
        style={cloudRightStyle}
      >
        <header className="flex items-center justify-between px-6 py-6 sm:px-9">
          <div className="flex items-center gap-2.5 lg:invisible">
            <LogoMark />
            <span className="text-[15px] font-semibold tracking-tight">GamePanel Cloud</span>
          </div>
          <div
            className={
              "flex items-center gap-2 text-[13px] " +
              (dark ? "text-[#94A0C0]" : "text-[#5B6075]")
            }
          >
            <button
              type="button"
              onClick={toggleLocale}
              aria-label={t("切换语言")}
              title={locale === "zh" ? t("切换为 English") : t("切换为 简体中文")}
              className={
                "inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded-lg transition " +
                (dark ? "hover:bg-white/8 hover:text-white" : "hover:bg-[#EEF1FA] hover:text-[#14161F]")
              }
            >
              <Languages className="h-4 w-4" />
            </button>
            <button
              type="button"
              onClick={toggleTheme}
              aria-label={t("切换明暗主题")}
              className={
                "inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded-lg transition " +
                (dark ? "hover:bg-white/8 hover:text-white" : "hover:bg-[#EEF1FA] hover:text-[#14161F]")
              }
            >
              {dark ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
            </button>
          </div>
        </header>

        <main className="mx-auto flex w-full max-w-[380px] flex-1 flex-col px-4 pb-10 pt-6 sm:px-6 sm:pb-12 sm:pt-[17vh]">
          <AuthForm
            edition="cloud"
            mode={mode}
            dark={dark}
            emailAuth={emailAuth}
            selfRegister={selfRegister}
            username={username}
            email={email}
            verificationCode={verificationCode}
            password={password}
            showPassword={showPassword}
            loading={loading}
            demoUser={demoUser}
            demoLoading={demoLoading}
            sendingCode={sendingCode}
            cooldown={cooldown}
            error={error}
            notice={notice}
            onModeChange={switchMode}
            onOpenLiteResetModal={() => {}}
            onUsernameChange={setUsername}
            onEmailChange={setEmail}
            onCodeChange={setVerificationCode}
            onPasswordChange={setPassword}
            onTogglePassword={() => setShowPassword((v) => !v)}
            onSendCode={() => void handleSendCode()}
            onDemoLogin={() => void handleDemoLogin()}
            onSubmit={handleSubmit}
          />
        </main>

        <footer
          className={
            "px-6 pb-6 text-center text-xs " +
            (dark ? "text-[#596588]" : "text-[#9AA1B8]")
          }
        >
          © GamePanel Cloud
        </footer>
      </div>
    </div>
  );
}
