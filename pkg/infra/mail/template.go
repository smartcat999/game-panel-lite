package mail

import (
	"fmt"
	"html"
)

// BuildVerificationEmail constructs a clean transactional HTML + text email for a 6-digit auth code.
func BuildVerificationEmail(brand, actionLabel, code string, ttlMinutes int) Message {
	if brand == "" {
		brand = "GamePanel"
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

// BuildTestEmail constructs a connectivity probe email sent from admin settings.
func BuildTestEmail(brand, provider string) Message {
	if brand == "" {
		brand = "GamePanel"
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
