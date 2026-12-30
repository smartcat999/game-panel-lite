// Canonical API Status.reason -> localized message registry shared by Web Console and Desktop Frontend.
// Pure TypeScript with zero framework/DOM imports so both apps import a single source of truth.

export type ErrorLocale = "zh" | "en";

interface LocalizedReasonEntry {
  zh: string;
  en: string;
}

export const API_ERROR_REASON_MESSAGES: Record<string, LocalizedReasonEntry> = {
  MailNotConfigured: {
    zh: "邮件服务尚未配置，暂不支持发送邮箱验证码",
    en: "Email delivery is not configured on this server.",
  },
  SelfRegistrationDisabled: {
    zh: "当前站点未开放自助注册",
    en: "Self-registration is disabled on this server.",
  },
  InvalidVerificationCode: {
    zh: "验证码错误或已过期",
    en: "Invalid or expired verification code.",
  },
  VerificationCodeFormat: {
    zh: "请输入 6 位数字验证码",
    en: "Verification code must be 6 digits.",
  },
  VerificationSendLimit: {
    zh: "验证码发送次数已达上限，请稍后再试",
    en: "Too many verification code requests. Try again later.",
  },
  VerificationAttemptLimit: {
    zh: "验证请求过于频繁，请稍后重试",
    en: "Too many verification attempts. Try again later.",
  },
  ReauthRateLimited: {
    zh: "密码验证尝试过于频繁，请稍后再试",
    en: "Too many password verification attempts. Try again later.",
  },
  CooldownActive: {
    zh: "发送过于频繁，请 60 秒后再试",
    en: "Wait 60 seconds before requesting another code.",
  },
  RateLimited: {
    zh: "请求过于频繁，请稍后再试",
    en: "Too many requests. Try again later.",
  },
  EmailAlreadyUsed: {
    zh: "该邮箱已被其他账号使用",
    en: "This email is already used by another account.",
  },
  EmailAlreadyRegistered: {
    zh: "该邮箱已被注册",
    en: "This email is already registered.",
  },
  EmailUnchanged: {
    zh: "新邮箱不能与当前邮箱相同",
    en: "New email must differ from your current email.",
  },
  ReauthRequired: {
    zh: "请先验证当前登录密码",
    en: "Current password verification is required.",
  },
  ReauthExpired: {
    zh: "身份验证已过期，请重新验证当前密码",
    en: "Password verification expired. Verify again.",
  },
  CurrentPasswordIncorrect: {
    zh: "当前密码不正确",
    en: "Current password is incorrect.",
  },
  CurrentPasswordRequired: {
    zh: "请输入当前登录密码",
    en: "Current password is required.",
  },
  PasswordTooShort: {
    zh: "新密码长度不能少于 8 位",
    en: "New password must be at least 8 characters.",
  },
  DemoLoginDisabled: {
    zh: "当前环境未开启只读演示登录",
    en: "Read-only demo login is disabled on this server.",
  },
  DemoLoginUnavailable: {
    zh: "演示登录服务暂时不可用，请稍后重试",
    en: "Demo login service is temporarily unavailable. Try again later.",
  },
  InvalidEmail: {
    zh: "请输入有效的邮箱地址",
    en: "Enter a valid email address.",
  },
  AuthRequired: {
    zh: "请先登录后再进行操作",
    en: "Authentication required.",
  },
  UnsupportedIdentity: {
    zh: "当前身份不支持此操作",
    en: "Current identity does not support this operation.",
  },
  VerificationUnavailable: {
    zh: "验证服务暂不可用，请稍后再试",
    en: "Verification service is temporarily unavailable.",
  },
  AccountNotFound: {
    zh: "账号不存在",
    en: "Account not found.",
  },
  UsernameTaken: {
    zh: "该用户名已被注册，请换一个",
    en: "This username is already taken.",
  },
  InvalidCredentials: {
    zh: "用户名或密码错误",
    en: "Invalid username or password.",
  },
  QuotaExceeded: {
    zh: "已超出当前工作区的资源配额上限",
    en: "Workspace resource quota exceeded.",
  },
  Forbidden: {
    zh: "当前账号没有执行该操作的权限",
    en: "You do not have permission to perform this action.",
  },
  ResourceVersionConflict: {
    zh: "资源状态刚刚更新，请重试",
    en: "Resource state changed concurrently. Please retry.",
  },
};

function interpolate(template: string, details?: Record<string, string>): string {
  if (!details) return template;
  return template.replace(/\{(\w+)\}/g, (_, k: string) =>
    details[k] !== undefined ? details[k] : `{${k}}`,
  );
}

/**
 * Resolves a structured backend Status.reason into a localized user-facing message.
 * Returns null when the reason is absent or unknown so callers can fall back to legacy regex matching.
 */
export function formatErrorReason(
  reason: string | undefined | null,
  locale: ErrorLocale,
  details?: Record<string, string>,
): string | null {
  const key = (reason || "").trim();
  if (!key) return null;
  const entry = API_ERROR_REASON_MESSAGES[key];
  if (!entry) return null;
  return interpolate(locale === "en" ? entry.en : entry.zh, details);
}
