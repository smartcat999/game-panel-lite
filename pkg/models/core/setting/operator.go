package setting

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"strings"
	"time"

	"github.com/google/uuid"

	corev1 "github.com/smartcat999/game-panel-cloud/pkg/apis/core/v1"
	iamv1 "github.com/smartcat999/game-panel-cloud/pkg/apis/iam/v1"
	metav1 "github.com/smartcat999/game-panel-cloud/pkg/apis/meta/v1"
	"github.com/smartcat999/game-panel-cloud/pkg/config"
	"github.com/smartcat999/game-panel-cloud/pkg/infra/db"
	"github.com/smartcat999/game-panel-cloud/pkg/infra/log"
	"github.com/smartcat999/game-panel-cloud/pkg/infra/mq"
	"github.com/smartcat999/game-panel-cloud/pkg/infra/s3"
	"github.com/smartcat999/game-panel-cloud/pkg/models"
	"github.com/smartcat999/game-panel-cloud/pkg/repo"
	settingdb "github.com/smartcat999/game-panel-cloud/pkg/repo/core/setting"
)

const settingProbeTimeout = 4 * time.Second

// Operator manages cluster-scoped runtime integration settings (storage, observability).
type Operator interface {
	List(ctx context.Context) (*metav1.List[*corev1.PlatformSetting], error)
	Get(ctx context.Context, name string) (*corev1.PlatformSetting, error)
	Update(ctx context.Context, name string, in *corev1.PlatformSetting) (*corev1.PlatformSetting, error)
	Delete(ctx context.Context, name string) error
	Test(ctx context.Context, name string, in *corev1.PlatformSetting) (*corev1.PlatformSettingTestResult, error)
}

type operator struct {
	reg        *repo.Registry
	db         *settingdb.DB
	mq         mq.Interface
	authCfg    *config.AuthConfig
	httpClient *http.Client
}

func NewOperator(reg *repo.Registry, bus mq.Interface, authCfg *config.AuthConfig) Operator {
	return &operator{
		reg:        reg,
		db:         settingdb.NewDB(reg.Pool()),
		mq:         bus,
		authCfg:    authCfg,
		httpClient: &http.Client{Timeout: settingProbeTimeout},
	}
}

func (o *operator) List(ctx context.Context) (*metav1.List[*corev1.PlatformSetting], error) {
	names := []string{corev1.SettingNameStorage, corev1.SettingNameObservability, corev1.SettingNameRegistry, corev1.SettingNameMail}
	items := make([]*corev1.PlatformSetting, 0, len(names))
	for _, name := range names {
		item, err := o.Get(ctx, name)
		if err != nil {
			return nil, err
		}
		items = append(items, item)
	}
	return &metav1.List[*corev1.PlatformSetting]{
		TypeMeta: metav1.TypeMeta{APIVersion: corev1.GroupVersion, Kind: "PlatformSettingList"},
		Metadata: metav1.ListMeta{TotalCount: len(items)},
		Items:    items,
	}, nil
}

func (o *operator) Get(ctx context.Context, name string) (*corev1.PlatformSetting, error) {
	name = strings.TrimSpace(name)
	if !isSupportedSettingName(name) {
		return nil, models.ErrNotFound
	}
	base := ensureBaseline()
	rec, err := o.db.Get(ctx, name)
	if err != nil && !errors.Is(err, db.ErrNotFound) {
		return nil, err
	}
	out := newSettingHeader(name, rec)
	switch name {
	case corev1.SettingNameStorage:
		out.Storage = o.buildStorageView(rec, base.s3)
		if out.Source == "" {
			out.Source = inferStorageSource(base.s3)
		}
	case corev1.SettingNameObservability:
		out.Observability = o.buildObservabilityView(rec, base.obs)
		if out.Source == "" {
			out.Source = inferObsSource(base.obs)
		}
	case corev1.SettingNameRegistry:
		out.Registry = o.buildRegistryView(rec, base.registry)
		if out.Source == "" {
			out.Source = inferRegistrySource(base.registry)
		}
	case corev1.SettingNameMail:
		out.Mail = o.buildMailView(rec, base.mail)
		if out.Source == "" {
			out.Source = inferMailSource(base.mail)
		}
	}
	return out, nil
}

