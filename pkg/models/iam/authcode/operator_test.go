package authcode

import (
	"context"
	"errors"
	"regexp"
	"sync"
	"sync/atomic"
	"testing"

	corev1 "github.com/smartcat999/game-panel-cloud/pkg/apis/core/v1"
	iamv1 "github.com/smartcat999/game-panel-cloud/pkg/apis/iam/v1"
	"github.com/smartcat999/game-panel-cloud/pkg/config"
	"github.com/smartcat999/game-panel-cloud/pkg/infra/cache"
	"github.com/smartcat999/game-panel-cloud/pkg/infra/mail"
	"github.com/smartcat999/game-panel-cloud/pkg/models"
)

type fakeSender struct {
	sent []mail.Message
}

func (f *fakeSender) Send(_ context.Context, msg mail.Message) error {
	f.sent = append(f.sent, msg)
	return nil
}

var sixDigitRe = regexp.MustCompile(`\b(\d{6})\b`)

func setupTestAuthCode(t *testing.T) (Operator, *fakeSender) {
	t.Helper()
	prev := config.Get()
	t.Cleanup(func() { config.Set(prev) })
	cfg := config.New()
	cfg.Edition = config.EditionCloud
	cfg.Mail = config.MailConfig{
		Provider:          corev1.MailProviderResend,
		FromEmail:         "noreply@smartcat.site",
		FromName:          "GamePanel",
		ResendAPIKey:      "re_unit_test",
		AllowSelfRegister: true,
	}
	cfg.Mail.Default()
	config.Set(cfg)

	mem, err := cache.Open(context.Background(), &config.CacheConfig{Driver: config.CacheDriverMemory})
	if err != nil {
		t.Fatalf("open memory cache: %v", err)
	}
	t.Cleanup(func() { _ = mem.Close() })
	sender := &fakeSender{}
	op := NewOperatorWithSender(nil, mem, nil, nil, func(*config.MailConfig) (mail.Sender, error) {
		return sender, nil
	})
	return op, sender
}

func TestSendVerifyAndSingleUse(t *testing.T) {
	op, sender := setupTestAuthCode(t)
	ctx := context.Background()
	resp, err := op.SendCode(ctx, &iamv1.VerificationCode{
		Email:   "Player@Example.com",
		Purpose: iamv1.VerificationPurposeRegister,
	}, "127.0.0.1")
	if err != nil || !resp.Sent {
		t.Fatalf("SendCode failed: resp=%+v err=%v", resp, err)
	}
	if len(sender.sent) != 1 {
		t.Fatalf("expected 1 sent email, got %d", len(sender.sent))
	}
	match := sixDigitRe.FindStringSubmatch(sender.sent[0].Text)
	if len(match) != 2 {
		t.Fatalf("could not extract 6-digit code from %q", sender.sent[0].Text)
	}
	code := match[1]

	// Immediate resend must trigger 60s cooldown (429).
	if _, err := op.SendCode(ctx, &iamv1.VerificationCode{
		Email:   "player@example.com",
		Purpose: iamv1.VerificationPurposeRegister,
	}, "127.0.0.1"); !errors.Is(err, models.ErrTooManyRequests) {
		t.Fatalf("expected ErrTooManyRequests on cooldown, got %v", err)
	}

	// Wrong code fails, correct code succeeds once, then replay fails.
	if err := op.VerifyAndConsume(ctx, iamv1.VerificationPurposeRegister, "player@example.com", "000000"); err == nil {
		t.Fatalf("expected wrong code error")
	}
	if err := op.VerifyAndConsume(ctx, iamv1.VerificationPurposeRegister, "player@example.com", code); err != nil {
		t.Fatalf("VerifyAndConsume failed: %v", err)
	}
	if err := op.VerifyAndConsume(ctx, iamv1.VerificationPurposeRegister, "player@example.com", code); err == nil {
		t.Fatalf("expected replay of consumed code to fail")
	}
}

func TestTooManyWrongAttemptsInvalidatesCode(t *testing.T) {
	op, sender := setupTestAuthCode(t)
	ctx := context.Background()
	if _, err := op.SendCode(ctx, &iamv1.VerificationCode{
		Email:   "retry@example.com",
		Purpose: iamv1.VerificationPurposeRegister,
	}, "127.0.0.2"); err != nil {
		t.Fatalf("SendCode failed: %v", err)
	}
	code := sixDigitRe.FindStringSubmatch(sender.sent[0].Text)[1]
	wrong := "999999"
	if code == wrong {
		wrong = "111111"
	}
	for i := 0; i < maxVerifyAttempts; i++ {
		_ = op.VerifyAndConsume(ctx, iamv1.VerificationPurposeRegister, "retry@example.com", wrong)
	}
	if err := op.VerifyAndConsume(ctx, iamv1.VerificationPurposeRegister, "retry@example.com", code); err == nil {
		t.Fatalf("expected code to be invalidated after %d wrong attempts", maxVerifyAttempts)
	}
}

func TestConcurrentVerifyConsumesCodeOnce(t *testing.T) {
	op, sender := setupTestAuthCode(t)
	ctx := context.Background()
	if _, err := op.SendCode(ctx, &iamv1.VerificationCode{
		Email:   "race@example.com",
		Purpose: iamv1.VerificationPurposeRegister,
	}, "127.0.0.3"); err != nil {
		t.Fatalf("SendCode failed: %v", err)
	}
	code := sixDigitRe.FindStringSubmatch(sender.sent[0].Text)[1]

	var successes atomic.Int32
	var wg sync.WaitGroup
	for range 12 {
		wg.Add(1)
		go func() {
			defer wg.Done()
			if err := op.VerifyAndConsume(ctx, iamv1.VerificationPurposeRegister, "race@example.com", code); err == nil {
				successes.Add(1)
			}
		}()
	}
	wg.Wait()
	if got := successes.Load(); got != 1 {
		t.Fatalf("expected exactly 1 concurrent VerifyAndConsume success, got %d", got)
	}
}

func TestResetPasswordRateLimitAndNilStoreSafety(t *testing.T) {
	op, _ := setupTestAuthCode(t)
	ctx := context.Background()
	resp, err := op.SendCode(ctx, &iamv1.VerificationCode{
		Email:   "unknown@example.com",
		Purpose: iamv1.VerificationPurposeResetPassword,
	}, "127.0.0.4")
	if err != nil || !resp.Sent || resp.Message != resetSentMessage {
		t.Fatalf("unexpected anti-enumeration reset response: resp=%+v err=%v", resp, err)
	}
	if _, err := op.SendCode(ctx, &iamv1.VerificationCode{
		Email:   "unknown@example.com",
		Purpose: iamv1.VerificationPurposeResetPassword,
	}, "127.0.0.4"); !errors.Is(err, models.ErrTooManyRequests) {
		t.Fatalf("expected cooldown rate limit even for non-existent email, got %v", err)
	}
	if _, err := op.ResetPassword(ctx, &iamv1.PasswordReset{
		Email:            "unknown@example.com",
		VerificationCode: "123456",
		NewPassword:      "NewPass1234",
	}); !errors.Is(err, models.ErrBadGateway) {
		t.Fatalf("expected ErrBadGateway when user store is nil, got %v", err)
	}
}
