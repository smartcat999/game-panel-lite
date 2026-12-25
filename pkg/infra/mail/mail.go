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
	switch cp.Provider {
	case corev1.MailProviderResend:
		return newResendSender(&cp), nil
	case corev1.MailProviderSMTP:
		return newSMTPSender(&cp), nil
	default:
		return nil, fmt.Errorf("unsupported mail provider %q", cp.Provider)
	}
}

func validateMessage(msg Message) error {
	to := strings.TrimSpace(msg.To)
	if to == "" || !strings.Contains(to, "@") {
		return errors.New("recipient email address is invalid")
	}
	if _, err := mail.ParseAddress(to); err != nil {
		return fmt.Errorf("recipient email address is invalid: %w", err)
	}
	if strings.TrimSpace(msg.Subject) == "" {
		return errors.New("email subject is required")
	}
	if strings.TrimSpace(msg.HTML) == "" && strings.TrimSpace(msg.Text) == "" {
		return errors.New("email body is required")
	}
	return nil
}

func formatFromAddress(name, email string) string {
	addr := mail.Address{Name: strings.TrimSpace(name), Address: strings.TrimSpace(email)}
	if addr.Name == "" {
		return addr.Address
	}
	return addr.String()
}