func isSupportedSettingName(name string) bool {
	return name == corev1.SettingNameStorage ||
		name == corev1.SettingNameObservability ||
		name == corev1.SettingNameRegistry ||
		name == corev1.SettingNameMail
}

func newSettingHeader(name string, rec *corev1.PlatformSettingRecord) *corev1.PlatformSetting {
	out := &corev1.PlatformSetting{
		TypeMeta: metav1.TypeMeta{APIVersion: corev1.GroupVersion, Kind: corev1.KindPlatformSetting},
		Metadata: metav1.ObjectMeta{Name: name},
		Locked:   config.Get().Server.ConfigUILocked,
	}
	if rec != nil {
		out.Metadata.UID = rec.UID
		out.Metadata.ResourceVersion = fmt.Sprintf("%d", rec.ResourceVersion)
		out.Metadata.CreationTimestamp = rec.CreatedAt
		out.Source = corev1.SettingSourceDatabase
		out.UpdatedBy = rec.UpdatedBy
		ts := rec.UpdatedAt
		out.UpdatedAt = &ts
	}
	return out
}

func (o *operator) Update(ctx context.Context, name string, in *corev1.PlatformSetting) (*corev1.PlatformSetting, error) {
	if config.Get().Server.ConfigUILocked {
		return nil, fmt.Errorf("%w: runtime configuration updates are locked by GP_CONFIG_UI_LOCKED", models.ErrForbidden)
	}
	cp := *in
	cp.Metadata.Name = strings.TrimSpace(name)
	cp.DefaultMeta()
	if err := cp.Validate(); err != nil {
		return nil, fmt.Errorf("%w: %v", models.ErrBadRequest, err)
	}
	dataJSON, encSecret, err := o.prepareStoredPayload(ctx, cp.Metadata.Name, &cp)
	if err != nil {
		return nil, err
	}
	actor := actorName(ctx)
	if _, err := o.db.Upsert(ctx, cp.Metadata.Name, dataJSON, encSecret, actor); err != nil {
		return nil, err
	}
	if err := ApplyAll(ctx, o.reg, o.authCfg); err != nil {
		return nil, err
	}
	o.publishUpdated(ctx, cp.Metadata.Name)
	return o.Get(ctx, cp.Metadata.Name)
}

func (o *operator) Delete(ctx context.Context, name string) error {
	if config.Get().Server.ConfigUILocked {
		return fmt.Errorf("%w: runtime configuration updates are locked by GP_CONFIG_UI_LOCKED", models.ErrForbidden)
	}
	if err := o.db.Delete(ctx, strings.TrimSpace(name)); err != nil {
		if errors.Is(err, db.ErrNotFound) {
			return models.ErrNotFound
		}
		return err
	}
	if err := ApplyAll(ctx, o.reg, o.authCfg); err != nil {
		return err
	}
	o.publishUpdated(ctx, strings.TrimSpace(name))
	return nil
}

func (o *operator) Test(ctx context.Context, name string, in *corev1.PlatformSetting) (*corev1.PlatformSettingTestResult, error) {
	name = strings.TrimSpace(name)
	cp := corev1.PlatformSetting{Metadata: metav1.ObjectMeta{Name: name}}
	if in != nil {
		cp = *in
		cp.Metadata.Name = name
	}
	if err := cp.Validate(); err != nil {
		return nil, fmt.Errorf("%w: %v", models.ErrBadRequest, err)
	}
	switch name {
	case corev1.SettingNameStorage:
		return o.testStorage(ctx, cp.Storage), nil
	case corev1.SettingNameObservability:
		return o.testObservability(ctx, cp.Observability), nil
	case corev1.SettingNameRegistry:
		return o.testRegistry(ctx, cp.Registry), nil
	case corev1.SettingNameMail:
		return o.testMail(ctx, cp.Mail), nil
	default:
		return nil, models.ErrNotFound
	}
}

