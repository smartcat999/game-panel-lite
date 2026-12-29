package v1

import (
	"errors"
	"fmt"
	"strings"

	metav1 "github.com/smartcat999/game-panel-cloud/pkg/apis/meta/v1"
)

const (
	ResourceVerificationCodes = "verificationcodes"
	ResourcePasswordResets    = "passwordresets"

	KindVerificationCode = "VerificationCode"
	KindPasswordReset    = "PasswordReset"

	VerificationPurposeRegister      = "register"
	VerificationPurposeResetPassword = "reset_password"
	VerificationPurposeReauth        = "reauth"
	VerificationPurposeChangeEmail   = "change_email"

	MinPasswordLength = 8
)

// VerificationCode represents a one-time email verification code issuance or re-authentication request/response.
// Fields are flattened at top level per the API Struct Flattening Rule (non-reconciled resource).
type VerificationCode struct {
	metav1.TypeMeta  `json:",inline"`
	Email            string `json:"email,omitempty"`
	Purpose          string `json:"purpose"`
	CurrentPassword  string `json:"currentPassword,omitempty"`
	ReauthToken      string `json:"reauthToken,omitempty"`
	MailConfigured   bool   `json:"mailConfigured,omitempty"`
	Sent             bool   `json:"sent,omitempty"`
	ExpiresInSeconds int    `json:"expiresInSeconds,omitempty"`
	CooldownSeconds  int    `json:"cooldownSeconds,omitempty"`
	Message          string `json:"message,omitempty"`
}

func (v *VerificationCode) DefaultMeta() {
	if v.APIVersion == "" {
		v.APIVersion = GroupVersion
	}
	if v.Kind == "" {
		v.Kind = KindVerificationCode
	}
}

func (v *VerificationCode) Validate() error {
	purpose := strings.ToLower(strings.TrimSpace(v.Purpose))
	switch purpose {
	case VerificationPurposeReauth:
		if strings.TrimSpace(v.CurrentPassword) == "" {
			return errors.New("currentPassword is required")
		}
		return nil
	case VerificationPurposeRegister, VerificationPurposeResetPassword:
		return validateEmailFormat(v.Email)
	case VerificationPurposeChangeEmail:
		if err := validateEmailFormat(v.Email); err != nil {
			return err
		}
		if strings.TrimSpace(v.ReauthToken) == "" {
			return errors.New("reauthToken is required")
		}
		return nil
	default:
		return fmt.Errorf("purpose must be one of %q, %q, %q, %q; got %q",
			VerificationPurposeRegister, VerificationPurposeResetPassword,
			VerificationPurposeReauth, VerificationPurposeChangeEmail, v.Purpose)
	}
}

func validateEmailFormat(raw string) error {
	email := strings.TrimSpace(raw)
	if email == "" || !strings.Contains(email, "@") {
		return errors.New("email must be a valid email address")
	}
	return nil
}

// PasswordReset represents an email-verified password reset request and response.
// Fields are flattened at top level per the API Struct Flattening Rule (non-reconciled resource).
type PasswordReset struct {
	metav1.TypeMeta  `json:",inline"`
	Email            string `json:"email"`
	VerificationCode string `json:"verificationCode,omitempty"`
	NewPassword      string `json:"newPassword,omitempty"`
	Reset            bool   `json:"reset,omitempty"`
	Message          string `json:"message,omitempty"`
}

func (p *PasswordReset) DefaultMeta() {
	if p.APIVersion == "" {
		p.APIVersion = GroupVersion
	}
	if p.Kind == "" {
		p.Kind = KindPasswordReset
	}
}

func (p *PasswordReset) Validate() error {
	email := strings.TrimSpace(p.Email)
	if email == "" || !strings.Contains(email, "@") {
		return errors.New("email must be a valid email address")
	}
	if strings.TrimSpace(p.VerificationCode) == "" {
		return errors.New("verificationCode is required")
	}
	if len(p.NewPassword) < MinPasswordLength {
		return fmt.Errorf("newPassword must be at least %d characters", MinPasswordLength)
	}
	return nil
}
