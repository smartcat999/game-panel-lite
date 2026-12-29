package mail

import (
	"bufio"
	"context"
	"encoding/json"
	"net"
	"net/http"
	"net/http/httptest"
	"strconv"
	"strings"
	"testing"

	corev1 "github.com/smartcat999/game-panel-cloud/pkg/apis/core/v1"
	"github.com/smartcat999/game-panel-cloud/pkg/config"
)

func TestResendSenderSuccessAndError(t *testing.T) {
	var gotAuth string
	var gotBody resendPayload
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		gotAuth = r.Header.Get("Authorization")
		_ = json.NewDecoder(r.Body).Decode(&gotBody)
		if gotBody.To[0] == "fail@example.com" {
			w.WriteHeader(http.StatusUnprocessableEntity)
			_, _ = w.Write([]byte(`{"message":"domain not verified"}`))
			return
		}
		w.WriteHeader(http.StatusOK)
		_, _ = w.Write([]byte(`{"id":"email_123"}`))
	}))
	defer srv.Close()

	cfg := &config.MailConfig{
		Provider:       corev1.MailProviderResend,
		FromEmail:      "noreply@smartcat.site",
		FromName:       "GamePanel",
		ResendAPIKey:   "re_test_key",
		ResendEndpoint: srv.URL,
	}
	sender, err := NewSender(cfg)
	if err != nil {
		t.Fatalf("NewSender failed: %v", err)
	}
	msg := BuildVerificationEmail("GamePanel", "账号注册", "123456", 10)
	msg.To = "player@example.com"
	if err := sender.Send(context.Background(), msg); err != nil {
		t.Fatalf("Send failed: %v", err)
	}
	if gotAuth != "Bearer re_test_key" {
		t.Fatalf("unexpected Authorization header: %q", gotAuth)
	}
	if len(gotBody.To) != 1 || gotBody.To[0] != "player@example.com" || !strings.Contains(gotBody.HTML, "123456") {
		t.Fatalf("unexpected resend payload: %+v", gotBody)
	}
	msg.To = "fail@example.com"
	if err := sender.Send(context.Background(), msg); err == nil || !strings.Contains(err.Error(), "domain not verified") {
		t.Fatalf("expected resend error message, got %v", err)
	}
}

func TestBuildMIMEMessage(t *testing.T) {
	msg := BuildTestEmail("GamePanel", "smtp")
	msg.To = "admin@example.com"
	raw := string(buildMIMEMessage("GamePanel", "noreply@smartcat.site", msg))
	if !strings.Contains(raw, "To: admin@example.com\r\n") || !strings.Contains(raw, "Content-Type: text/html; charset=UTF-8\r\n") {
		t.Fatalf("unexpected MIME output: %s", raw)
	}
}

func TestMailRejectsHeaderCRLFInjection(t *testing.T) {
	if _, err := NewSender(&config.MailConfig{
		Provider:     corev1.MailProviderResend,
		FromEmail:    "noreply@smartcat.site",
		FromName:     "GamePanel\r\nBcc: evil@example.com",
		ResendAPIKey: "re_test_key",
	}); err == nil {
		t.Fatal("expected CRLF in FromName to be rejected")
	}
	if err := validateMessage(Message{To: "user@example.com\r\nBcc: evil@example.com", Subject: "Hi", Text: "ok"}); err == nil {
		t.Fatal("expected CRLF in To to be rejected")
	}
	if err := validateMessage(Message{To: "user@example.com", Subject: "Hi\r\nBcc: evil@example.com", Text: "ok"}); err == nil {
		t.Fatal("expected CRLF in Subject to be rejected")
	}
}

