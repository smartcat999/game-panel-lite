package v1

import (
	"fmt"
	"net/url"
	"strings"
	"time"

	metav1 "github.com/smartcat999/game-panel-cloud/pkg/apis/meta/v1"
)

const (
	KindPlatformSetting           = "PlatformSetting"
	KindPlatformSettingTestResult = "PlatformSettingTestResult"

	ResourceSettings = "settings"
	SubresourceTest  = "test"

	SettingNameStorage       = "storage"
	SettingNameObservability = "observability"
	SettingNameRegistry      = "registry"
	SettingNameMail          = "mail"

	MailProviderDisabled = "disabled"
	MailProviderResend   = "resend"
	MailProviderSMTP     = "smtp"

	MailTLSModeSSL      = "ssl"
	MailTLSModeStartTLS = "starttls"
	MailTLSModeNone     = "none"

	StorageModeEmbedded = "embedded"
	StorageModeExternal = "external"
	StorageModeDisabled = "disabled"

	RegistryModeEmbedded = "embedded"
	RegistryModeExternal = "external"

	RegistryAuthModeNone         = "none"
	RegistryAuthModeToken        = "token"
	RegistryAuthModeCloudBinding = "cloudBinding"

	RegistryAnonymousDisabled    = "disabled"
	RegistryAnonymousCatalogOnly = "catalogOnly"
	RegistryAnonymousCacheOnly   = "cacheOnly"
	RegistryAnonymousPullThrough = "pullThrough"

	RegistryPullThroughEnabled   = "enabled"
	RegistryPullThroughCacheOnly = "cacheOnly"

	SettingSourceDefault  = "default"
	SettingSourceEnv      = "env"
	SettingSourceDatabase = "database"
)

// PlatformSetting is a cluster-scoped runtime integration configuration object (storage, observability, registry).
// Fields are flattened at top level per the API Struct Flattening Rule (non-reconciled config resource).
type PlatformSetting struct {
	metav1.TypeMeta `json:",inline"`
	Metadata        metav1.ObjectMeta     `json:"metadata"`
	Source          string                `json:"source,omitempty"`
	Locked          bool                  `json:"locked,omitempty"`
	Storage         *StorageSetting       `json:"storage,omitempty"`
	Observability   *ObservabilitySetting `json:"observability,omitempty"`
	Registry        *RegistrySetting      `json:"registry,omitempty"`
	Mail            *MailSetting          `json:"mail,omitempty"`
	UpdatedBy       string                `json:"updatedBy,omitempty"`
	UpdatedAt       *time.Time            `json:"updatedAt,omitempty"`
}

// RegistrySetting configures external registry connectivity (client side) and access/pull-through
// policies (server side) so any instance can either serve as a shared/public Registry or consume one.
type RegistrySetting struct {
	Mode                     string `json:"mode,omitempty"`
	Endpoint                 string `json:"endpoint,omitempty"`
	AuthMode                 string `json:"authMode,omitempty"`
	Token                    string `json:"token,omitempty"`
	TokenConfigured          bool   `json:"tokenConfigured,omitempty"`
	TokenHint                string `json:"tokenHint,omitempty"`
	AnonymousAccess          string `json:"anonymousAccess,omitempty"`
	AuthenticatedPullThrough string `json:"authenticatedPullThrough,omitempty"`
}

// StorageSetting configures S3-compatible object storage (embedded POSIX gateway or external OSS/COS/R2/MinIO).
type StorageSetting struct {
	Mode                string `json:"mode,omitempty"`
	Endpoint            string `json:"endpoint,omitempty"`
	PublicEndpoint      string `json:"publicEndpoint,omitempty"`
	Region              string `json:"region,omitempty"`
	Bucket              string `json:"bucket,omitempty"`
	AccessKey           string `json:"accessKey,omitempty"`
	SecretKey           string `json:"secretKey,omitempty"`
	SecretKeyConfigured bool   `json:"secretKeyConfigured,omitempty"`
	SecretKeyHint       string `json:"secretKeyHint,omitempty"`
	UsePathStyle        bool   `json:"usePathStyle"`
	PresignTTLSeconds   int64  `json:"presignTTLSeconds,omitempty"`
	EmbeddedAvailable   bool   `json:"embeddedAvailable,omitempty"`
}

// ObservabilitySetting configures external Prometheus, Alertmanager, VictoriaLogs endpoints, and audit level.
type ObservabilitySetting struct {
	PrometheusURL       string `json:"prometheusURL,omitempty"`
	AlertmanagerURL     string `json:"alertmanagerURL,omitempty"`
	VictoriaLogsURL     string `json:"victoriaLogsURL,omitempty"`
	AuditLevel          string `json:"auditLevel,omitempty"`
	LocalMetricsEnabled bool   `json:"localMetricsEnabled,omitempty"`
}

