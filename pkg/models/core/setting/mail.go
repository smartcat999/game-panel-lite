package setting

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"strings"
	"time"

	corev1 "github.com/smartcat999/game-panel-cloud/pkg/apis/core/v1"
	metav1 "github.com/smartcat999/game-panel-cloud/pkg/apis/meta/v1"
	"github.com/smartcat999/game-panel-cloud/pkg/config"
	"github.com/smartcat999/game-panel-cloud/pkg/infra/log"
	"github.com/smartcat999/game-panel-cloud/pkg/infra/mail"
	"github.com/smartcat999/game-panel-cloud/pkg/models"
)

func applyMailOverride(dst *config.MailConfig, _ config.MailConfig, st *corev1.MailSetting, secret string) {
	provider := strings.ToLower(strings.TrimSpace(st.Provider))
	if provider == "" {
		provider = corev1.MailProviderDisabled
	}
	dst.Provider = provider
	dst.AllowSelfRegister = st.AllowSelfRegister
	if provider == corev1.MailProviderDisabled {
		dst.FromEmail = strings.TrimSpace(st.FromEmail)
		dst.FromName = strings.TrimSpace(st.FromName)
		dst.ResendAPIKey = ""
		dst.SMTPPassword = ""
		return
	}
	dst.FromEmail = strings.TrimSpace(st.FromEmail)
	dst.FromName = strings.TrimSpace(st.FromName)
	dst.ResendEndpoint = strings.TrimSpace(st.ResendEndpoint)
	dst.SMTPHost = strings.TrimSpace(st.SMTPHost)
	dst.SMTPPort = st.SMTPPort
	dst.SMTPUsername = strings.TrimSpace(st.SMTPUsername)
	dst.SMTPTLSMode = strings.ToLower(strings.TrimSpace(st.SMTPTLSMode))
	if provider == corev1.MailProviderResend {
		dst.ResendAPIKey = secret
		dst.SMTPPassword = ""
		return
	}
	dst.SMTPPassword = secret
	dst.ResendAPIKey = ""
}

func (o *operator) prepareMailPayload(ctx context.Context, in *corev1.MailSetting) (string, string, error) {
	base := ensureBaseline().mail
	st := *in
	st.Provider = strings.ToLower(strings.TrimSpace(st.Provider))
	if st.Provider == "" {
		st.Provider = corev1.MailProviderDisabled
	}
	st.FromEmail = strings.TrimSpace(st.FromEmail)
	st.FromName = strings.TrimSpace(st.FromName)
	st.ResendEndpoint = strings.TrimSpace(st.ResendEndpoint)
	st.SMTPHost = strings.TrimSpace(st.SMTPHost)
	st.SMTPUsername = strings.TrimSpace(st.SMTPUsername)
	st.SMTPTLSMode = strings.ToLower(strings.TrimSpace(st.SMTPTLSMode))
	encSecret, err := o.resolveEncryptedMailSecret(ctx, st.Provider, st.Secret, base)
	if err != nil {
		return "", "", err
	}
	st.Secret = ""
	st.SecretConfigured = false
	st.SecretHint = ""
	st.TestTo = ""
	raw, err := json.Marshal(&st)
	return string(raw), encSecret, err
}

func (o *operator) resolveEncryptedMailSecret(ctx context.Context, provider, inputSecret string, base config.MailConfig) (string, error) {
	if provider == corev1.MailProviderDisabled {
		return "", nil
	}
	master := resolveMasterKey(o.authCfg)
	if plain := strings.TrimSpace(inputSecret); plain != "" {
		return encryptSecret(plain, master)
	}
	if rec, err := o.db.Get(ctx, corev1.SettingNameMail); err == nil && rec != nil && rec.EncryptedSecret != "" {
		if storedMailProvider(rec.DataJSON) == provider {
			return rec.EncryptedSecret, nil
		}
	}
	if provider == corev1.MailProviderResend && strings.TrimSpace(base.ResendAPIKey) != "" {
		return encryptSecret(base.ResendAPIKey, master)
	}
	if provider == corev1.MailProviderSMTP && strings.TrimSpace(base.SMTPPassword) != "" {
		return encryptSecret(base.SMTPPassword, master)
	}
	if provider == corev1.MailProviderResend {
		return "", fmt.Errorf("%w: mail.secret (Resend API Key) is required", models.ErrBadRequest)
	}
	return "", nil
}

func storedMailProvider(dataJSON string) string {
	var prev corev1.MailSetting
	if json.Unmarshal([]byte(dataJSON), &prev) != nil {
		return ""
	}
	return strings.ToLower(strings.TrimSpace(prev.Provider))
}

