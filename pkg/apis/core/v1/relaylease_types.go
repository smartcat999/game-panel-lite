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

// RelayQuotaResources holds finite relay & P2P entitlement quantities folded across plans and addons.
type RelayQuotaResources struct {
	TrafficBytes int64
	BandwidthBps int64
	MaxRooms     int64
	MaxP2PRooms  int64
}

// IsZero reports whether no relay or P2P quota dimension is populated.
func (r RelayQuotaResources) IsZero() bool {
	return r.TrafficBytes == 0 && r.BandwidthBps == 0 && r.MaxRooms == 0 && r.MaxP2PRooms == 0
}

// Add folds an addon pack's relay entitlements onto base resources (traffic/rooms/p2p sum; bandwidth takes max).
func (r RelayQuotaResources) Add(o RelayQuotaResources) RelayQuotaResources {
	bw := r.BandwidthBps
	if o.BandwidthBps > bw {
		bw = o.BandwidthBps
	}
	return RelayQuotaResources{
		TrafficBytes: r.TrafficBytes + o.TrafficBytes,
		BandwidthBps: bw,
		MaxRooms:     r.MaxRooms + o.MaxRooms,
		MaxP2PRooms:  r.MaxP2PRooms + o.MaxP2PRooms,
	}
}

// Covers reports whether r is greater than or equal to prev on every relay/P2P dimension.
func (r RelayQuotaResources) Covers(prev RelayQuotaResources) bool {
	return r.TrafficBytes >= prev.TrafficBytes &&
		r.BandwidthBps >= prev.BandwidthBps &&
		r.MaxRooms >= prev.MaxRooms &&
		r.MaxP2PRooms >= prev.MaxP2PRooms
}

// ParseRelayQuotaResources extracts the 4 relay/P2P dimensions from a ResourceList.
func ParseRelayQuotaResources(rl ResourceList) (RelayQuotaResources, error) {
	if len(rl) == 0 {
		return RelayQuotaResources{}, nil
	}
	var out RelayQuotaResources
	var err error
	if q, ok := rl[ResourceRelayTraffic]; ok && strings.TrimSpace(string(q)) != "" {
		if out.TrafficBytes, err = ParseBytes(q); err != nil {
			return RelayQuotaResources{}, err
		}
	}
	if q, ok := rl[ResourceRelayBandwidth]; ok && strings.TrimSpace(string(q)) != "" {
		if out.BandwidthBps, err = ParseBytes(q); err != nil {
			return RelayQuotaResources{}, err
		}
	}
	if q, ok := rl[ResourceRelayRooms]; ok && strings.TrimSpace(string(q)) != "" {
		if out.MaxRooms, err = ParseCount(q); err != nil {
			return RelayQuotaResources{}, err
		}
	}
	if q, ok := rl[ResourceP2PRooms]; ok && strings.TrimSpace(string(q)) != "" {
		if out.MaxP2PRooms, err = ParseCount(q); err != nil {
			return RelayQuotaResources{}, err
		}
	}
	return out, nil
}

// MergeRelayQuota writes non-zero relay/P2P dimensions back into dst ResourceList.
func MergeRelayQuota(dst ResourceList, r RelayQuotaResources) {
	if dst == nil {
		return
	}
	if r.TrafficBytes > 0 {
		dst[ResourceRelayTraffic] = FormatBytes(r.TrafficBytes)
	}
	if r.BandwidthBps > 0 {
		dst[ResourceRelayBandwidth] = FormatBytes(r.BandwidthBps)
	}
	if r.MaxRooms > 0 {
		dst[ResourceRelayRooms] = Quantity(fmt.Sprintf("%d", r.MaxRooms))
	}
	if r.MaxP2PRooms > 0 {
		dst[ResourceP2PRooms] = Quantity(fmt.Sprintf("%d", r.MaxP2PRooms))
	}
}