// MailSetting configures outbound transactional email delivery (Resend HTTP API or standard SMTP)
// for verification codes, password resets, and platform self-registration policy.
type MailSetting struct {
	Provider          string `json:"provider,omitempty"`
	FromEmail         string `json:"fromEmail,omitempty"`
	FromName          string `json:"fromName,omitempty"`
	ResendEndpoint    string `json:"resendEndpoint,omitempty"`
	SMTPHost          string `json:"smtpHost,omitempty"`
	SMTPPort          int    `json:"smtpPort,omitempty"`
	SMTPUsername      string `json:"smtpUsername,omitempty"`
	SMTPTLSMode       string `json:"smtpTLSMode,omitempty"`
	Secret            string `json:"secret,omitempty"`
	SecretConfigured  bool   `json:"secretConfigured,omitempty"`
	SecretHint        string `json:"secretHint,omitempty"`
	TestTo            string `json:"testTo,omitempty"`
	AllowSelfRegister bool   `json:"allowSelfRegister,omitempty"`
}

// SettingProbeCheck reports the connectivity result of a single external endpoint or probe step.
type SettingProbeCheck struct {
	Name      string `json:"name"`
	OK        bool   `json:"ok"`
	Message   string `json:"message,omitempty"`
	LatencyMs int64  `json:"latencyMs,omitempty"`
}

// PlatformSettingTestResult summarizes a non-persistent connectivity test for a PlatformSetting.
type PlatformSettingTestResult struct {
	metav1.TypeMeta `json:",inline"`
	OK              bool                `json:"ok"`
	Message         string              `json:"message,omitempty"`
	LatencyMs       int64               `json:"latencyMs,omitempty"`
	Checks          []SettingProbeCheck `json:"checks,omitempty"`
}

func (s *PlatformSetting) DefaultMeta() {
	if s.APIVersion == "" {
		s.APIVersion = GroupVersion
	}
	if s.Kind == "" {
		s.Kind = KindPlatformSetting
	}
}

// Validate validates a PlatformSetting name and its section-specific payload.
func (s *PlatformSetting) Validate() error {
	switch strings.TrimSpace(s.Metadata.Name) {
	case SettingNameStorage:
		if s.Storage == nil {
			return fmt.Errorf("storage settings payload is required")
		}
		return s.Storage.Validate()
	case SettingNameObservability:
		if s.Observability == nil {
			return fmt.Errorf("observability settings payload is required")
		}
		return s.Observability.Validate()
	case SettingNameRegistry:
		if s.Registry == nil {
			return fmt.Errorf("registry settings payload is required")
		}
		return s.Registry.Validate()
	case SettingNameMail:
		if s.Mail == nil {
			return fmt.Errorf("mail settings payload is required")
		}
		return s.Mail.Validate()
	default:
		return fmt.Errorf("unsupported setting name %q (expected %q, %q, %q, or %q)", s.Metadata.Name, SettingNameStorage, SettingNameObservability, SettingNameRegistry, SettingNameMail)
	}
}

func (m *MailSetting) Validate() error {
	provider := strings.ToLower(strings.TrimSpace(m.Provider))
	switch provider {
	case "", MailProviderDisabled, MailProviderResend, MailProviderSMTP:
	default:
		return fmt.Errorf("mail.provider must be %s|%s|%s, got %q", MailProviderDisabled, MailProviderResend, MailProviderSMTP, m.Provider)
	}
	if err := validateOptionalHTTPURL("mail.resendEndpoint", m.ResendEndpoint, false); err != nil {
		return err
	}
	if provider == "" || provider == MailProviderDisabled {
		return nil
	}
	if from := strings.TrimSpace(m.FromEmail); from == "" || !strings.Contains(from, "@") {
		return fmt.Errorf("mail.fromEmail must be a valid email address when mail.provider=%s", provider)
	}
	if provider == MailProviderSMTP {
		return m.validateSMTP()
	}
	return nil
}

func (m *MailSetting) validateSMTP() error {
	if strings.TrimSpace(m.SMTPHost) == "" {
		return fmt.Errorf("mail.smtpHost is required when mail.provider=%s", MailProviderSMTP)
	}
	if m.SMTPPort < 0 || m.SMTPPort > 65535 {
		return fmt.Errorf("mail.smtpPort must be between 1 and 65535, got %d", m.SMTPPort)
	}
	switch strings.ToLower(strings.TrimSpace(m.SMTPTLSMode)) {
	case "", MailTLSModeSSL, MailTLSModeStartTLS, MailTLSModeNone:
		return nil
	default:
		return fmt.Errorf("mail.smtpTLSMode must be %s|%s|%s, got %q", MailTLSModeSSL, MailTLSModeStartTLS, MailTLSModeNone, m.SMTPTLSMode)
	}
}

