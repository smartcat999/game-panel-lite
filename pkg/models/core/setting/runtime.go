package setting

import (
	"context"
	"encoding/json"
	"strings"
	"sync"
	"time"

	"github.com/google/uuid"

	corev1 "github.com/smartcat999/game-panel-cloud/pkg/apis/core/v1"
	"github.com/smartcat999/game-panel-cloud/pkg/config"
	"github.com/smartcat999/game-panel-cloud/pkg/infra/log"
	"github.com/smartcat999/game-panel-cloud/pkg/infra/mq"
	"github.com/smartcat999/game-panel-cloud/pkg/infra/s3"
	"github.com/smartcat999/game-panel-cloud/pkg/repo"
	settingdb "github.com/smartcat999/game-panel-cloud/pkg/repo/core/setting"
)

const settingsResyncInterval = 60 * time.Second

type baselineSnapshot struct {
	initialized bool
	s3          config.S3Config
	obs         config.ObservabilityConfig
	registry    config.RegistryConfig
	mail        config.MailConfig
}

var (
	baselineMu sync.Mutex
	baseline   baselineSnapshot
)

func ensureBaseline() baselineSnapshot {
	baselineMu.Lock()
	defer baselineMu.Unlock()
	if !baseline.initialized {
		cur := config.Get()
		baseline.s3 = cur.S3
		baseline.obs = cur.Observability
		baseline.registry = cur.Registry
		baseline.mail = cur.Mail
		baseline.initialized = true
	}
	return baseline
}

// ResetBaseline re-captures the current config.Get() as the bootstrap baseline (used in tests or startup).
func ResetBaseline() {
	baselineMu.Lock()
	cur := config.Get()
	baseline.s3 = cur.S3
	baseline.obs = cur.Observability
	baseline.registry = cur.Registry
	baseline.mail = cur.Mail
	baseline.initialized = true
	baselineMu.Unlock()
}

// ApplyAll loads all database PlatformSetting overrides and atomically refreshes config.Get() and s3.Default().
func ApplyAll(ctx context.Context, reg *repo.Registry, authCfg *config.AuthConfig) error {
	if reg == nil || reg.Pool() == nil {
		return nil
	}
	base := ensureBaseline()
	rows, err := settingdb.NewDB(reg.Pool()).List(ctx)
	if err != nil {
		return err
	}
	cur := config.Get()
	next := *cur
	next.S3 = base.s3
	next.Observability = base.obs
	next.Registry = base.registry
	next.Mail = base.mail
	master := resolveMasterKey(authCfg)
	for _, row := range rows {
		applyStoredRow(&next, base, row, master)
	}
	next.S3.Default()
	next.Observability.Default()
	next.Registry.Default()
	next.Mail.Default()
	config.Set(&next)
	s3.SetDefault(s3.NewClient(&next.S3, nil))
	return nil
}

func applyStoredRow(next *config.Config, base baselineSnapshot, row corev1.PlatformSettingRecord, master string) {
	switch row.Name {
	case corev1.SettingNameStorage:
		var st corev1.StorageSetting
		if err := json.Unmarshal([]byte(row.DataJSON), &st); err != nil {
			log.Warn("settings: failed to decode storage override", "error", err)
			return
		}
		secret, err := decryptSecret(row.EncryptedSecret, master)
		if err != nil {
			log.Warn("settings: failed to decrypt storage secret", "error", err)
			return
		}
		applyStorageOverride(&next.S3, base.s3, &st, secret)
	case corev1.SettingNameObservability:
		var obs corev1.ObservabilitySetting
		if err := json.Unmarshal([]byte(row.DataJSON), &obs); err != nil {
			log.Warn("settings: failed to decode observability override", "error", err)
			return
		}
		applyObservabilityOverride(&next.Observability, &obs)
	case corev1.SettingNameRegistry:
		decodeAndApplyRegistryRow(next, base.registry, row, master)
	case corev1.SettingNameMail:
		decodeAndApplyMailRow(next, base.mail, row, master)
	}
}

func applyStorageOverride(dst *config.S3Config, base config.S3Config, st *corev1.StorageSetting, secret string) {
	mode := strings.ToLower(strings.TrimSpace(st.Mode))
	switch mode {
	case corev1.StorageModeDisabled:
		dst.Endpoint = ""
		dst.PublicEndpoint = ""
		dst.AccessKey = ""
		dst.SecretKey = ""
	case corev1.StorageModeEmbedded:
		*dst = base
	case corev1.StorageModeExternal:
		dst.Endpoint = strings.TrimSpace(st.Endpoint)
		dst.PublicEndpoint = strings.TrimSpace(st.PublicEndpoint)
		dst.Region = strings.TrimSpace(st.Region)
		dst.Bucket = strings.TrimSpace(st.Bucket)
		dst.AccessKey = strings.TrimSpace(st.AccessKey)
		if secret != "" {
			dst.SecretKey = secret
		}
		dst.UsePathStyle = st.UsePathStyle
		if st.PresignTTLSeconds > 0 {
			dst.PresignTTL = time.Duration(st.PresignTTLSeconds) * time.Second
		}
	}
}

func applyObservabilityOverride(dst *config.ObservabilityConfig, obs *corev1.ObservabilitySetting) {
	dst.PrometheusURL = strings.TrimSpace(obs.PrometheusURL)
	dst.AlertmanagerURL = strings.TrimSpace(obs.AlertmanagerURL)
	dst.VictoriaLogsURL = strings.TrimSpace(obs.VictoriaLogsURL)
	if level := strings.TrimSpace(obs.AuditLevel); level != "" {
		dst.AuditLevel = level
	}
}

// WatchAndSync keeps this process's live runtime settings synchronized across replicas via MQ + periodic resync.
func WatchAndSync(ctx context.Context, reg *repo.Registry, bus mq.Interface, authCfg *config.AuthConfig) {
	if reg == nil || reg.Pool() == nil {
		return
	}
	if err := ApplyAll(ctx, reg, authCfg); err != nil {
		log.Warn("settings: initial load failed", "error", err)
	}
	var sub mq.Subscription
	if bus != nil {
		group := "watch-settings-" + uuid.NewString()[:8]
		var err error
		sub, err = bus.Subscribe(ctx, mq.TopicSetting, group, func(evCtx context.Context, _ mq.Event) error {
			if aErr := ApplyAll(evCtx, reg, authCfg); aErr != nil {
				log.Warn("settings: hot-reload failed", "error", aErr)
			}
			return nil
		})
		if err != nil {
			log.Warn("settings: subscribe failed, relying on periodic resync", "error", err)
		}
	}
	ticker := time.NewTicker(settingsResyncInterval)
	defer ticker.Stop()
	for {
		select {
		case <-ctx.Done():
			if sub != nil {
				_ = sub.Unsubscribe()
			}
			return
		case <-ticker.C:
			if err := ApplyAll(ctx, reg, authCfg); err != nil {
				log.Warn("settings: periodic resync failed", "error", err)
			}
		}
	}
}