func TestSMTPStartTLSRefusesPlaintextDowngrade(t *testing.T) {
	ln, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatalf("listen: %v", err)
	}
	defer func() { _ = ln.Close() }()

	go func() {
		conn, aErr := ln.Accept()
		if aErr != nil {
			return
		}
		defer func() { _ = conn.Close() }()
		_, _ = conn.Write([]byte("220 fake.smtp ESMTP\r\n"))
		sc := bufio.NewScanner(conn)
		for sc.Scan() {
			line := sc.Text()
			if strings.HasPrefix(strings.ToUpper(line), "EHLO") {
				_, _ = conn.Write([]byte("250-fake.smtp\r\n250 AUTH PLAIN\r\n"))
			} else if strings.HasPrefix(strings.ToUpper(line), "QUIT") {
				_, _ = conn.Write([]byte("221 bye\r\n"))
				return
			}
		}
	}()

	host, portStr, _ := net.SplitHostPort(ln.Addr().String())
	port, _ := strconv.Atoi(portStr)
	sender, err := NewSender(&config.MailConfig{
		Provider:    corev1.MailProviderSMTP,
		FromEmail:   "noreply@smartcat.site",
		SMTPHost:    host,
		SMTPPort:    port,
		SMTPTLSMode: corev1.MailTLSModeStartTLS,
	})
	if err != nil {
		t.Fatalf("NewSender failed: %v", err)
	}
	err = sender.Send(context.Background(), Message{To: "user@example.com", Subject: "Test", Text: "hello"})
	if err == nil || !strings.Contains(err.Error(), "STARTTLS") {
		t.Fatalf("expected STARTTLS refusal error, got %v", err)
	}
}

func TestLocaleHelpers(t *testing.T) {
	if got := LocaleFromHeader("en-US,en;q=0.9"); got != LocaleEN {
		t.Fatalf("expected LocaleEN, got %q", got)
	}
	if got := LocaleFromHeader("EN"); got != LocaleEN {
		t.Fatalf("expected LocaleEN for uppercase EN, got %q", got)
	}
	if got := LocaleFromHeader("zh-CN,zh;q=0.9,en;q=0.8"); got != LocaleZH {
		t.Fatalf("expected LocaleZH, got %q", got)
	}
	if got := LocaleFromHeader(""); got != LocaleZH {
		t.Fatalf("expected LocaleZH for empty header, got %q", got)
	}
	if got := LocaleFromContext(context.Background()); got != LocaleZH {
		t.Fatalf("expected default LocaleZH from empty context, got %q", got)
	}
	ctx := WithLocale(context.Background(), LocaleEN)
	if got := LocaleFromContext(ctx); got != LocaleEN {
		t.Fatalf("expected LocaleEN from context, got %q", got)
	}
}

func TestLocalizedEmailTemplates(t *testing.T) {
	enReg := BuildVerificationEmailLocalized("GamePanel", "register", "654321", 10, LocaleEN)
	if enReg.Subject != "[GamePanel] Account Sign-Up Verification Code: 654321" {
		t.Fatalf("unexpected EN register subject: %q", enReg.Subject)
	}
	if !strings.Contains(enReg.HTML, `<html lang="en">`) || !strings.Contains(enReg.Text, "Your verification code for Account Sign-Up is 654321.") {
		t.Fatalf("unexpected EN register body: html=%q text=%q", enReg.HTML, enReg.Text)
	}
	enReset := BuildVerificationEmailLocalized("GamePanel", "reset_password", "112233", 10, LocaleEN)
	if enReset.Subject != "[GamePanel] Password Reset Verification Code: 112233" {
		t.Fatalf("unexpected EN reset subject: %q", enReset.Subject)
	}
	enChange := BuildVerificationEmailLocalized("GamePanel", "change_email", "445566", 10, LocaleEN)
	if enChange.Subject != "[GamePanel] Email Change Verification Code: 445566" {
		t.Fatalf("unexpected EN change_email subject: %q", enChange.Subject)
	}
	zhReg := BuildVerificationEmailLocalized("GamePanel", "register", "654321", 10, LocaleZH)
	if !strings.Contains(zhReg.Subject, "账号注册验证码") || !strings.Contains(zhReg.HTML, `<html lang="zh-CN">`) {
		t.Fatalf("unexpected ZH register email: %+v", zhReg)
	}
	enTest := BuildTestEmailLocalized("GamePanel", "smtp", LocaleEN)
	if enTest.Subject != "[GamePanel] Mail Service Connectivity Test" || !strings.Contains(enTest.HTML, `<html lang="en">`) {
		t.Fatalf("unexpected EN test email: %+v", enTest)
	}
	zhTest := BuildTestEmailLocalized("GamePanel", "smtp", LocaleZH)
	if !strings.Contains(zhTest.Subject, "邮件服务连通性测试") || !strings.Contains(zhTest.HTML, `<html lang="zh-CN">`) {
		t.Fatalf("unexpected ZH test email: %+v", zhTest)
	}
}
