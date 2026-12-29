package authcode

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"math/big"
	"strings"
	"time"

	iamv1 "github.com/smartcat999/game-panel-cloud/pkg/apis/iam/v1"
	metav1 "github.com/smartcat999/game-panel-cloud/pkg/apis/meta/v1"
	"github.com/smartcat999/game-panel-cloud/pkg/config"
	"github.com/smartcat999/game-panel-cloud/pkg/infra/cache"
	"github.com/smartcat999/game-panel-cloud/pkg/infra/db"
	"github.com/smartcat999/game-panel-cloud/pkg/infra/mail"
	"github.com/smartcat999/game-panel-cloud/pkg/infra/mq"
	"github.com/smartcat999/game-panel-cloud/pkg/models"
	usermodel "github.com/smartcat999/game-panel-cloud/pkg/models/iam/user"
	"github.com/smartcat999/game-panel-cloud/pkg/repo"
	userdb "github.com/smartcat999/game-panel-cloud/pkg/repo/iam/user"
)

const (
	codeTTL           = 10 * time.Minute
	cooldownTTL       = 60 * time.Second
	hourlyWindow      = time.Hour
	maxHourlyPerEmail = 5
	maxHourlyPerIP    = 15
	maxVerifyAttempts = 5
	lockTTL           = 3 * time.Second
	lockWait          = 2 * time.Second

	resetSentMessage       = "如果该邮箱已注册，验证码已发送至收件箱"
	registerSentMessage    = "验证码已发送，请查收邮箱"
	changeEmailSentMessage = "验证码已发送，请查收新邮箱"
	reauthVerifiedMessage  = "身份验证通过"
)

type storedCode struct {
	Hash      string    `json:"hash"`
	Attempts  int       `json:"attempts"`
	ExpiresAt time.Time `json:"expiresAt"`
}

type rateCounter struct {
	Count   int       `json:"count"`
	ResetAt time.Time `json:"resetAt"`
}

// SenderFactory constructs a mail.Sender for outbound verification emails.
type SenderFactory func(*config.MailConfig) (mail.Sender, error)

// Operator issues and verifies single-use email verification codes, re-authentication tokens, and password resets.
type Operator interface {
	SendCode(ctx context.Context, in *iamv1.VerificationCode, clientIP string) (*iamv1.VerificationCode, error)
	VerifyAndConsume(ctx context.Context, purpose, email, code string) error
	VerifyReauth(ctx context.Context, userName, token string) error
	ConsumeReauth(ctx context.Context, userName, token string) error
	ResetPassword(ctx context.Context, in *iamv1.PasswordReset) (*iamv1.PasswordReset, error)
}

type operator struct {
	userDB        *userdb.DB
	userOp        usermodel.Operator
	cache         cache.Interface
	senderFactory SenderFactory
}

func NewOperator(reg *repo.Registry, cacheStore cache.Interface, revoker usermodel.SessionRevoker, bus mq.Interface) Operator {
	return NewOperatorWithSender(reg, cacheStore, revoker, bus, mail.NewSender)
}

func NewOperatorWithSender(reg *repo.Registry, cacheStore cache.Interface, revoker usermodel.SessionRevoker, bus mq.Interface, factory SenderFactory) Operator {
	op := &operator{cache: cacheStore, senderFactory: factory}
	if op.senderFactory == nil {
		op.senderFactory = mail.NewSender
	}
	if reg != nil && reg.Pool() != nil {
		op.userDB = userdb.NewDB(reg.Pool())
		op.userOp = usermodel.NewOperatorWithRevoker(reg, revoker, bus)
	}
	return op
}

