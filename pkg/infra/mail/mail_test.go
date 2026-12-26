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
