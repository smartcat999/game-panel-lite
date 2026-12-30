import { getWebLocale, trWeb, trfWeb } from "@/app/lib/i18n";
import { formatErrorReason } from "@/app/lib/i18n/error_reasons";

export const TOKEN_STORAGE_KEY = "gp_session_token";
export const USER_STORAGE_KEY = "gp_session_user";
export const SESSION_STORAGE_KEY = "gp_session_name";
export const TENANT_STORAGE_KEY = "gp_selected_tenant";

export class ApiError extends Error {
  status: number;
  reason?: string;
  details?: Record<string, string>;
  constructor(message: string, status: number, reason?: string, details?: Record<string, string>) {
    super(message);
    this.status = status;
    this.reason = reason;
    this.details = details;
  }
}

export function readToken(): string | null {
  if (typeof window === "undefined") return null;
  return localStorage.getItem(TOKEN_STORAGE_KEY);
}

export function parseTokenClaims(token: string | null): { sid?: string; sub?: string } {
  if (!token) return {};
  const parts = token.split(".");
  if (parts.length !== 3 || !parts[1]) return {};
  try {
    const b64 = parts[1].replace(/-/g, "+").replace(/_/g, "/");
    const padded = b64 + "=".repeat((4 - (b64.length % 4)) % 4);
    const bin = atob(padded);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) {
      bytes[i] = bin.charCodeAt(i);
    }
    const payload = JSON.parse(new TextDecoder().decode(bytes)) as Record<string, unknown>;
    const sid =
      typeof payload.sid === "string" && payload.sid
        ? payload.sid
        : typeof payload.jti === "string" && payload.jti
          ? payload.jti
          : undefined;
    const sub = typeof payload.sub === "string" && payload.sub ? payload.sub : undefined;
    return { sid, sub };
  } catch {
    return {};
  }
}

export function readSessionName(tokenOverride?: string | null): string {
  if (typeof window === "undefined") return "";
  const stored = (localStorage.getItem(SESSION_STORAGE_KEY) || "").trim();
  if (stored) return stored;
  const sid = parseTokenClaims(tokenOverride ?? readToken()).sid || "";
  if (sid) localStorage.setItem(SESSION_STORAGE_KEY, sid);
  return sid;
}

export function readUserName(tokenOverride?: string | null): string {
  if (typeof window === "undefined") return "";
  const stored = (localStorage.getItem(USER_STORAGE_KEY) || "").trim();
  if (stored) return stored;
  const sub = parseTokenClaims(tokenOverride ?? readToken()).sub || "";
  if (sub) localStorage.setItem(USER_STORAGE_KEY, sub);
  return sub;
}

export function saveSession(opts: { token: string; userName?: string; sessionName?: string }) {
  if (typeof window === "undefined") return;
  localStorage.setItem(TOKEN_STORAGE_KEY, opts.token);
  const claims = parseTokenClaims(opts.token);
  const resolvedUser = (opts.userName || claims.sub || "").trim();
  if (resolvedUser) localStorage.setItem(USER_STORAGE_KEY, resolvedUser);
  else localStorage.removeItem(USER_STORAGE_KEY);
  const resolvedSession = (opts.sessionName || claims.sid || "").trim();
  if (resolvedSession) localStorage.setItem(SESSION_STORAGE_KEY, resolvedSession);
  else localStorage.removeItem(SESSION_STORAGE_KEY);
}

export function clearSession() {
  localStorage.removeItem(TOKEN_STORAGE_KEY);
  localStorage.removeItem(USER_STORAGE_KEY);
  localStorage.removeItem(SESSION_STORAGE_KEY);
}