func (r *RegistrySetting) Validate() error {
	mode := strings.ToLower(strings.TrimSpace(r.Mode))
	switch mode {
	case "", RegistryModeEmbedded, RegistryModeExternal:
	default:
		return fmt.Errorf("registry.mode must be %s|%s, got %q", RegistryModeEmbedded, RegistryModeExternal, r.Mode)
	}
	authMode := strings.TrimSpace(r.AuthMode)
	switch authMode {
	case "", RegistryAuthModeNone, RegistryAuthModeToken, RegistryAuthModeCloudBinding:
	default:
		return fmt.Errorf("registry.authMode must be %s|%s|%s, got %q", RegistryAuthModeNone, RegistryAuthModeToken, RegistryAuthModeCloudBinding, r.AuthMode)
	}
	if mode == RegistryModeExternal && authMode != RegistryAuthModeCloudBinding {
		if err := validateOptionalHTTPURL("registry.endpoint", r.Endpoint, true); err != nil {
			return err
		}
	} else if err := validateOptionalHTTPURL("registry.endpoint", r.Endpoint, false); err != nil {
		return err
	}
	switch strings.TrimSpace(r.AnonymousAccess) {
	case "", RegistryAnonymousDisabled, RegistryAnonymousCatalogOnly, RegistryAnonymousCacheOnly, RegistryAnonymousPullThrough:
	default:
		return fmt.Errorf("registry.anonymousAccess must be %s|%s|%s|%s, got %q", RegistryAnonymousDisabled, RegistryAnonymousCatalogOnly, RegistryAnonymousCacheOnly, RegistryAnonymousPullThrough, r.AnonymousAccess)
	}
	switch strings.TrimSpace(r.AuthenticatedPullThrough) {
	case "", RegistryPullThroughEnabled, RegistryPullThroughCacheOnly:
	default:
		return fmt.Errorf("registry.authenticatedPullThrough must be %s|%s, got %q", RegistryPullThroughEnabled, RegistryPullThroughCacheOnly, r.AuthenticatedPullThrough)
	}
	return nil
}

func (s *StorageSetting) Validate() error {
	mode := strings.ToLower(strings.TrimSpace(s.Mode))
	switch mode {
	case "", StorageModeEmbedded, StorageModeExternal, StorageModeDisabled:
	default:
		return fmt.Errorf("storage.mode must be %s|%s|%s, got %q", StorageModeEmbedded, StorageModeExternal, StorageModeDisabled, s.Mode)
	}
	if s.PresignTTLSeconds < 0 {
		return fmt.Errorf("storage.presignTTLSeconds must not be negative")
	}
	if mode == StorageModeExternal {
		if err := validateOptionalHTTPURL("storage.endpoint", s.Endpoint, true); err != nil {
			return err
		}
		if pub := strings.TrimSpace(s.PublicEndpoint); pub != "" && pub != "/_s3" {
			if err := validateOptionalHTTPURL("storage.publicEndpoint", pub, false); err != nil {
				return err
			}
		}
		if strings.TrimSpace(s.Bucket) == "" {
			return fmt.Errorf("storage.bucket is required when storage.mode=%s", StorageModeExternal)
		}
		if strings.TrimSpace(s.AccessKey) == "" {
			return fmt.Errorf("storage.accessKey is required when storage.mode=%s", StorageModeExternal)
		}
	}
	return nil
}

func (o *ObservabilitySetting) Validate() error {
	for field, raw := range map[string]string{
		"observability.prometheusURL":   o.PrometheusURL,
		"observability.alertmanagerURL": o.AlertmanagerURL,
		"observability.victoriaLogsURL": o.VictoriaLogsURL,
	} {
		if err := validateOptionalHTTPURL(field, raw, false); err != nil {
			return err
		}
	}
	switch strings.TrimSpace(o.AuditLevel) {
	case "", AuditLevelMetadata, AuditLevelRequest, AuditLevelRequestResponse:
		return nil
	default:
		return fmt.Errorf("observability.auditLevel must be one of %s|%s|%s, got %q", AuditLevelMetadata, AuditLevelRequest, AuditLevelRequestResponse, o.AuditLevel)
	}
}

func validateOptionalHTTPURL(field, raw string, required bool) error {
	trimmed := strings.TrimSpace(raw)
	if trimmed == "" {
		if required {
			return fmt.Errorf("%s is required", field)
		}
		return nil
	}
	u, err := url.Parse(trimmed)
	if err != nil || (u.Scheme != "http" && u.Scheme != "https") || strings.TrimSpace(u.Host) == "" {
		return fmt.Errorf("%s %q must be a valid http(s) URL", field, raw)
	}
	return nil
}