func (o *operator) prepareStoredPayload(ctx context.Context, name string, in *corev1.PlatformSetting) (string, string, error) {
	if name == corev1.SettingNameObservability {
		raw, err := json.Marshal(in.Observability)
		return string(raw), "", err
	}
	if name == corev1.SettingNameRegistry {
		return o.prepareRegistryPayload(ctx, in.Registry)
	}
	if name == corev1.SettingNameMail {
		return o.prepareMailPayload(ctx, in.Mail)
	}
	baseS3 := ensureBaseline().s3
	st := *in.Storage
	st.Mode = strings.ToLower(strings.TrimSpace(st.Mode))
	if st.Mode == "" {
		st.Mode = corev1.StorageModeExternal
	}
	if st.Mode == corev1.StorageModeEmbedded && !baseS3.Embedded {
		return "", "", fmt.Errorf("%w: embedded object storage is only available when embedded S3 is started", models.ErrBadRequest)
	}
	encSecret, err := o.resolveEncryptedSecret(ctx, st.Mode, st.SecretKey, baseS3)
	if err != nil {
		return "", "", err
	}
	st.SecretKey = ""
	st.SecretKeyConfigured = false
	st.SecretKeyHint = ""
	raw, err := json.Marshal(&st)
	return string(raw), encSecret, err
}

func (o *operator) resolveEncryptedSecret(ctx context.Context, mode, inputSecret string, baseS3 config.S3Config) (string, error) {
	master := resolveMasterKey(o.authCfg)
	if plain := strings.TrimSpace(inputSecret); plain != "" {
		return encryptSecret(plain, master)
	}
	existing, err := o.db.Get(ctx, corev1.SettingNameStorage)
	if err == nil && existing != nil && existing.EncryptedSecret != "" {
		return existing.EncryptedSecret, nil
	}
	if mode == corev1.StorageModeExternal && strings.TrimSpace(baseS3.SecretKey) != "" {
		return encryptSecret(baseS3.SecretKey, master)
	}
	if mode == corev1.StorageModeExternal {
		return "", fmt.Errorf("%w: storage.secretKey is required", models.ErrBadRequest)
	}
	return "", nil
}

func (o *operator) buildStorageView(rec *corev1.PlatformSettingRecord, baseS3 config.S3Config) *corev1.StorageSetting {
	cur := config.Get().S3
	mode := resolveEffectiveStorageMode(rec, baseS3, cur)
	secretPlain := cur.SecretKey
	if rec != nil && rec.EncryptedSecret != "" {
		if dec, err := decryptSecret(rec.EncryptedSecret, resolveMasterKey(o.authCfg)); err == nil && dec != "" {
			secretPlain = dec
		}
	}
	return &corev1.StorageSetting{
		Mode:                mode,
		Endpoint:            cur.Endpoint,
		PublicEndpoint:      cur.PublicEndpoint,
		Region:              cur.Region,
		Bucket:              cur.Bucket,
		AccessKey:           cur.AccessKey,
		SecretKeyConfigured: strings.TrimSpace(secretPlain) != "",
		SecretKeyHint:       maskSecretHint(secretPlain),
		UsePathStyle:        cur.UsePathStyle,
		PresignTTLSeconds:   int64(cur.PresignTTL / time.Second),
		EmbeddedAvailable:   baseS3.Embedded,
	}
}

func (o *operator) buildObservabilityView(_ *corev1.PlatformSettingRecord, _ config.ObservabilityConfig) *corev1.ObservabilitySetting {
	cur := config.Get().Observability
	return &corev1.ObservabilitySetting{
		PrometheusURL:       cur.PrometheusURL,
		AlertmanagerURL:     cur.AlertmanagerURL,
		VictoriaLogsURL:     cur.VictoriaLogsURL,
		AuditLevel:          cur.AuditLevel,
		LocalMetricsEnabled: strings.TrimSpace(cur.PrometheusURL) == "",
	}
}

func resolveEffectiveStorageMode(rec *corev1.PlatformSettingRecord, baseS3, cur config.S3Config) string {
	if rec != nil {
		var st corev1.StorageSetting
		if json.Unmarshal([]byte(rec.DataJSON), &st) == nil && strings.TrimSpace(st.Mode) != "" {
			return strings.ToLower(strings.TrimSpace(st.Mode))
		}
	}
	if baseS3.Embedded {
		return corev1.StorageModeEmbedded
	}
	if cur.IsConfigured() {
		return corev1.StorageModeExternal
	}
	return corev1.StorageModeDisabled
}

