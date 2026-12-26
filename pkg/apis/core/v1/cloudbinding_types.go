package v1

import (
	"fmt"
	"net/url"
	"strings"
	"time"

	metav1 "github.com/smartcat999/game-panel-cloud/pkg/apis/meta/v1"
)

type CloudBindingPhase string

const (
	KindCloudBinding        = "CloudBinding"
	KindCloudBindingList    = "CloudBindingList"
	ResourceCloudBindings   = "cloudbindings"
	DefaultCloudBindingName = "default"
	DefaultCloudURL         = "https://cloud.gamepanel.site"

	CloudBindingPhasePending      CloudBindingPhase = "Pending"
	CloudBindingPhaseAuthorizing  CloudBindingPhase = "Authorizing"
	CloudBindingPhaseConnected    CloudBindingPhase = "Connected"
	CloudBindingPhaseDegraded     CloudBindingPhase = "Degraded"
	CloudBindingPhaseDisconnected CloudBindingPhase = "Disconnected"
)

// CloudBinding declares an optional GamePanel Cloud bridge attached to this Lite instance.
// Local Lite authentication and RBAC remain 100% independent (Local-First).
type CloudBinding struct {
	metav1.TypeMeta `json:",inline"`
	Metadata        metav1.ObjectMeta  `json:"metadata"`
	Spec            CloudBindingSpec   `json:"spec"`
	Status          CloudBindingStatus `json:"status,omitempty"`
}

type CloudBindingSpec struct {
	CloudURL           string `json:"cloudUrl"`
	DeviceName         string `json:"deviceName,omitempty"`
	AllowRemoteControl bool   `json:"allowRemoteControl,omitempty"`
	AllowRelay         bool   `json:"allowRelay,omitempty"`
	AllowLobby         bool   `json:"allowLobby,omitempty"`
}

type CloudBindingStatus struct {
	ObservedGeneration      int64              `json:"observedGeneration,omitempty"`
	Phase                   CloudBindingPhase  `json:"phase,omitempty"`
	EdgeNodeUID             string             `json:"edgeNodeUid,omitempty"`
	EdgeNodeName            string             `json:"edgeNodeName,omitempty"`
	Tenant                  string             `json:"tenant,omitempty"`
	Username                string             `json:"username,omitempty"`
	VerificationURI         string             `json:"verificationUri,omitempty"`
	VerificationURIComplete string             `json:"verificationUriComplete,omitempty"`
	UserCode                string             `json:"userCode,omitempty"`
	ExpiresAt               *time.Time         `json:"expiresAt,omitempty"`
	LastHeartbeatAt         *time.Time         `json:"lastHeartbeatAt,omitempty"`
	Message                 string             `json:"message,omitempty"`
	Conditions              []metav1.Condition `json:"conditions,omitempty"`
}

func (b *CloudBinding) GetTypeMeta() *metav1.TypeMeta     { return &b.TypeMeta }
func (b *CloudBinding) GetObjectMeta() *metav1.ObjectMeta { return &b.Metadata }

func (b *CloudBinding) DefaultMeta() {
	b.APIVersion = GroupVersion
	b.Kind = KindCloudBinding
	if strings.TrimSpace(b.Metadata.Name) == "" {
		b.Metadata.Name = DefaultCloudBindingName
	}
	b.Spec.CloudURL = strings.TrimRight(strings.TrimSpace(b.Spec.CloudURL), "/")
	b.Spec.DeviceName = strings.TrimSpace(b.Spec.DeviceName)
	if b.Status.Phase == "" {
		b.Status.Phase = CloudBindingPhasePending
	}
}

func (b *CloudBinding) Validate() error {
	if err := metav1.ValidateSingleSegmentName("cloudbinding metadata.name", b.Metadata.Name); err != nil {
		return err
	}
	raw := strings.TrimSpace(b.Spec.CloudURL)
	if raw == "" {
		return fmt.Errorf("cloudbinding spec.cloudUrl is required")
	}
	u, err := url.Parse(raw)
	if err != nil || (u.Scheme != "http" && u.Scheme != "https") || u.Host == "" {
		return fmt.Errorf("cloudbinding spec.cloudUrl must be a valid http(s) URL")
	}
	return nil
}
