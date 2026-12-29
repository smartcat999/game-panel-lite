package mail

import (
	"fmt"
	"html"
	"strings"

	iamv1 "github.com/smartcat999/game-panel-cloud/pkg/apis/iam/v1"
)

const defaultBrandName = "GamePanel"

// BuildVerificationEmail constructs a clean Chinese transactional HTML + text email for a 6-digit auth code.
func BuildVerificationEmail(brand, actionLabel, code string, ttlMinutes int) Message {
	if brand == "" {
		brand = defaultBrandName
	}
	safeBrand := html.EscapeString(brand)
	safeAction := html.EscapeString(actionLabel)
	safeCode := html.EscapeString(code)
	subject := fmt.Sprintf("[%s] %s验证码：%s", brand, actionLabel, code)
	text := fmt.Sprintf("您正在进行 %s 操作，验证码为 %s，%d 分钟内有效。如非本人操作请忽略此邮件。", actionLabel, code, ttlMinutes)
	body := fmt.Sprintf(`<!doctype html>
<html lang="zh-CN"><body style="margin:0;padding:28px 16px;background:#f4f5f7;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,'PingFang SC','Microsoft YaHei',sans-serif;color:#111827;">
<div style="max-width:480px;margin:0 auto;background:#ffffff;border-radius:14px;border:1px solid #e5e7eb;padding:32px 28px;">
  <div style="font-size:15px;font-weight:700;color:#2738F5;letter-spacing:-0.01em;margin-bottom:18px;">%s</div>
  <h1 style="margin:0 0 10px;font-size:20px;font-weight:700;color:#111827;">%s验证码</h1>
  <p style="margin:0 0 22px;font-size:14px;line-height:1.65;color:#4b5563;">请在页面中输入下方 6 位数字验证码，%d 分钟内有效且仅可使用一次：</p>
  <div style="background:#f3f4ff;border:1px solid #dbe1ff;border-radius:10px;padding:16px;text-align:center;font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:30px;font-weight:700;letter-spacing:0.28em;color:#1e28c8;margin-bottom:22px;">%s</div>
  <p style="margin:0;font-size:12px;line-height:1.6;color:#9ca3af;">如非本人操作，请忽略此邮件，您的账号不会受到影响。</p>
</div></body></html>`, safeBrand, safeAction, ttlMinutes, safeCode)
	return Message{Subject: subject, HTML: body, Text: text}
}

// BuildVerificationEmailLocalized constructs a localized (zh or en) verification code email for the given purpose.
func BuildVerificationEmailLocalized(brand, purpose, code string, ttlMinutes int, locale string) Message {
	if normalizeLocale(locale) == LocaleEN {
		return buildVerificationEmailEN(brand, verificationActionLabelEN(purpose), code, ttlMinutes)
	}
	return BuildVerificationEmail(brand, verificationActionLabelZH(purpose), code, ttlMinutes)
}

func buildVerificationEmailEN(brand, actionLabel, code string, ttlMinutes int) Message {
	if brand == "" {
		brand = defaultBrandName
	}
	safeBrand := html.EscapeString(brand)
	safeAction := html.EscapeString(actionLabel)
	safeCode := html.EscapeString(code)
	subject := fmt.Sprintf("[%s] %s Verification Code: %s", brand, actionLabel, code)
	text := fmt.Sprintf("Your verification code for %s is %s. It expires in %d minutes. If you didn't request this, you can safely ignore this email.", actionLabel, code, ttlMinutes)
	body := fmt.Sprintf(`<!doctype html>
<html lang="en"><body style="margin:0;padding:28px 16px;background:#f4f5f7;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;color:#111827;">
<div style="max-width:480px;margin:0 auto;background:#ffffff;border-radius:14px;border:1px solid #e5e7eb;padding:32px 28px;">
  <div style="font-size:15px;font-weight:700;color:#2738F5;letter-spacing:-0.01em;margin-bottom:18px;">%s</div>
  <h1 style="margin:0 0 10px;font-size:20px;font-weight:700;color:#111827;">%s Verification Code</h1>
  <p style="margin:0 0 22px;font-size:14px;line-height:1.65;color:#4b5563;">Enter the 6-digit verification code below. It expires in %d minutes and can only be used once:</p>
  <div style="background:#f3f4ff;border:1px solid #dbe1ff;border-radius:10px;padding:16px;text-align:center;font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:30px;font-weight:700;letter-spacing:0.28em;color:#1e28c8;margin-bottom:22px;">%s</div>
  <p style="margin:0;font-size:12px;line-height:1.6;color:#9ca3af;">If you didn't request this, you can safely ignore this email. Your account will remain unaffected.</p>
</div></body></html>`, safeBrand, safeAction, ttlMinutes, safeCode)
	return Message{Subject: subject, HTML: body, Text: text}
}