func (o *operator) SendCode(ctx context.Context, in *iamv1.VerificationCode, clientIP string) (*iamv1.VerificationCode, error) {
	if in == nil {
		return nil, fmt.Errorf("%w: request payload is required", models.ErrBadRequest)
	}
	if err := in.Validate(); err != nil {
		return nil, fmt.Errorf("%w: %v", models.ErrBadRequest, err)
	}
	if o.cache == nil {
		return nil, fmt.Errorf("%w: verification cache is unavailable", models.ErrBadGateway)
	}
	purpose := strings.ToLower(strings.TrimSpace(in.Purpose))
	if purpose == iamv1.VerificationPurposeReauth {
		return o.issueReauthToken(ctx, in.CurrentPassword, clientIP)
	}
	cfg := config.Get()
	if !cfg.Mail.IsConfigured() {
		return nil, fmt.Errorf("%w: 邮件服务尚未配置，暂不支持发送邮箱验证码", models.ErrBadRequest)
	}
	email := normalizeEmail(in.Email)
	if purpose == iamv1.VerificationPurposeChangeEmail {
		return o.sendChangeEmailCode(ctx, &cfg.Mail, email, in.ReauthToken, clientIP)
	}
	if purpose == iamv1.VerificationPurposeRegister &&
		(strings.EqualFold(strings.TrimSpace(cfg.Edition), config.EditionLite) || !cfg.Mail.AllowSelfRegister) {
		return nil, fmt.Errorf("%w: 当前站点未开放自助注册", models.ErrForbidden)
	}
	if err := o.enforceSendRateLimits(ctx, purpose, email, clientIP); err != nil {
		return nil, err
	}
	if skip, err := o.checkAccountExists(ctx, purpose, email); err != nil {
		return nil, err
	} else if skip {
		_ = o.cache.Set(ctx, cooldownCacheKey(purpose, email), "1", cooldownTTL)
		return sentResponse(email, purpose, resetSentMessage), nil
	}
	return o.issueAndSendCode(ctx, &cfg.Mail, purpose, email)
}

func (o *operator) issueReauthToken(ctx context.Context, currentPassword, clientIP string) (*iamv1.VerificationCode, error) {
	userName, err := resolveAuthenticatedUser(ctx)
	if err != nil {
		return nil, err
	}
	if err := o.enforceReauthRateLimits(ctx, userName, clientIP); err != nil {
		return nil, err
	}
	if o.userDB == nil {
		return nil, fmt.Errorf("%w: user store is unavailable", models.ErrBadGateway)
	}
	user, err := o.userDB.Get(ctx, userName)
	if err != nil || user == nil {
		return nil, fmt.Errorf("%w: 账号不存在", models.ErrNotFound)
	}
	if !usermodel.VerifyPassword(user.Spec.PasswordHash, currentPassword) {
		return nil, fmt.Errorf("%w: 当前密码不正确", models.ErrBadRequest)
	}
	token, err := generateRandomToken()
	if err != nil {
		return nil, err
	}
	if err := o.cache.Set(ctx, reauthCacheKey(userName, token), "1", codeTTL); err != nil {
		return nil, err
	}
	return &iamv1.VerificationCode{
		TypeMeta:         metav1.TypeMeta{APIVersion: iamv1.GroupVersion, Kind: iamv1.KindVerificationCode},
		Purpose:          iamv1.VerificationPurposeReauth,
		ReauthToken:      token,
		MailConfigured:   config.Get().Mail.IsConfigured(),
		ExpiresInSeconds: int(codeTTL.Seconds()),
		Message:          reauthVerifiedMessage,
	}, nil
}

func (o *operator) sendChangeEmailCode(ctx context.Context, mailCfg *config.MailConfig, email, reauthToken, clientIP string) (*iamv1.VerificationCode, error) {
	userName, err := resolveAuthenticatedUser(ctx)
	if err != nil {
		return nil, err
	}
	if err := o.VerifyReauth(ctx, userName, reauthToken); err != nil {
		return nil, err
	}
	if o.userDB != nil {
		if current, err := o.userDB.Get(ctx, userName); err == nil && current != nil {
			if strings.EqualFold(strings.TrimSpace(current.Spec.Email), email) {
				return nil, fmt.Errorf("%w: 新邮箱不能与当前邮箱相同", models.ErrBadRequest)
			}
		}
	}
	if existing, err := o.findUserByEmail(ctx, email); err != nil {
		return nil, err
	} else if existing != nil && existing.Metadata.Name != userName {
		return nil, fmt.Errorf("%w: 该邮箱已被其他账号使用", models.ErrConflict)
	}
	if err := o.enforceSendRateLimits(ctx, iamv1.VerificationPurposeChangeEmail, email, clientIP); err != nil {
		return nil, err
	}
	return o.issueAndSendCode(ctx, mailCfg, iamv1.VerificationPurposeChangeEmail, email)
}

