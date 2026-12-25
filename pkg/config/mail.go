package config

import (
	"fmt"
	"strings"

	corev1 "github.com/smartcat999/game-panel-cloud/pkg/apis/core/v1"
)

const (
	DefaultMailFromName   = "GamePanel"
	DefaultResendEndpoint = "https://api.resend.com/emails"
	DefaultSMTPPortSSL    = 465
	DefaultSMTPPortTLS    = 587
)

// MailConfig configures outbound transactional email delivery (Resend HTTP API or SMTP)
// and optional public self-registration gating on Cloud.
type MailConfig struct {
	Provider          string `yaml:"provider" mapstructure:"provider" env:"GP_MAIL_PROVIDER"`
	FromEmail         string `yaml:"fromEmail" mapstructure:"fromEmail" env:"GP_MAIL_FROM_EMAIL"`
	FromName          string `yaml:"fromName" mapstructure:"fromName" env:"GP_MAIL_FROM_NAME"`
	ResendAPIKey      string `yaml:"resendApiKey" mapstructure:"resendApiKey" env:"GP_MAIL_RESEND_API_KEY"`
	ResendEndpoint    string `yaml:"resendEndpoint" mapstructure:"resendEndpoint" env:"GP_MAIL_RESEND_ENDPOINT"`
	SMTPHost          string `yaml:"smtpHost" mapstructure:"smtpHost" env:"GP_MAIL_SMTP_HOST"`
	SMTPPort          int    `yaml:"smtpPort" mapstructure:"smtpPort" env:"GP_MAIL_SMTP_PORT"`
	SMTPUsername      string `yaml:"smtpUsername" mapstructure:"smtpUsername" env:"GP_MAIL_SMTP_USERNAME"`
	SMTPPassword      string `yaml:"smtpPassword" mapstructure:"smtpPassword" env:"GP_MAIL_SMTP_PASSWORD"`
	SMTPTLSMode       string `yaml:"smtpTLSMode" mapstructure:"smtpTLSMode" env:"GP_MAIL_SMTP_TLS_MODE"`
	AllowSelfRegister bool   `yaml:"allowSelfRegister" mapstructure:"allowSelfRegister" env:"GP_AUTH_ALLOW_SELF_REGISTER"`
}

func (c *MailConfig) Default() {
	c.Provider = strings.ToLower(strings.TrimSpace(c.Provider))
	if c.Provider == "" {
		c.Provider = corev1.MailProviderDisabled
	}
	c.FromEmail = strings.TrimSpace(c.FromEmail)
	if strings.TrimSpace(c.FromName) == "" {
		c.FromName = DefaultMailFromName
	} else {
		c.FromName = strings.TrimSpace(c.FromName)
	}
	c.ResendAPIKey = strings.TrimSpace(c.ResendAPIKey)
	if strings.TrimSpace(c.ResendEndpoint) == "" {
		c.ResendEndpoint = DefaultResendEndpoint
	} else {
		c.ResendEndpoint = strings.TrimSpace(c.ResendEndpoint)
	}
	c.SMTPHost = strings.TrimSpace(c.SMTPHost)
	c.SMTPUsername = strings.TrimSpace(c.SMTPUsername)
	c.SMTPTLSMode = strings.ToLower(strings.TrimSpace(c.SMTPTLSMode))
	if c.SMTPTLSMode == "" {
		c.SMTPTLSMode = corev1.MailTLSModeStartTLS
	}
	if c.SMTPPort == 0 && c.Provider == corev1.MailProviderSMTP {
		if c.SMTPTLSMode == corev1.MailTLSModeSSL {
			c.SMTPPort = DefaultSMTPPortSSL
		} else {
			c.SMTPPort = DefaultSMTPPortTLS
		}
	}
}

func (c *MailConfig) Validate() error {
	switch c.Provider {
	case "", corev1.MailProviderDisabled, corev1.MailProviderResend, corev1.MailProviderSMTP:
	default:
		return fmt.Errorf("mail.provider must be %s|%s|%s, got %q",
			corev1.MailProviderDisabled, corev1.MailProviderResend, corev1.MailProviderSMTP, c.Provider)
	}
	if c.Provider == corev1.MailProviderSMTP {
		switch c.SMTPTLSMode {
		case "", corev1.MailTLSModeSSL, corev1.MailTLSModeStartTLS, corev1.MailTLSModeNone:
		default:
			return fmt.Errorf("mail.smtpTLSMode must be %s|%s|%s, got %q",
				corev1.MailTLSModeSSL, corev1.MailTLSModeStartTLS, corev1.MailTLSModeNone, c.SMTPTLSMode)
		}
		if c.SMTPPort < 0 || c.SMTPPort > 65535 {
			return fmt.Errorf("mail.smtpPort must be between 1 and 65535, got %d", c.SMTPPort)
		}
	}
	return nil
}

// IsConfigured reports whether an active outbound mail driver has complete delivery credentials.
func (c *MailConfig) IsConfigured() bool {
	if c == nil || c.FromEmail == "" || !strings.Contains(c.FromEmail, "@") {
		return false
	}
	switch strings.ToLower(strings.TrimSpace(c.Provider)) {
	case corev1.MailProviderResend:
		return strings.TrimSpace(c.ResendAPIKey) != ""
	case corev1.MailProviderSMTP:
		return strings.TrimSpace(c.SMTPHost) != "" && c.SMTPPort > 0
	default:
		return false
	}
}
