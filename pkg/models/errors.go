package models

import (
	"errors"
	"fmt"

	"github.com/smartcat999/game-panel-cloud/pkg/infra/db"
)

var (
	ErrNotFound        = db.ErrNotFound
	ErrAlreadyExists   = db.ErrAlreadyExists
	ErrConflict        = db.ErrConflict
	ErrUnauthorized    = errors.New("invalid credentials")
	ErrForbidden       = errors.New("forbidden")
	ErrBadRequest      = errors.New("bad request")
	ErrBadGateway      = errors.New("bad gateway")
	ErrTooManyRequests = errors.New("too many requests")
)

// Canonical machine-readable API error reason codes emitted in Status.reason.
// Clients map these stable codes directly to localized UI copy instead of matching raw error strings.
const (
	ReasonMailNotConfigured        = "MailNotConfigured"
	ReasonSelfRegistrationDisabled = "SelfRegistrationDisabled"
	ReasonInvalidVerificationCode  = "InvalidVerificationCode"
	ReasonVerificationCodeFormat   = "VerificationCodeFormat"
	ReasonVerificationSendLimit    = "VerificationSendLimit"
	ReasonVerificationAttemptLimit = "VerificationAttemptLimit"
	ReasonReauthRateLimited        = "ReauthRateLimited"
	ReasonCooldownActive           = "CooldownActive"
	ReasonRateLimited              = "RateLimited"
	ReasonEmailAlreadyUsed         = "EmailAlreadyUsed"
	ReasonEmailAlreadyRegistered   = "EmailAlreadyRegistered"
	ReasonEmailUnchanged           = "EmailUnchanged"
	ReasonReauthRequired           = "ReauthRequired"
	ReasonReauthExpired            = "ReauthExpired"
	ReasonCurrentPasswordIncorrect = "CurrentPasswordIncorrect"
	ReasonCurrentPasswordRequired  = "CurrentPasswordRequired"
	ReasonPasswordTooShort         = "PasswordTooShort"
	ReasonInvalidEmail             = "InvalidEmail"
	ReasonAuthRequired             = "AuthRequired"
	ReasonUnsupportedIdentity      = "UnsupportedIdentity"
	ReasonVerificationUnavailable  = "VerificationUnavailable"
	ReasonAccountNotFound          = "AccountNotFound"
	ReasonUsernameTaken            = "UsernameTaken"
	ReasonInvalidCredentials       = "InvalidCredentials"
	ReasonQuotaExceeded            = "QuotaExceeded"
	ReasonForbidden                = "Forbidden"
	ReasonResourceVersionConflict  = "ResourceVersionConflict"
)

// CodedError attaches a stable machine-readable Reason (and optional structured Details)
// to a domain sentinel error while preserving errors.Is matching and canonical English text.
type CodedError struct {
	Sentinel error
	Reason   string
	Message  string
	Details  map[string]string
}

func (e *CodedError) Error() string {
	if e == nil {
		return ""
	}
	if e.Sentinel != nil && e.Message != "" {
		return fmt.Sprintf("%s: %s", e.Sentinel.Error(), e.Message)
	}
	if e.Message != "" {
		return e.Message
	}
	if e.Sentinel != nil {
		return e.Sentinel.Error()
	}
	return e.Reason
}

func (e *CodedError) Unwrap() error {
	if e == nil {
		return nil
	}
	return e.Sentinel
}

// NewCodedError builds a CodedError wrapping sentinel with a canonical reason code and English message.
func NewCodedError(sentinel error, reason, message string) *CodedError {
	return &CodedError{Sentinel: sentinel, Reason: reason, Message: message}
}

// WithDetails attaches structured interpolation parameters (e.g. {"name": "alice"}) to e.
func (e *CodedError) WithDetails(details map[string]string) *CodedError {
	e.Details = details
	return e
}