func inferStorageSource(base config.S3Config) string {
	if base.IsConfigured() || base.Embedded {
		return corev1.SettingSourceEnv
	}
	return corev1.SettingSourceDefault
}

func inferObsSource(base config.ObservabilityConfig) string {
	if base.PrometheusURL != "" || base.AlertmanagerURL != "" || base.VictoriaLogsURL != "" {
		return corev1.SettingSourceEnv
	}
	return corev1.SettingSourceDefault
}

func (o *operator) publishUpdated(ctx context.Context, name string) {
	if o.mq == nil {
		return
	}
	ev := mq.Event{
		Type:       mq.EventUpdated,
		APIVersion: corev1.GroupVersion,
		Kind:       corev1.KindPlatformSetting,
		Name:       name,
	}
	if err := o.mq.Publish(ctx, mq.TopicSetting, ev); err != nil {
		log.Warn("settings: failed to publish hot-reload event", "name", name, "error", err)
	}
}

func actorName(ctx context.Context) string {
	if u, ok := iamv1.UserFrom(ctx); ok && u.Name != "" {
		return u.Name
	}
	return ""
}

func (o *operator) testStorage(ctx context.Context, in *corev1.StorageSetting) *corev1.PlatformSettingTestResult {
	start := time.Now()
	res := &corev1.PlatformSettingTestResult{
		TypeMeta: metav1.TypeMeta{APIVersion: corev1.GroupVersion, Kind: corev1.KindPlatformSettingTestResult},
	}
	mode := strings.ToLower(strings.TrimSpace(in.Mode))
	if mode == corev1.StorageModeDisabled {
		res.OK = true
		res.Message = "对象存储已禁用"
		return res
	}
	cfg, err := o.resolveCandidateS3Config(ctx, in)
	if err != nil {
		res.Message = err.Error()
		res.LatencyMs = time.Since(start).Milliseconds()
		return res
	}
	cli := s3.NewClient(&cfg, o.httpClient)
	probeKey := "__gp_setting_probe__/" + uuid.NewString()
	checks := runS3ProbeChecks(ctx, cli, probeKey)
	res.Checks = checks
	res.LatencyMs = time.Since(start).Milliseconds()
	res.OK = true
	for _, c := range checks {
		if !c.OK {
			res.OK = false
			res.Message = c.Message
			break
		}
	}
	if res.OK {
		res.Message = fmt.Sprintf("S3 存储桶 %s 读写连通性校验通过", cfg.Bucket)
	}
	return res
}

func (o *operator) resolveCandidateS3Config(ctx context.Context, in *corev1.StorageSetting) (config.S3Config, error) {
	baseS3 := ensureBaseline().s3
	mode := strings.ToLower(strings.TrimSpace(in.Mode))
	if mode == corev1.StorageModeEmbedded {
		if !baseS3.Embedded {
			return config.S3Config{}, errors.New("当前运行模式未启用内置对象存储")
		}
		return baseS3, nil
	}
	secret := strings.TrimSpace(in.SecretKey)
	if secret == "" {
		if rec, err := o.db.Get(ctx, corev1.SettingNameStorage); err == nil && rec != nil && rec.EncryptedSecret != "" {
			if dec, dErr := decryptSecret(rec.EncryptedSecret, resolveMasterKey(o.authCfg)); dErr == nil {
				secret = dec
			}
		}
	}
	if secret == "" {
		secret = strings.TrimSpace(config.Get().S3.SecretKey)
	}
	if secret == "" {
		return config.S3Config{}, errors.New("请填写 SecretKey")
	}
	cfg := config.S3Config{
		Endpoint:       strings.TrimSpace(in.Endpoint),
		PublicEndpoint: strings.TrimSpace(in.PublicEndpoint),
		Region:         strings.TrimSpace(in.Region),
		Bucket:         strings.TrimSpace(in.Bucket),
		AccessKey:      strings.TrimSpace(in.AccessKey),
		SecretKey:      secret,
		UsePathStyle:   in.UsePathStyle,
	}
	cfg.Default()
	return cfg, nil
}

