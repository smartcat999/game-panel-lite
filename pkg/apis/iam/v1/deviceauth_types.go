package v1

import (
	"fmt"
	"strings"
	"time"

	metav1 "github.com/smartcat999/game-panel-cloud/pkg/apis/meta/v1"
)

const (
	KindDeviceAuthorization = "DeviceAuthorization"

	DeviceAuthScopeUser     = "user"
	DeviceAuthScopeEdgeNode = "edgenode"

	DeviceAuthStatusPending  = "Pending"
	DeviceAuthStatusApproved = "Approved"
	DeviceAuthStatusDenied   = "Denied"
	DeviceAuthStatusConsumed = "Consumed"
	DeviceAuthStatusExpired  = "Expired"
)

// DeviceAuthorization is a flat non-reconciled IAM resource implementing RFC 8628 device authorization.
// Metadata.Name is the high-entropy unguessable deviceCode; UserCode is the short display confirmation code.
type DeviceAuthorization struct {
	metav1.TypeMeta `json:",inline"`
	Metadata        metav1.ObjectMeta `json:"metadata"`

	Scope           string    `json:"scope,omitempty"`
	DeviceName      string    `json:"deviceName,omitempty"`
	Platform        string    `json:"platform,omitempty"`
	UserCode        string    `json:"userCode,omitempty"`
	VerificationURI string    `json:"verificationUri,omitempty"`
	IntervalSeconds int       `json:"intervalSeconds,omitempty"`
	ExpiresAt       time.Time `json:"expiresAt,omitempty"`
	Status          string    `json:"status,omitempty"`
	ApprovedBy      string    `json:"approvedBy,omitempty"`
	Tenant          string    `json:"tenant,omitempty"`
	EdgeNodeName    string    `json:"edgeNodeName,omitempty"`
	EdgeNodeUID     string    `json:"edgeNodeUid,omitempty"`
	Session         *Session  `json:"session,omitempty"`
}

func (d *DeviceAuthorization) GetTypeMeta() *metav1.TypeMeta     { return &d.TypeMeta }
func (d *DeviceAuthorization) GetObjectMeta() *metav1.ObjectMeta { return &d.Metadata }

func (d *DeviceAuthorization) DefaultMeta() {
	d.TypeMeta = metav1.TypeMeta{APIVersion: GroupVersion, Kind: KindDeviceAuthorization}
	if strings.TrimSpace(d.Scope) == "" {
		d.Scope = DeviceAuthScopeUser
	}
	if strings.TrimSpace(d.Status) == "" {
		d.Status = DeviceAuthStatusPending
	}
	if d.IntervalSeconds <= 0 {
		d.IntervalSeconds = 5
	}
}

func (d *DeviceAuthorization) ValidateCreate() error {
	d.DefaultMeta()
	if d.Scope != DeviceAuthScopeUser && d.Scope != DeviceAuthScopeEdgeNode {
		return fmt.Errorf("deviceAuthorization.scope must be %q or %q", DeviceAuthScopeUser, DeviceAuthScopeEdgeNode)
	}
	if len(d.DeviceName) > 64 {
		return fmt.Errorf("deviceAuthorization.deviceName must not exceed 64 characters")
	}
	return nil
}
