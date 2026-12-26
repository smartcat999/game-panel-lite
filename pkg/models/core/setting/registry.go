package setting

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"strings"
	"time"

	corev1 "github.com/smartcat999/game-panel-cloud/pkg/apis/core/v1"
	metav1 "github.com/smartcat999/game-panel-cloud/pkg/apis/meta/v1"
	"github.com/smartcat999/game-panel-cloud/pkg/config"
	"github.com/smartcat999/game-panel-cloud/pkg/infra/db"
	"github.com/smartcat999/game-panel-cloud/pkg/infra/log"
	"github.com/smartcat999/game-panel-cloud/pkg/models"
	"github.com/smartcat999/game-panel-cloud/pkg/repo"
	cbrepo "github.com/smartcat999/game-panel-cloud/pkg/repo/core/cloudbinding"
)

type remoteRegistryInfo struct {
	Version                  string `json:"version"`
	Edition                  string `json:"edition"`
	AnonymousAccess          string `json:"anonymousAccess"`
	AuthenticatedPullThrough string `json:"authenticatedPullThrough"`
	AuthRequired             bool   `json:"authRequired"`
	CallerAuthenticated      bool   `json:"callerAuthenticated"`
	CallerPullThrough        bool   `json:"callerPullThrough"`
	RepositoryCount          int64  `json:"repositoryCount"`
	ArtifactCount            int64  `json:"artifactCount"`
}

func applyRegistryOverride(dst *config.RegistryConfig, base config.RegistryConfig, st *corev1.RegistrySetting, secret string) {
	mode := strings.ToLower(strings.TrimSpace(st.Mode))
	if mode == "" {
		mode = base.Mode
	}
	dst.Mode = mode
	if mode == corev1.RegistryModeEmbedded {
		dst.Endpoint = ""
		dst.AuthMode = corev1.RegistryAuthModeNone
		dst.Token = ""
	} else {
		dst.Endpoint = strings.TrimRight(strings.TrimSpace(st.Endpoint), "/")
		dst.AuthMode = strings.TrimSpace(st.AuthMode)
		if dst.AuthMode == "" {
			dst.AuthMode = corev1.RegistryAuthModeNone
		}
		if dst.AuthMode == corev1.RegistryAuthModeToken {
			dst.Token = secret
		} else {
			dst.Token = ""
		}
	}
	if v := strings.TrimSpace(st.AnonymousAccess); v != "" {
		dst.AnonymousAccess = v
	}
	if v := strings.TrimSpace(st.AuthenticatedPullThrough); v != "" {
		dst.AuthenticatedPullThrough = v
	}
}

func (o *operator) prepareRegistryPayload(ctx context.Context, in *corev1.RegistrySetting) (string, string, error) {
	baseReg := ensureBaseline().registry
	st := *in
	st.Mode = strings.ToLower(strings.TrimSpace(st.Mode))
	if st.Mode == "" {
		st.Mode = corev1.RegistryModeEmbedded
	}
	st.AuthMode = strings.TrimSpace(st.AuthMode)
	if st.AuthMode == "" {
		st.AuthMode = corev1.RegistryAuthModeNone
	}
	st.Endpoint = strings.TrimRight(strings.TrimSpace(st.Endpoint), "/")
	if st.Mode == corev1.RegistryModeEmbedded {
		st.Endpoint = ""
		st.AuthMode = corev1.RegistryAuthModeNone
	}
	encSecret, err := o.resolveEncryptedRegistryToken(ctx, st.Mode, st.AuthMode, st.Token, baseReg)
	if err != nil {
		return "", "", err
	}
	st.Token = ""
	st.TokenConfigured = false
	st.TokenHint = ""
	raw, err := json.Marshal(&st)
	return string(raw), encSecret, err
}

func (o *operator) resolveEncryptedRegistryToken(ctx context.Context, mode, authMode, inputToken string, baseReg config.RegistryConfig) (string, error) {
	if mode != corev1.RegistryModeExternal || authMode != corev1.RegistryAuthModeToken {
		return "", nil
	}
	master := resolveMasterKey(o.authCfg)
	if plain := strings.TrimSpace(inputToken); plain != "" {
		return encryptSecret(plain, master)
	}
	existing, err := o.db.Get(ctx, corev1.SettingNameRegistry)
	if err == nil && existing != nil && existing.EncryptedSecret != "" {
		return existing.EncryptedSecret, nil
	}
	if strings.TrimSpace(baseReg.Token) != "" {
		return encryptSecret(baseReg.Token, master)
	}
	return "", fmt.Errorf("%w: registry.token is required when authMode=token", models.ErrBadRequest)
}

func (o *operator) buildRegistryView(rec *corev1.PlatformSettingRecord, _ config.RegistryConfig) *corev1.RegistrySetting {
	cur := config.Get().Registry
	tokenPlain := cur.Token
	if rec != nil && rec.EncryptedSecret != "" {
		if dec, err := decryptSecret(rec.EncryptedSecret, resolveMasterKey(o.authCfg)); err == nil && dec != "" {
			tokenPlain = dec
		}
	}
	return &corev1.RegistrySetting{
		Mode:                     cur.Mode,
		Endpoint:                 cur.Endpoint,
		AuthMode:                 cur.AuthMode,
		TokenConfigured:          strings.TrimSpace(tokenPlain) != "",
		TokenHint:                maskSecretHint(tokenPlain),
		AnonymousAccess:          cur.AnonymousAccess,
		AuthenticatedPullThrough: cur.AuthenticatedPullThrough,
	}
}