const BILINGUAL_BACKEND_MESSAGES: Array<[RegExp, { zh: string; en: string }]> = [
  [
    /mail service is not configured|邮件服务尚未配置，暂不支持发送邮箱验证码/i,
    { zh: "邮件服务尚未配置，暂不支持发送邮箱验证码", en: "Mail service is not configured" },
  ],
  [
    /invalid or expired verification code|验证码错误或已过期/i,
    { zh: "验证码错误或已过期", en: "Invalid or expired verification code" },
  ],
  [
    /verification code must be 6 digits|请输入\s*6\s*位邮箱验证码/i,
    { zh: "请输入 6 位邮箱验证码", en: "Verification code must be 6 digits" },
  ],
  [
    /too many verification code requests,?\s*try again later|验证码发送次数已达上限，请稍后再试/i,
    { zh: "验证码发送次数已达上限，请稍后再试", en: "Too many requests. Try again later." },
  ],
  [
    /too many verification attempts,?\s*try again later|验证请求过于频繁，请稍后重试/i,
    { zh: "验证请求过于频繁，请稍后重试", en: "Too many verification attempts. Try again later." },
  ],
  [
    /too many password verification attempts,?\s*try again later|密码验证尝试过于频繁，请稍后再试/i,
    { zh: "密码验证尝试过于频繁，请稍后再试", en: "Too many password attempts. Try again later." },
  ],
  [
    /sending too frequently|wait 60 seconds|发送过于频繁，请\s*60\s*秒后再试/i,
    { zh: "发送过于频繁，请 60 秒后再试", en: "Too many requests. Wait 60 seconds and try again." },
  ],
  [
    /too many requests,?\s*try again later|请求过于频繁，请稍后再试/i,
    { zh: "请求过于频繁，请稍后再试", en: "Too many requests. Try again later." },
  ],
  [
    /email is already registered|该邮箱已被注册/i,
    { zh: "该邮箱已被注册", en: "This email is already registered" },
  ],
  [
    /new email must differ from current email|新邮箱不能与当前邮箱相同/i,
    { zh: "新邮箱不能与当前邮箱相同", en: "New email must be different from your current email" },
  ],
  [
    /email is already used by another account|该邮箱已被其他账号使用/i,
    { zh: "该邮箱已被其他账号使用", en: "This email is already linked to another account" },
  ],
  [
    /current password verification required|请先验证当前登录密码/i,
    { zh: "请先验证当前登录密码", en: "Verify your current password first" },
  ],
  [
    /password verification expired,?\s*verify again|身份验证已过期，请重新验证当前密码/i,
    { zh: "身份验证已过期，请重新验证当前密码", en: "Verification expired. Verify your password again." },
  ],
  [
    /current password is incorrect|当前密码不正确/i,
    { zh: "当前密码不正确", en: "Current password is incorrect" },
  ],
  [
    /self[- ]registration is disabled|当前站点未开放自助注册/i,
    { zh: "当前站点未开放自助注册", en: "Self-registration is disabled on this site" },
  ],
  [
    /account not found|^账号不存在$/i,
    { zh: "账号不存在", en: "Account not found" },
  ],
  [
    /(?:sign in|authentication) required|请先登录后再进行操作/i,
    { zh: "请先登录后再进行操作", en: "Sign in to continue" },
  ],
  [
    /operation not allowed for current identity|当前身份不支持此操作/i,
    { zh: "当前身份不支持此操作", en: "This operation is not supported for your account type" },
  ],
  [
    /failed to send verification email|验证码邮件发送失败/i,
    { zh: "验证码邮件发送失败，请稍后重试", en: "Failed to send verification email. Try again later." },
  ],
  [
    /if this email is registered,\s*a verification code has been sent|如果该邮箱已注册，验证码已发送至收件箱/i,
    { zh: "如果该邮箱已注册，验证码已发送至收件箱", en: "If this email is registered, a verification code has been sent" },
  ],
  [
    /verification code sent to your new email|验证码已发送，请查收新邮箱/i,
    { zh: "验证码已发送，请查收新邮箱", en: "Verification code sent to your new email" },
  ],
  [
    /verification code sent to your email|验证码已发送，请查收邮箱/i,
    { zh: "验证码已发送，请查收邮箱", en: "Verification code sent to your email" },
  ],
];

export function matchBilingualBackendMessage(raw: string): string | null {
  const trimmed = (raw || "").trim();
  if (!trimmed) return null;
  const locale = getWebLocale();
  for (const [re, pair] of BILINGUAL_BACKEND_MESSAGES) {
    if (re.test(trimmed)) {
      return locale === "en" ? pair.en : pair.zh;
    }
  }
  return null;
}