func runS3ProbeChecks(ctx context.Context, cli s3.Interface, probeKey string) []corev1.SettingProbeCheck {
	checks := make([]corev1.SettingProbeCheck, 0, 3)
	t0 := time.Now()
	if err := cli.Ping(ctx); err != nil {
		return append(checks, corev1.SettingProbeCheck{Name: "ping", OK: false, Message: err.Error(), LatencyMs: time.Since(t0).Milliseconds()})
	}
	checks = append(checks, corev1.SettingProbeCheck{Name: "ping", OK: true, Message: "Bucket 可达", LatencyMs: time.Since(t0).Milliseconds()})

	t1 := time.Now()
	if err := cli.Put(ctx, probeKey, strings.NewReader("ok"), 2, "text/plain"); err != nil {
		return append(checks, corev1.SettingProbeCheck{Name: "put", OK: false, Message: err.Error(), LatencyMs: time.Since(t1).Milliseconds()})
	}
	checks = append(checks, corev1.SettingProbeCheck{Name: "put", OK: true, Message: "探针写入成功", LatencyMs: time.Since(t1).Milliseconds()})

	t2 := time.Now()
	if err := cli.Delete(ctx, probeKey); err != nil {
		return append(checks, corev1.SettingProbeCheck{Name: "delete", OK: false, Message: err.Error(), LatencyMs: time.Since(t2).Milliseconds()})
	}
	checks = append(checks, corev1.SettingProbeCheck{Name: "delete", OK: true, Message: "探针清理成功", LatencyMs: time.Since(t2).Milliseconds()})
	return checks
}

func (o *operator) testObservability(ctx context.Context, in *corev1.ObservabilitySetting) *corev1.PlatformSettingTestResult {
	start := time.Now()
	res := &corev1.PlatformSettingTestResult{
		TypeMeta: metav1.TypeMeta{APIVersion: corev1.GroupVersion, Kind: corev1.KindPlatformSettingTestResult},
		OK:       true,
	}
	targets := []struct {
		name string
		base string
		path string
	}{
		{name: "prometheus", base: strings.TrimSpace(in.PrometheusURL), path: "/-/ready"},
		{name: "alertmanager", base: strings.TrimSpace(in.AlertmanagerURL), path: "/-/ready"},
		{name: "victoriaLogs", base: strings.TrimSpace(in.VictoriaLogsURL), path: "/health"},
	}
	for _, target := range targets {
		if target.base == "" {
			continue
		}
		chk := o.probeHTTPHealth(ctx, target.name, strings.TrimRight(target.base, "/")+target.path)
		res.Checks = append(res.Checks, chk)
		if !chk.OK && res.OK {
			res.OK = false
			res.Message = chk.Message
		}
	}
	res.LatencyMs = time.Since(start).Milliseconds()
	if len(res.Checks) == 0 {
		res.Message = "未配置外部观测地址（将使用内置本地指标）"
	} else if res.OK {
		res.Message = "所有外部观测端点连通性校验通过"
	}
	return res
}

func (o *operator) probeHTTPHealth(ctx context.Context, name, targetURL string) corev1.SettingProbeCheck {
	t0 := time.Now()
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, targetURL, nil)
	if err != nil {
		return corev1.SettingProbeCheck{Name: name, OK: false, Message: err.Error(), LatencyMs: time.Since(t0).Milliseconds()}
	}
	resp, err := o.httpClient.Do(req)
	if err != nil {
		return corev1.SettingProbeCheck{Name: name, OK: false, Message: err.Error(), LatencyMs: time.Since(t0).Milliseconds()}
	}
	_ = resp.Body.Close()
	if resp.StatusCode >= 400 {
		return corev1.SettingProbeCheck{
			Name:      name,
			OK:        false,
			Message:   fmt.Sprintf("%s 返回 HTTP %d", name, resp.StatusCode),
			LatencyMs: time.Since(t0).Milliseconds(),
		}
	}
	return corev1.SettingProbeCheck{
		Name:      name,
		OK:        true,
		Message:   fmt.Sprintf("HTTP %d", resp.StatusCode),
		LatencyMs: time.Since(t0).Milliseconds(),
	}
}