func (o *operator) VerifyReauth(ctx context.Context, userName, token string) error {
	if o.cache == nil {
		return fmt.Errorf("%w: verification cache is unavailable", models.ErrBadGateway)
	}
	userName = strings.TrimSpace(userName)
	token = strings.TrimSpace(token)
	if userName == "" || token == "" {
		return fmt.Errorf("%w: 请先验证当前登录密码", models.ErrBadRequest)
	}
	exists, err := o.cache.Exists(ctx, reauthCacheKey(userName, token))
	if err != nil || !exists {
		return fmt.Errorf("%w: 身份验证已过期，请重新验证当前密码", models.ErrBadRequest)
	}
	return nil
}

func (o *operator) ConsumeReauth(ctx context.Context, userName, token string) error {
	if o.cache == nil || strings.TrimSpace(userName) == "" || strings.TrimSpace(token) == "" {
		return nil
	}
	return o.cache.Delete(ctx, reauthCacheKey(strings.TrimSpace(userName), strings.TrimSpace(token)))
}

func (o *operator) checkAccountExists(ctx context.Context, purpose, email string) (bool, error) {
	existing, err := o.findUserByEmail(ctx, email)
	if err != nil {
		return false, err
	}
	if purpose == iamv1.VerificationPurposeRegister {
		if existing != nil {
			return false, fmt.Errorf("%w: 该邮箱已被注册", models.ErrConflict)
		}
		return false, nil
	}
	return existing == nil, nil
}

func (o *operator) issueAndSendCode(ctx context.Context, mailCfg *config.MailConfig, purpose, email string) (*iamv1.VerificationCode, error) {
	code, err := generateSixDigitCode()
	if err != nil {
		return nil, err
	}
	sender, err := o.senderFactory(mailCfg)
	if err != nil {
		return nil, fmt.Errorf("%w: %v", models.ErrBadRequest, err)
	}
	actionLabel, replyMsg := "账号注册", registerSentMessage
	switch purpose {
	case iamv1.VerificationPurposeResetPassword:
		actionLabel, replyMsg = "重置密码", resetSentMessage
	case iamv1.VerificationPurposeChangeEmail:
		actionLabel, replyMsg = "更换绑定邮箱", changeEmailSentMessage
	}
	msg := mail.BuildVerificationEmail(mailCfg.FromName, actionLabel, code, int(codeTTL/time.Minute))
	msg.To = email
	if err := sender.Send(ctx, msg); err != nil {
		return nil, fmt.Errorf("%w: 验证码邮件发送失败：%v", models.ErrBadGateway, err)
	}
	raw, err := json.Marshal(storedCode{
		Hash:      hashString(code),
		Attempts:  0,
		ExpiresAt: time.Now().Add(codeTTL),
	})
	if err != nil {
		return nil, err
	}
	if err := o.cache.Set(ctx, codeCacheKey(purpose, email), string(raw), codeTTL); err != nil {
		return nil, err
	}
	_ = o.cache.Set(ctx, cooldownCacheKey(purpose, email), "1", cooldownTTL)
	return sentResponse(email, purpose, replyMsg), nil
}

func (o *operator) VerifyAndConsume(ctx context.Context, purpose, email, code string) error {
	if o.cache == nil {
		return fmt.Errorf("%w: verification cache is unavailable", models.ErrBadGateway)
	}
	purpose = strings.ToLower(strings.TrimSpace(purpose))
	email = normalizeEmail(email)
	code = strings.TrimSpace(code)
	if email == "" || code == "" {
		return fmt.Errorf("%w: 请输入 6 位邮箱验证码", models.ErrBadRequest)
	}
	key := codeCacheKey(purpose, email)
	unlock, ok := cache.LockOn(ctx, o.cache, key+":lock", lockTTL, lockWait)
	if !ok {
		return fmt.Errorf("%w: 验证请求过于频繁，请稍后重试", models.ErrTooManyRequests)
	}
	defer unlock()

	raw, err := o.cache.Get(ctx, key)
	if err != nil {
		return fmt.Errorf("%w: 验证码错误或已过期", models.ErrBadRequest)
	}
	var rec storedCode
	if json.Unmarshal([]byte(raw), &rec) != nil || time.Now().After(rec.ExpiresAt) {
		_ = o.cache.Delete(ctx, key)
		return fmt.Errorf("%w: 验证码错误或已过期", models.ErrBadRequest)
	}
	gotHash := hashString(code)
	if subtle.ConstantTimeCompare([]byte(rec.Hash), []byte(gotHash)) != 1 {
		o.recordFailedAttempt(ctx, key, rec)
		return fmt.Errorf("%w: 验证码错误或已过期", models.ErrBadRequest)
	}
	_ = o.cache.Delete(ctx, key)
	return nil
}

