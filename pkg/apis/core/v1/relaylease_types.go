package v1

import (
	"fmt"
	"strings"
	"time"

	metav1 "github.com/smartcat999/game-panel-cloud/pkg/apis/meta/v1"
)

const (
	KindRelayLease      = "RelayLease"
	KindRelayLeaseList  = "RelayLeaseList"
	ResourceRelayLeases = "relayleases"

	DefaultRelayPortMin = 30000
	DefaultRelayPortMax = 39999

	DefaultRelayFreeMaxLeases    = 1
	DefaultRelayProMaxLeases     = 3
	DefaultRelayFreeBandwidthBps = 512 * 1024             // 512 KiB/s
	DefaultRelayProBandwidthBps  = 2 * 1024 * 1024        // 2 MiB/s
	DefaultRelayFreeMonthlyBytes = 3 * 1024 * 1024 * 1024 // 3 GiB/month
	DefaultRelayProMonthlyBytes  = 30 * 1024 * 1024 * 1024
	DefaultRelayFreeMaxConns     = 16
	DefaultRelayProMaxConns      = 64

	RelayTierFree           = "free"
	RelayTierVIP            = "vip"
	RelayQuotaExhaustedCode = "RelayQuotaExhausted"
)

// TenantRelayQuotaStatus reports a workspace's live monthly public relay traffic quota and rate limits.
type TenantRelayQuotaStatus struct {
	Period          string `json:"period"`
	Tier            string `json:"tier"`
	UsedBytes       int64  `json:"usedBytes"`
	LimitBytes      int64  `json:"limitBytes"`
	MaxBandwidthBps int64  `json:"maxBandwidthBps"`
	MaxLeases       int    `json:"maxLeases"`
	Exhausted       bool   `json:"exhausted"`
}

// RelayLease is a flat tenant-scoped resource representing a public TCP/UDP relay port lease
// terminated by an independent relay-server data plane (strictly outside apiserver and MQ).
type RelayLease struct {
	metav1.TypeMeta `json:",inline"`
	Metadata        metav1.ObjectMeta `json:"metadata"`

	EdgeNodeName    string    `json:"edgeNodeName"`
	EdgeNodeUID     string    `json:"edgeNodeUid,omitempty"`
	InstanceName    string    `json:"instanceName"`
	Protocol        string    `json:"protocol"` // ProtocolTCP | ProtocolUDP
	LocalPort       int       `json:"localPort"`
	GatewayName     string    `json:"gatewayName,omitempty"`
	RelayHost       string    `json:"relayHost,omitempty"`
	RelayEndpoint   string    `json:"relayEndpoint,omitempty"`
	PublicPort      int       `json:"publicPort,omitempty"`
	PublicAddress   string    `json:"publicAddress,omitempty"`
	MaxBandwidthBps int64     `json:"maxBandwidthBps,omitempty"`
	MaxConnections  int       `json:"maxConnections,omitempty"`
	RotatePort      bool      `json:"rotatePort,omitempty"`
	ExpiresAt       time.Time `json:"expiresAt,omitempty"`
	TunnelToken     string    `json:"tunnelToken,omitempty"`
}

func (r *RelayLease) GetTypeMeta() *metav1.TypeMeta     { return &r.TypeMeta }
func (r *RelayLease) GetObjectMeta() *metav1.ObjectMeta { return &r.Metadata }

func (r *RelayLease) DefaultMeta() {
	r.TypeMeta = metav1.TypeMeta{APIVersion: GroupVersion, Kind: KindRelayLease}
	r.Protocol = strings.ToUpper(strings.TrimSpace(r.Protocol))
	if r.Protocol == "" {
		r.Protocol = ProtocolTCP
	}
}

func (r *RelayLease) Validate() error {
	r.DefaultMeta()
	if err := metav1.ValidateSingleSegmentName("relaylease metadata.tenant", r.Metadata.Tenant); err != nil {
		return err
	}
	if err := metav1.ValidateSingleSegmentName("relaylease metadata.name", r.Metadata.Name); err != nil {
		return err
	}
	if strings.TrimSpace(r.EdgeNodeName) == "" {
		return fmt.Errorf("relaylease.edgeNodeName is required")
	}
	if strings.TrimSpace(r.InstanceName) == "" {
		return fmt.Errorf("relaylease.instanceName is required")
	}
	if r.Protocol != ProtocolTCP && r.Protocol != ProtocolUDP {
		return fmt.Errorf("relaylease.protocol must be %q or %q", ProtocolTCP, ProtocolUDP)
	}
	if r.LocalPort < 1 || r.LocalPort > 65535 {
		return fmt.Errorf("relaylease.localPort must be in range 1..65535")
	}
	return nil
}