func (o *operator) buildMailView(rec *corev1.PlatformSettingRecord, _ config.MailConfig) *corev1.MailSetting {
	cur := config.Get().Mail
	secretPlain := cur.ResendAPIKey
	if cur.Provider == corev1.MailProviderSMTP {
		secretPlain = cur.SMTPPassword
	}
	if rec != nil && rec.EncryptedSecret != "" {
		if dec, err := decryptSecret(rec.EncryptedSecret, resolveMasterKey(o.authCfg)); err == nil && dec != "" {
			secretPlain = dec
		}
	}
	return &corev1.MailSetting{
		Provider:          cur.Provider,
		FromEmail:         cur.FromEmail,
		FromName:          cur.FromName,
		ResendEndpoint:    cur.ResendEndpoint,
		SMTPHost:          cur.SMTPHost,
		SMTPPort:          cur.SMTPPort,
		SMTPUsername:      cur.SMTPUsername,
		SMTPTLSMode:       cur.SMTPTLSMode,
		SecretConfigured:  strings.TrimSpace(secretPlain) != "",
		SecretHint:        maskSecretHint(secretPlain),
		AllowSelfRegister: cur.AllowSelfRegister,
	}
}

func inferMailSource(base config.MailConfig) string {
	if base.IsConfigured() || base.AllowSelfRegister {
		return corev1.SettingSourceEnv
	}
	return corev1.SettingSourceDefault
}

func decodeAndApplyMailRow(next *config.Config, baseMail config.MailConfig, row corev1.PlatformSettingRecord, master string) {
	var st corev1.MailSetting
	if err := json.Unmarshal([]byte(row.DataJSON), &st); err != nil {
		log.Warn("settings: failed to decode mail override", "error", err)
		return
	}
	secret, err := decryptSecret(row.EncryptedSecret, master)
	if err != nil {
		log.Warn("settings: failed to decrypt mail secret", "error", err)
		return
	}
	applyMailOverride(&next.Mail, baseMail, &st, secret)
}

func (o *operator) testMail(ctx context.Context, in *corev1.MailSetting) *corev1.PlatformSettingTestResult {
	start := time.Now()
	res := &corev1.PlatformSettingTestResult{
		TypeMeta: metav1.TypeMeta{APIVersion: corev1.GroupVersion, Kind: corev1.KindPlatformSettingTestResult},
	}
	provider := strings.ToLower(strings.TrimSpace(in.Provider))
	if provider == "" || provider == corev1.MailProviderDisabled {
		res.OK = true
		res.LatencyMs = time.Since(start).Milliseconds()
		res.Message = "邮件服务当前为关闭状态"
		return res
	}
	testTo := strings.TrimSpace(in.TestTo)
	if testTo == "" || !strings.Contains(testTo, "@") {
		res.LatencyMs = time.Since(start).Milliseconds()
		res.Message = "请先填写有效的测试收件人邮箱"
		return res
	}
	cand, err := o.resolveCandidateMailConfig(ctx, in)
	if err != nil {
		res.LatencyMs = time.Since(start).Milliseconds()
		res.Message = err.Error()
		return res
	}
	sender, err := mail.NewSender(&cand)
	if err != nil {
		res.LatencyMs = time.Since(start).Milliseconds()
		res.Message = err.Error()
		return res
	}
	msg := mail.BuildTestEmailLocalized(cand.FromName, cand.Provider, mail.LocaleFromContext(ctx))
	msg.To = testTo
	sendErr := sender.Send(ctx, msg)
	res.LatencyMs = time.Since(start).Milliseconds()
	if sendErr != nil {
		res.Message = "发送测试邮件失败：" + sendErr.Error()
		res.Checks = []corev1.SettingProbeCheck{{Name: "send", OK: false, Message: res.Message, LatencyMs: res.LatencyMs}}
		return res
	}
	res.OK = true
	res.Message = fmt.Sprintf("测试邮件已发送至 %s，请查收收件箱", testTo)
	res.Checks = []corev1.SettingProbeCheck{{Name: "send", OK: true, Message: res.Message, LatencyMs: res.LatencyMs}}
	return res
}

func (o *operator) resolveCandidateMailConfig(ctx context.Context, in *corev1.MailSetting) (config.MailConfig, error) {
	provider := strings.ToLower(strings.TrimSpace(in.Provider))
	secret := strings.TrimSpace(in.Secret)
	if secret == "" {
		if rec, err := o.db.Get(ctx, corev1.SettingNameMail); err == nil && rec != nil && rec.EncryptedSecret != "" {
			if storedMailProvider(rec.DataJSON) == provider {
				if dec, dErr := decryptSecret(rec.EncryptedSecret, resolveMasterKey(o.authCfg)); dErr == nil {
					secret = dec
				}
			}
		}
	}
	if secret == "" {
		cur := config.Get().Mail
		switch provider {
		case corev1.MailProviderResend:
			secret = strings.TrimSpace(cur.ResendAPIKey)
		case corev1.MailProviderSMTP:
			secret = strings.TrimSpace(cur.SMTPPassword)
		}
	}
	if provider == corev1.MailProviderResend && secret == "" {
		return config.MailConfig{}, errors.New("请先填写 Resend API Key")
	}
	var cand config.MailConfig
	applyMailOverride(&cand, ensureBaseline().mail, in, secret)
	cand.Default()
	return cand, nil
}