// RelayQuotaLimits is the resolved effective relay & P2P entitlement policy for a Tenant.
type RelayQuotaLimits struct {
	TrafficBytes       int64
	TrafficUnlimited   bool
	BandwidthBps       int64
	BandwidthUnlimited bool
	MaxRooms           int
	RoomsUnlimited     bool
	MaxP2PRooms        int
	P2PUnlimited       bool
}

// P2PAllowed reports whether the tenant is entitled to enable host-side smart P2P connect.
func (l RelayQuotaLimits) P2PAllowed() bool {
	return l.P2PUnlimited || l.MaxP2PRooms > 0
}

// ResolveTenantRelayQuota resolves a Tenant's effective relay & P2P policy strictly from its declarative
// Spec.Quota and Spec.UnlimitedQuota, falling back to free base defaults only for unset dimensions.
func ResolveTenantRelayQuota(tenant *Tenant) RelayQuotaLimits {
	out := RelayQuotaLimits{
		TrafficBytes: DefaultRelayFreeMonthlyBytes,
		BandwidthBps: DefaultRelayFreeBandwidthBps,
		MaxRooms:     DefaultRelayFreeMaxLeases,
		MaxP2PRooms:  0,
	}
	if tenant == nil {
		return out
	}
	spec := tenant.Spec
	if spec.IsQuotaUnlimited(ResourceRelayTraffic) {
		out.TrafficUnlimited, out.TrafficBytes = true, 0
	} else if q, ok := spec.Quota[ResourceRelayTraffic]; ok && strings.TrimSpace(string(q)) != "" {
		if v, err := ParseBytes(q); err == nil && v > 0 {
			out.TrafficBytes = v
		}
	}
	if spec.IsQuotaUnlimited(ResourceRelayBandwidth) {
		out.BandwidthUnlimited, out.BandwidthBps = true, 0
	} else if q, ok := spec.Quota[ResourceRelayBandwidth]; ok && strings.TrimSpace(string(q)) != "" {
		if v, err := ParseBytes(q); err == nil && v > 0 {
			out.BandwidthBps = v
		}
	}
	if spec.IsQuotaUnlimited(ResourceRelayRooms) {
		out.RoomsUnlimited, out.MaxRooms = true, 0
	} else if q, ok := spec.Quota[ResourceRelayRooms]; ok && strings.TrimSpace(string(q)) != "" {
		if v, err := ParseCount(q); err == nil && v > 0 {
			out.MaxRooms = int(v)
		}
	}
	if spec.IsQuotaUnlimited(ResourceP2PRooms) {
		out.P2PUnlimited, out.MaxP2PRooms = true, 0
	} else if q, ok := spec.Quota[ResourceP2PRooms]; ok && strings.TrimSpace(string(q)) != "" {
		if v, err := ParseCount(q); err == nil && v >= 0 {
			out.MaxP2PRooms = int(v)
		}
	}
	return out
}

// TenantRelayQuotaStatus reports a workspace's live monthly public relay traffic quota and rate limits.
type TenantRelayQuotaStatus struct {
	Period             string `json:"period"`
	Tier               string `json:"tier"`
	UsedBytes          int64  `json:"usedBytes"`
	LimitBytes         int64  `json:"limitBytes"`
	TrafficUnlimited   bool   `json:"trafficUnlimited,omitempty"`
	MaxBandwidthBps    int64  `json:"maxBandwidthBps"`
	BandwidthUnlimited bool   `json:"bandwidthUnlimited,omitempty"`
	MaxLeases          int    `json:"maxLeases"`
	RoomsUnlimited     bool   `json:"roomsUnlimited,omitempty"`
	P2PEnabled         bool   `json:"p2pEnabled,omitempty"`
	MaxP2PRooms        int    `json:"maxP2PRooms,omitempty"`
	P2PUnlimited       bool   `json:"p2pUnlimited,omitempty"`
	Exhausted          bool   `json:"exhausted"`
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
	Renew           bool      `json:"renew,omitempty"`
	RotatePort      bool      `json:"rotatePort,omitempty"`
	Failover        bool      `json:"failover,omitempty"`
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