const ERROR_PATTERNS: Array<[RegExp, (m: RegExpMatchArray) => string]> = [
  [/user "([^"]+)" not found/i, (m) => trfWeb("找不到平台账号「{name}」，请确认对方已在平台注册且用户名拼写正确", { name: m[1] })],
  [/email "([^"]+)" is already registered to another user/i, (m) => trfWeb("邮箱「{email}」已被其他账号使用，请更换邮箱", { email: m[1] })],
  [/user spec\.email must be a valid email address/i, () => trWeb("请输入有效的邮箱地址")],
  [/tenant not found:\s*(.+)/i, (m) => trfWeb("工作区「{name}」不存在", { name: m[1].trim() })],
  [/tenant (\S+) is terminating/i, (m) => trfWeb("工作区「{name}」正在删除中，无法执行该操作", { name: m[1] })],
  [/tenant resource quota exceeded/i, () => trWeb("已超出当前工作区的资源配额上限")],
  [/tenant backup count quota exceeded/i, () => trWeb("已达到当前工作区的备份数量上限，请先删除旧备份")],
  [/tenant backup storage quota exceeded/i, () => trWeb("已超出当前工作区的备份存储空间配额")],
  [/another backup "([^"]+)" is already in progress/i, () => trWeb("当前已有另一个备份正在执行中，请等待其完成后再试")],
  [/cannot start backup while a restore is in progress/i, () => trWeb("当前正在恢复备份，请等待恢复完成后再创建新备份")],
  [/another restore is already in progress/i, () => trWeb("当前已有备份恢复正在执行中，请等待其完成后再试")],
  [/cannot restore while a backup archive is in progress/i, () => trWeb("当前正在打包备份，请等待备份完成后再执行恢复")],
  [/cannot delete backup while restore is in progress/i, () => trWeb("该备份正在恢复中，无法删除")],
  [/cannot delete built-in administrator user "([^"]+)"/i, (m) => trfWeb("系统内置管理员「{name}」不可删除", { name: m[1] })],
  [/cannot disable built-in administrator user "([^"]+)"/i, (m) => trfWeb("系统内置管理员「{name}」不可禁用", { name: m[1] })],
  [/cannot delete built-in globalrole "([^"]+)"/i, (m) => trfWeb("系统内置全局角色「{name}」不可删除", { name: m[1] })],
  [/cannot delete built-in globalrolebinding "([^"]+)"/i, (m) => trfWeb("系统内置全局角色绑定「{name}」不可删除", { name: m[1] })],
  [/cannot delete built-in tenantrole "([^"]+)"/i, (m) => trfWeb("系统内置角色「{name}」不可删除", { name: m[1] })],
  [/cannot delete built-in owner binding "([^"]+)"/i, () => trWeb("不能移除工作区所有者的管理员权限")],
  [/personal workspace "([^"]+)" does not support inviting members/i, (m) => trfWeb("个人工作区「{name}」不支持邀请其他成员，请切换到团队工作区后再试", { name: m[1] })],
  [/cannot delete personal workspace "([^"]+)" while owner user "([^"]+)" exists/i, (m) => trfWeb("个人工作区「{workspace}」与账号「{user}」绑定，无法单独删除", { workspace: m[1], user: m[2] })],
  [/cannot delete built-in administrator tenant "([^"]+)"/i, (m) => trfWeb("系统内置工作区「{name}」不可删除", { name: m[1] })],
  [/cannot delete built-in runtimeclass "([^"]+)"/i, (m) => trfWeb("系统内置运行环境「{name}」不可删除", { name: m[1] })],
  [/still referenced by globalrolebinding "([^"]+)"/i, (m) => trfWeb("该角色仍被绑定「{name}」使用中，无法删除", { name: m[1] })],
  [/still referenced by tenantrolebinding "([^"]+)"/i, (m) => trfWeb("该角色仍被成员绑定「{name}」使用中，无法删除", { name: m[1] })],
  [/cannot delete tenant "([^"]+)" because it still contains (\d+) instance/i, (m) => trfWeb("工作区「{name}」下还有 {count} 台服务器，请先删除所有服务器", { name: m[1], count: m[2] })],
  [/cannot delete user "([^"]+)" because personal workspace "([^"]+)" still contains (\d+) instance/i, (m) => trfWeb("用户「{name}」的个人工作区下还有 {count} 台服务器，请先删除所有服务器", { name: m[1], count: m[3] })],
  [/cannot delete node "([^"]+)" because it still hosts (\d+) instance/i, (m) => trfWeb("节点「{name}」上仍托管着 {count} 台服务器，请先删除所有服务器", { name: m[1], count: m[2] })],
  [/runtimeclass "([^"]+)" is (?:still )?used by (\d+) instance/i, (m) => trfWeb("运行环境「{name}」仍被 {count} 台服务器使用中，无法删除", { name: m[1], count: m[2] })],
  [/runtimeclass "([^"]+)" is in use by (\d+) instance/i, (m) => trfWeb("运行环境「{name}」仍被 {count} 台服务器使用中，无法删除", { name: m[1], count: m[2] })],
  [/only platform administrators may modify user state/i, () => trWeb("只有平台管理员可以修改账号状态")],
  [/newPassword must be at least (\d+) characters/i, (m) => trfWeb("密码长度至少为 {count} 位", { count: m[1] })],
  [/invalid user metadata\.name .*disallowed character/i, () => trWeb("用户名只能包含字母、数字和 . _ -")],
  [/username already taken/i, () => trWeb("该用户名已被注册，请换一个，或切换到「已有账号」登录")],
  [/already exists/i, () => trWeb("同名资源已存在，请换一个名称")],
  [/RBAC: access denied/i, () => trWeb("当前账号没有执行该操作的权限")],
  [/forbidden/i, () => trWeb("当前账号没有执行该操作的权限")],
  [/config field "([^"]+)" \(([^)]+)\) must be a valid number/i, (m) => trfWeb("参数「{field}」需填写有效数字", { field: m[2] })],
  [/config field "([^"]+)" \(([^)]+)\) is required/i, (m) => trfWeb("请填写必填参数「{field}」", { field: m[2] })],
  [/config schema validation failed:\s*(.+)/i, (m) => trfWeb("游戏参数校验未通过：{reason}", { reason: m[1] })],
  [/target path already exists/i, () => trWeb("同名文件或文件夹已存在，请换一个名称")],
  [/source file not found/i, () => trWeb("原文件或文件夹不存在，请刷新后重试")],
  [/^resource version conflict$/i, () => trWeb("服务器状态刚刚更新，请重试")],
  [/invalid credentials/i, () => trWeb("用户名或密码错误")],
  [/mod\.io api key is not configured/i, () => trWeb("尚未配置 mod.io API 密钥，请联系管理员在镜像设置中填写或使用 Thunderstore 模组源")],
  [/factorio mod portal credentials are not configured/i, () => trWeb("尚未配置 Factorio Mod 门户账号凭据，请联系管理员在镜像设置中填写 username:token 后下载")],
  [/steamcmd account login required/i, () => trWeb("该游戏服务端或创意工坊不支持 Steam 匿名下载，请联系管理员在 registry-worker 配置拥有该游戏的 Steam 账号凭据")],
  [/bad gateway:.*(?:api\.steampowered\.com|steamcommunity\.com)/i, () => trWeb("连接 Steam 创意工坊失败，请检查节点网络或代理配置后重试")],
  [/bad gateway:.*modrinth/i, () => trWeb("连接 Modrinth 模组/插件源失败，请稍后重试")],
  [/bad gateway:.*thunderstore/i, () => trWeb("连接 Thunderstore 模组源失败，请稍后重试")],
  [/bad gateway:.*umod/i, () => trWeb("连接 uMod 插件源失败，请稍后重试")],
  [/bad gateway:.*ficsit/i, () => trWeb("连接 ficsit.app 模组源失败，请稍后重试")],
  [/bad gateway:.*(?:api\.mod\.io|modio)/i, () => trWeb("连接 mod.io 模组源失败，请稍后重试")],
  [/bad gateway:.*mods\.factorio\.com/i, () => trWeb("连接 Factorio Mod 门户失败，请稍后重试")],
  [/bad gateway:.*mods\.vintagestory\.at/i, () => trWeb("连接 Vintage Story 官方 Mod DB 失败，请稍后重试")],
  [/bad gateway:.*(?:github|sourcemm|alliedmods|cs2plugins|sevendaysmods)/i, () => trWeb("连接 GitHub 模组/插件源失败，请稍后重试")],
  [/bad gateway:.*(?:upstream .* request failed|upstream status \d+|EOF|timeout|deadline exceeded|connection refused|tls)/i, () => trWeb("上游软件源连接中断或响应超时，请稍后重试")],
];