func (o *operator) recordFailedAttempt(ctx context.Context, key string, rec storedCode) {
	rec.Attempts++
	if rec.Attempts >= maxVerifyAttempts {
		_ = o.cache.Delete(ctx, key)
		return
	}
	remaining := time.Until(rec.ExpiresAt)
	if remaining <= 0 {
		_ = o.cache.Delete(ctx, key)
		return
	}
	if raw, err := json.Marshal(rec); err == nil {
		_ = o.cache.Set(ctx, key, string(raw), remaining)
	}
}

func (o *operator) ResetPassword(ctx context.Context, in *iamv1.PasswordReset) (*iamv1.PasswordReset, error) {
	if in == nil {
		return nil, fmt.Errorf("%w: request payload is required", models.ErrBadRequest)
	}
	if err := in.Validate(); err != nil {
		return nil, fmt.Errorf("%w: %v", models.ErrBadRequest, err)
	}
	if o.userOp == nil {
		return nil, fmt.Errorf("%w: user store is unavailable", models.ErrBadGateway)
	}
	email := normalizeEmail(in.Email)
	if err := o.VerifyAndConsume(ctx, iamv1.VerificationPurposeResetPassword, email, in.VerificationCode); err != nil {
		return nil, err
	}
	u, err := o.findUserByEmail(ctx, email)
	if err != nil {
		return nil, err
	}
	if u == nil {
		return nil, fmt.Errorf("%w: 验证码错误或已过期", models.ErrBadRequest)
	}
	if err := o.userOp.ResetPassword(ctx, u.Metadata.Name, in.NewPassword); err != nil {
		return nil, err
	}
	return &iamv1.PasswordReset{
		TypeMeta: metav1.TypeMeta{APIVersion: iamv1.GroupVersion, Kind: iamv1.KindPasswordReset},
		Email:    email,
		Reset:    true,
		Message:  "密码已重置，请使用新密码登录",
	}, nil
}

func (o *operator) enforceSendRateLimits(ctx context.Context, purpose, email, clientIP string) error {
	if exists, err := o.cache.Exists(ctx, cooldownCacheKey(purpose, email)); err == nil && exists {
		return fmt.Errorf("%w: 发送过于频繁，请 60 秒后再试", models.ErrTooManyRequests)
	}
	if err := o.incrementWindow(ctx, hourlyEmailKey(purpose, email), maxHourlyPerEmail); err != nil {
		return err
	}
	if ip := strings.TrimSpace(clientIP); ip != "" {
		if err := o.incrementWindow(ctx, hourlyIPKey(ip), maxHourlyPerIP); err != nil {
			return err
		}
	}
	return nil
}

func (o *operator) incrementWindow(ctx context.Context, key string, limit int) error {
	unlock, ok := cache.LockOn(ctx, o.cache, key+":lock", lockTTL, lockWait)
	if !ok {
		return fmt.Errorf("%w: 请求过于频繁，请稍后再试", models.ErrTooManyRequests)
	}
	defer unlock()

	now := time.Now()
	rc := rateCounter{Count: 0, ResetAt: now.Add(hourlyWindow)}
	if raw, err := o.cache.Get(ctx, key); err == nil {
		var existing rateCounter
		if json.Unmarshal([]byte(raw), &existing) == nil && now.Before(existing.ResetAt) {
			rc = existing
		}
	}
	if rc.Count >= limit {
		return fmt.Errorf("%w: 验证码发送次数已达上限，请稍后再试", models.ErrTooManyRequests)
	}
	rc.Count++
	ttl := time.Until(rc.ResetAt)
	if ttl <= 0 {
		ttl = hourlyWindow
	}
	if raw, err := json.Marshal(rc); err == nil {
		_ = o.cache.Set(ctx, key, string(raw), ttl)
	}
	return nil
}