func inferRegistrySource(base config.RegistryConfig) string {
	if base.Endpoint != "" || base.Mode == corev1.RegistryModeExternal ||
		(base.AnonymousAccess != "" && base.AnonymousAccess != corev1.RegistryAnonymousDisabled) ||
		(base.AuthenticatedPullThrough != "" && base.AuthenticatedPullThrough != corev1.RegistryPullThroughEnabled) {
		return corev1.SettingSourceEnv
	}
	return corev1.SettingSourceDefault
}

// ResolveExternalRegistry returns the active external registry endpoint and bearer token.
// When authMode=cloudBinding, credentials are dynamically loaded from the active CloudBinding.
func ResolveExternalRegistry(ctx context.Context, reg *repo.Registry, authCfg *config.AuthConfig) (bool, string, string, error) {
	cfg := config.Get().Registry
	if !strings.EqualFold(strings.TrimSpace(cfg.Mode), corev1.RegistryModeExternal) {
		return false, "", "", nil
	}
	switch strings.TrimSpace(cfg.AuthMode) {
	case corev1.RegistryAuthModeCloudBinding:
		ep, tok, err := resolveCloudBindingRegistry(ctx, reg, authCfg)
		if err != nil {
			return true, "", "", err
		}
		return true, ep, tok, nil
	case corev1.RegistryAuthModeToken:
		return true, strings.TrimRight(strings.TrimSpace(cfg.Endpoint), "/"), strings.TrimSpace(cfg.Token), nil
	default:
		return true, strings.TrimRight(strings.TrimSpace(cfg.Endpoint), "/"), "", nil
	}
}

func resolveCloudBindingRegistry(ctx context.Context, reg *repo.Registry, authCfg *config.AuthConfig) (string, string, error) {
	if reg == nil || reg.Pool() == nil {
		return "", "", errors.New("云端连接存储不可用")
	}
	store := cbrepo.NewDB(reg.Pool())
	b, err := store.Get(ctx, corev1.DefaultCloudBindingName)
	if err != nil {
		if errors.Is(err, db.ErrNotFound) {
			return "", "", errors.New("尚未建立云端连接，请先在「云端连接」中完成授权")
		}
		return "", "", err
	}
	if b.Status.Phase != corev1.CloudBindingPhaseConnected && b.Status.Phase != corev1.CloudBindingPhaseDegraded {
		return "", "", errors.New("云端连接未处于已连接状态，请先完成授权")
	}
	creds, err := store.LoadCredentials(ctx, b.Metadata.UID, cloudBindingSecret(authCfg))
	if err != nil || strings.TrimSpace(creds.EdgeToken) == "" {
		return "", "", errors.New("云端连接凭证缺失，请重新授权")
	}
	ep := strings.TrimRight(strings.TrimSpace(b.Spec.CloudURL), "/")
	if ep == "" {
		return "", "", errors.New("云端连接地址为空")
	}
	return ep, strings.TrimSpace(creds.EdgeToken), nil
}

func cloudBindingSecret(authCfg *config.AuthConfig) string {
	if authCfg != nil && strings.TrimSpace(authCfg.JWTSecret) != "" {
		return authCfg.JWTSecret
	}
	if cfg := config.Get(); cfg != nil && strings.TrimSpace(cfg.Auth.JWTSecret) != "" {
		return cfg.Auth.JWTSecret
	}
	return config.DefaultJWTSecret
}

func (o *operator) testRegistry(ctx context.Context, in *corev1.RegistrySetting) *corev1.PlatformSettingTestResult {
	start := time.Now()
	res := &corev1.PlatformSettingTestResult{
		TypeMeta: metav1.TypeMeta{APIVersion: corev1.GroupVersion, Kind: corev1.KindPlatformSettingTestResult},
	}
	mode := strings.ToLower(strings.TrimSpace(in.Mode))
	if mode == "" || mode == corev1.RegistryModeEmbedded {
		res.OK = true
		res.LatencyMs = time.Since(start).Milliseconds()
		res.Message = "当前使用内置本地镜像站"
		return res
	}
	endpoint, bearer, err := o.resolveCandidateRegistryEndpoint(ctx, in)
	if err != nil {
		res.Message = err.Error()
		res.LatencyMs = time.Since(start).Milliseconds()
		return res
	}
	info, status, err := o.probeRemoteRegistryInfo(ctx, endpoint, bearer)
	res.LatencyMs = time.Since(start).Milliseconds()
	if err != nil {
		res.Message = err.Error()
		res.Checks = []corev1.SettingProbeCheck{{Name: "info", OK: false, Message: err.Error(), LatencyMs: res.LatencyMs}}
		return res
	}
	return buildRegistryProbeResult(info, status, in.AuthMode, res.LatencyMs)
}