func verificationActionLabelEN(purpose string) string {
	switch strings.ToLower(strings.TrimSpace(purpose)) {
	case iamv1.VerificationPurposeResetPassword:
		return "Password Reset"
	case iamv1.VerificationPurposeChangeEmail:
		return "Email Change"
	default:
		return "Account Sign-Up"
	}
}

func verificationActionLabelZH(purpose string) string {
	switch strings.ToLower(strings.TrimSpace(purpose)) {
	case iamv1.VerificationPurposeResetPassword:
		return "重置密码"
	case iamv1.VerificationPurposeChangeEmail:
		return "更换绑定邮箱"
	default:
		return "账号注册"
	}
}

// BuildTestEmail constructs a Chinese connectivity probe email sent from admin settings.
func BuildTestEmail(brand, provider string) Message {
	if brand == "" {
		brand = defaultBrandName
	}
	safeBrand := html.EscapeString(brand)
	safeProvider := html.EscapeString(provider)
	subject := fmt.Sprintf("[%s] 邮件服务连通性测试", brand)
	text := fmt.Sprintf("这是一封来自 %s 的测试邮件（通道：%s）。收到此邮件说明发信配置已生效。", brand, provider)
	body := fmt.Sprintf(`<!doctype html>
<html lang="zh-CN"><body style="margin:0;padding:28px 16px;background:#f4f5f7;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,'PingFang SC','Microsoft YaHei',sans-serif;color:#111827;">
<div style="max-width:480px;margin:0 auto;background:#ffffff;border-radius:14px;border:1px solid #e5e7eb;padding:32px 28px;">
  <div style="font-size:15px;font-weight:700;color:#2738F5;margin-bottom:16px;">%s</div>
  <h1 style="margin:0 0 10px;font-size:19px;font-weight:700;color:#111827;">邮件服务已连通</h1>
  <p style="margin:0;font-size:14px;line-height:1.65;color:#4b5563;">这是一封测试邮件（发信通道：<strong>%s</strong>）。收到此邮件后，即可保存配置并启用邮箱验证码注册与找回密码。</p>
</div></body></html>`, safeBrand, safeProvider)
	return Message{Subject: subject, HTML: body, Text: text}
}

// BuildTestEmailLocalized constructs a localized (zh or en) connectivity probe email.
func BuildTestEmailLocalized(brand, provider, locale string) Message {
	if normalizeLocale(locale) != LocaleEN {
		return BuildTestEmail(brand, provider)
	}
	if brand == "" {
		brand = defaultBrandName
	}
	safeBrand := html.EscapeString(brand)
	safeProvider := html.EscapeString(provider)
	subject := fmt.Sprintf("[%s] Mail Service Connectivity Test", brand)
	text := fmt.Sprintf("This is a test email from %s (provider: %s). Receiving this message confirms your mail configuration is working.", brand, provider)
	body := fmt.Sprintf(`<!doctype html>
<html lang="en"><body style="margin:0;padding:28px 16px;background:#f4f5f7;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;color:#111827;">
<div style="max-width:480px;margin:0 auto;background:#ffffff;border-radius:14px;border:1px solid #e5e7eb;padding:32px 28px;">
  <div style="font-size:15px;font-weight:700;color:#2738F5;margin-bottom:16px;">%s</div>
  <h1 style="margin:0 0 10px;font-size:19px;font-weight:700;color:#111827;">Mail Service Connected</h1>
  <p style="margin:0;font-size:14px;line-height:1.65;color:#4b5563;">This is a test email (provider: <strong>%s</strong>). Now that you received it, you can save your settings and enable email verification for sign-up and password reset.</p>
</div></body></html>`, safeBrand, safeProvider)
	return Message{Subject: subject, HTML: body, Text: text}
}