func (o *operator) findUserByEmail(ctx context.Context, email string) (*iamv1.User, error) {
	if o.userDB == nil {
		return nil, nil
	}
	list, err := o.userDB.List(ctx, db.ListOptions{
		FieldSelector: map[string]string{"spec.email": email},
		Limit:         2,
	})
	if err != nil {
		return nil, err
	}
	for _, u := range list.Items {
		if u != nil && strings.EqualFold(strings.TrimSpace(u.Spec.Email), email) {
			return u, nil
		}
	}
	return nil, nil
}

func sentResponse(email, purpose, msg string) *iamv1.VerificationCode {
	return &iamv1.VerificationCode{
		TypeMeta:         metav1.TypeMeta{APIVersion: iamv1.GroupVersion, Kind: iamv1.KindVerificationCode},
		Email:            email,
		Purpose:          purpose,
		Sent:             true,
		ExpiresInSeconds: int(codeTTL / time.Second),
		CooldownSeconds:  int(cooldownTTL / time.Second),
		Message:          msg,
	}
}

func generateSixDigitCode() (string, error) {
	n, err := rand.Int(rand.Reader, big.NewInt(1000000))
	if err != nil {
		return "", errors.New("generate verification code failed")
	}
	return fmt.Sprintf("%06d", n.Int64()), nil
}

func normalizeEmail(email string) string {
	return strings.ToLower(strings.TrimSpace(email))
}

func hashString(s string) string {
	sum := sha256.Sum256([]byte(s))
	return hex.EncodeToString(sum[:])
}

func codeCacheKey(purpose, email string) string {
	return "gp:iam:vc:code:" + purpose + ":" + hashString(email)
}

func cooldownCacheKey(purpose, email string) string {
	return "gp:iam:vc:cd:" + purpose + ":" + hashString(email)
}

func hourlyEmailKey(purpose, email string) string {
	return "gp:iam:vc:hr:" + purpose + ":" + hashString(email)
}

func resolveAuthenticatedUser(ctx context.Context) (string, error) {
	u, ok := iamv1.UserFrom(ctx)
	if !ok || u.IsAnonymous() {
		return "", fmt.Errorf("%w: 请先登录后再进行操作", models.ErrUnauthorized)
	}
	switch u.Kind {
	case iamv1.SubjectKindUser:
		if name := strings.TrimSpace(u.Name); name != "" {
			return name, nil
		}
	case iamv1.SubjectKindEdgeNode:
		if owner := strings.TrimSpace(u.OwnerUser); owner != "" {
			return owner, nil
		}
	}
	return "", fmt.Errorf("%w: 当前身份不支持此操作", models.ErrForbidden)
}

func (o *operator) enforceReauthRateLimits(ctx context.Context, userName, clientIP string) error {
	if err := o.incrementWindow(ctx, reauthUserHourlyKey(userName), maxHourlyPerIP); err != nil {
		return fmt.Errorf("%w: 密码验证尝试过于频繁，请稍后再试", models.ErrTooManyRequests)
	}
	if ip := strings.TrimSpace(clientIP); ip != "" {
		if err := o.incrementWindow(ctx, reauthIPHourlyKey(ip), maxHourlyPerIP); err != nil {
			return fmt.Errorf("%w: 密码验证尝试过于频繁，请稍后再试", models.ErrTooManyRequests)
		}
	}
	return nil
}

func generateRandomToken() (string, error) {
	buf := make([]byte, 24)
	if _, err := rand.Read(buf); err != nil {
		return "", errors.New("generate reauth token failed")
	}
	return hex.EncodeToString(buf), nil
}

func reauthCacheKey(userName, token string) string {
	return "gp:iam:vc:reauth:" + hashString(strings.ToLower(strings.TrimSpace(userName))) + ":" + hashString(token)
}

func reauthUserHourlyKey(userName string) string {
	return "gp:iam:vc:reauth:u:" + hashString(strings.ToLower(strings.TrimSpace(userName)))
}

func reauthIPHourlyKey(ip string) string {
	return "gp:iam:vc:reauth:ip:" + hashString(ip)
}

func hourlyIPKey(ip string) string {
	return "gp:iam:vc:ip:" + hashString(ip)
}