func (o *operator) resolveCandidateRegistryEndpoint(ctx context.Context, in *corev1.RegistrySetting) (string, string, error) {
	switch strings.TrimSpace(in.AuthMode) {
	case corev1.RegistryAuthModeCloudBinding:
		return resolveCloudBindingRegistry(ctx, o.reg, o.authCfg)
	case corev1.RegistryAuthModeToken:
		tok := strings.TrimSpace(in.Token)
		if tok == "" {
			if rec, err := o.db.Get(ctx, corev1.SettingNameRegistry); err == nil && rec != nil && rec.EncryptedSecret != "" {
				if dec, dErr := decryptSecret(rec.EncryptedSecret, resolveMasterKey(o.authCfg)); dErr == nil {
					tok = dec
				}
			}
		}
		if tok == "" {
			tok = strings.TrimSpace(config.Get().Registry.Token)
		}
		if tok == "" {
			return "", "", errors.New("请填写访问令牌")
		}
		return strings.TrimRight(strings.TrimSpace(in.Endpoint), "/"), tok, nil
	default:
		return strings.TrimRight(strings.TrimSpace(in.Endpoint), "/"), "", nil
	}
}

func (o *operator) probeRemoteRegistryInfo(ctx context.Context, endpoint, bearer string) (*remoteRegistryInfo, int, error) {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, endpoint+"/apis/registry.gamepanel.io/v1/info", nil)
	if err != nil {
		return nil, 0, err
	}
	if bearer != "" {
		req.Header.Set("Authorization", "Bearer "+bearer)
	}
	resp, err := o.httpClient.Do(req)
	if err != nil {
		return nil, 0, fmt.Errorf("无法连接外部镜像站：%w", err)
	}
	defer func() { _ = resp.Body.Close() }()
	body, _ := io.ReadAll(io.LimitReader(resp.Body, 8192))
	if resp.StatusCode == http.StatusUnauthorized || resp.StatusCode == http.StatusForbidden {
		return nil, resp.StatusCode, fmt.Errorf("外部镜像站拒绝访问（HTTP %d），请检查访问令牌或云端授权状态", resp.StatusCode)
	}
	if resp.StatusCode >= 400 {
		return nil, resp.StatusCode, fmt.Errorf("外部镜像站返回 HTTP %d：%s", resp.StatusCode, strings.TrimSpace(string(body)))
	}
	var info remoteRegistryInfo
	if err := json.Unmarshal(body, &info); err != nil {
		return nil, resp.StatusCode, errors.New("目标地址返回的不是有效的 GamePanel Registry 接口")
	}
	return &info, resp.StatusCode, nil
}

func buildRegistryProbeResult(info *remoteRegistryInfo, _ int, authMode string, latencyMs int64) *corev1.PlatformSettingTestResult {
	res := &corev1.PlatformSettingTestResult{
		TypeMeta:  metav1.TypeMeta{APIVersion: corev1.GroupVersion, Kind: corev1.KindPlatformSettingTestResult},
		LatencyMs: latencyMs,
	}
	if info.AuthRequired && !info.CallerAuthenticated {
		res.OK = false
		res.Message = "目标镜像站未开启匿名访问，请配置访问令牌或选择复用云端连接"
		res.Checks = []corev1.SettingProbeCheck{{Name: "auth", OK: false, Message: res.Message, LatencyMs: latencyMs}}
		return res
	}
	if strings.TrimSpace(authMode) != corev1.RegistryAuthModeNone && !info.CallerAuthenticated {
		res.OK = false
		res.Message = "凭证未被目标镜像站识别为已认证身份，请检查令牌是否正确"
		res.Checks = []corev1.SettingProbeCheck{{Name: "auth", OK: false, Message: res.Message, LatencyMs: latencyMs}}
		return res
	}
	ptLabel := "仅已缓存资源"
	if info.CallerPullThrough {
		ptLabel = "支持按需回源拉取"
	} else if !info.CallerAuthenticated && info.AnonymousAccess == corev1.RegistryAnonymousCatalogOnly {
		ptLabel = "仅公开目录与缩略图（大文件需认证）"
	}
	res.OK = true
	res.Message = fmt.Sprintf("连接成功（%d 个仓库 · %d 个已缓存版本 · %s）", info.RepositoryCount, info.ArtifactCount, ptLabel)
	res.Checks = []corev1.SettingProbeCheck{{Name: "info", OK: true, Message: res.Message, LatencyMs: latencyMs}}
	return res
}

func decodeAndApplyRegistryRow(next *config.Config, baseReg config.RegistryConfig, row corev1.PlatformSettingRecord, master string) {
	var st corev1.RegistrySetting
	if err := json.Unmarshal([]byte(row.DataJSON), &st); err != nil {
		log.Warn("settings: failed to decode registry override", "error", err)
		return
	}
	secret, err := decryptSecret(row.EncryptedSecret, master)
	if err != nil {
		log.Warn("settings: failed to decrypt registry token", "error", err)
		return
	}
	applyRegistryOverride(&next.Registry, baseReg, &st, secret)
}