export function localizeApiError(
  raw: string,
  status?: number,
  fallback?: string,
  reason?: string,
  details?: Record<string, string>,
): string {
  const byReason = formatErrorReason(reason, getWebLocale(), details);
  if (byReason) return byReason;
  const trimmed = (raw || "").trim();
  const bilingual = matchBilingualBackendMessage(trimmed);
  if (bilingual) return bilingual;
  for (const [re, fn] of ERROR_PATTERNS) {
    const m = trimmed.match(re);
    if (m) return fn(m);
  }
  if (status === 403) return trWeb("当前账号没有执行该操作的权限");
  const cleaned = trimmed
    .replace(/^resource not found:\s*/i, "")
    .replace(/^resource version conflict:\s*/i, "")
    .replace(/^bad request:\s*/i, "")
    .replace(/^bad gateway:\s*/i, "");
  return cleaned || (fallback ? `${trWeb(fallback)}${status ? ` (${status})` : ""}` : trWeb("操作失败"));
}

/** Extracts a human readable message from an apiserver error body. */
export async function errorMessage(res: Response, fallback: string): Promise<string> {
  const body = await res.json().catch(() => null);
  const raw = (body && (body.message || body.error)) || "";
  const reason = body && typeof body.reason === "string" ? body.reason : undefined;
  const details = body && typeof body.details === "object" && body.details ? (body.details as Record<string, string>) : undefined;
  return localizeApiError(raw, res.status, fallback, reason, details);
}
