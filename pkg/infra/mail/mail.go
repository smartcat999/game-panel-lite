package mail

import (
	"context"
	"errors"
	"fmt"
	"net/mail"
	"strings"
	"time"

	corev1 "github.com/smartcat999/game-panel-cloud/pkg/apis/core/v1"
	"github.com/smartcat999/game-panel-cloud/pkg/config"
)

const defaultSendTimeout = 10 * time.Second

// Message describes a single transactional outbound email.
type Message struct {
	To      string
	Subject string
	HTML    string
	Text    string
}

// Sender transmits transactional emails via the configured mail transport.
type Sender interface {
	Send(ctx context.Context, msg Message) error
}

// NewSender builds a Sender from cfg (Resend HTTP API or standard SMTP).
func NewSender(cfg *config.MailConfig) (Sender, error) {
	if cfg == nil {
		return nil, errors.New("mail configuration is required")
	}
	cp := *cfg
	cp.Default()
	if !cp.IsConfigured() {
		return nil, errors.New("mail service is not configured")
	}
	if err := validateSenderIdentity(&cp); err != nil {
		return nil, err
	}
	switch cp.Provider {
	case corev1.MailProviderResend:
		return newResendSender(&cp), nil
	case corev1.MailProviderSMTP:
		return newSMTPSender(&cp), nil
	default:
		return nil, fmt.Errorf("unsupported mail provider %q", cp.Provider)
	}
}

func validateSenderIdentity(cfg *config.MailConfig) error {
	if containsCRLF(cfg.FromName) {
		return errors.New("mail.fromName must not contain CR or LF characters")
	}
	fromAddr, err := parseEmailAddress("mail.fromEmail", cfg.FromEmail)
	if err != nil {
		return err
	}
	cfg.FromEmail = fromAddr
	return nil
}

func validateMessage(msg Message) error {
	if _, err := parseEmailAddress("recipient email", msg.To); err != nil {
		return err
	}
	if strings.TrimSpace(msg.Subject) == "" || containsCRLF(msg.Subject) {
		return errors.New("email subject is invalid")
	}
	if strings.TrimSpace(msg.HTML) == "" && strings.TrimSpace(msg.Text) == "" {
		return errors.New("email body is required")
	}
	return nil
}

func parseEmailAddress(field, raw string) (string, error) {
	trimmed := strings.TrimSpace(raw)
	if trimmed == "" || !strings.Contains(trimmed, "@") || containsCRLF(trimmed) {
		return "", fmt.Errorf("%s address is invalid", field)
	}
	addr, err := mail.ParseAddress(trimmed)
	if err != nil || strings.TrimSpace(addr.Address) == "" || containsCRLF(addr.Address) {
		return "", fmt.Errorf("%s address is invalid", field)
	}
	return addr.Address, nil
}

func containsCRLF(s string) bool {
	return strings.ContainsAny(s, "\r\n")
}

func formatFromAddress(name, email string) string {
	cleanName := strings.NewReplacer("\r", "", "\n", "").Replace(strings.TrimSpace(name))
	cleanEmail := strings.NewReplacer("\r", "", "\n", "").Replace(strings.TrimSpace(email))
	addr := mail.Address{Name: cleanName, Address: cleanEmail}
	if addr.Name == "" {
		return addr.Address
	}
	return addr.String()
}
