package v1

import (
	"errors"
	"fmt"
	"net"
	"strings"
	"time"

	metav1 "github.com/smartcat999/game-panel-cloud/pkg/apis/meta/v1"
)

// GatewayProvider names the forwarding data-plane implementation behind a Gateway.
type GatewayProvider string

const (
	// GatewayProviderDirect performs no forwarding: publishedPort equals the node port and
	// Gateway.Address points at the node or its upstream DNAT.
	GatewayProviderDirect GatewayProvider = "direct"
	// GatewayProviderEnvoy programs a self-hosted Envoy ingress pool through xDS.
	GatewayProviderEnvoy GatewayProvider = "envoy"
	// GatewayProviderTencentCLB programs Tencent Cloud CLB layer-4 listeners.
	GatewayProviderTencentCLB GatewayProvider = "tencent-clb"
	// GatewayProviderAliyunNLB programs Alibaba Cloud NLB layer-4 listeners.
	GatewayProviderAliyunNLB GatewayProvider = "aliyun-nlb"
)

// ExposurePhase describes the lifecycle phase of an Exposure.
type ExposurePhase string

const (
	// ExposurePhasePending means intent and public ports are persisted but not yet programmed.
	ExposurePhasePending ExposurePhase = "Pending"
	// ExposurePhaseProgrammed means the provider confirmed the exposure is live.
	ExposurePhaseProgrammed ExposurePhase = "Programmed"
	// ExposurePhaseReleasing means the provider is revoking the exposure.
	ExposurePhaseReleasing ExposurePhase = "Releasing"
	// ExposurePhaseFailed means the latest programming attempt failed and is awaiting retry.
	ExposurePhaseFailed ExposurePhase = "Failed"
)

const (
	KindGateway        = "Gateway"
	KindGatewayList    = "GatewayList"
	KindGatewayMetrics = "GatewayMetrics"
	KindExposure       = "Exposure"
	KindExposureList   = "ExposureList"

	ResourceGateways        = "gateways"
	ResourceExposures       = "exposures"
	SubresourceRelayVerify  = "relay-verify"
	SubresourceRelayMetrics = "relay-metrics"
	SubresourceP2PProbe     = "p2p-probe"
	SubresourceP2PRooms     = "p2p-rooms"

	LogServiceGatewayEnvoy = "gateway-envoy"
	LogServiceGatewayRelay = "gateway-relay"
	LogServiceGatewayP2P   = "gateway-p2p"

	DefaultGatewayRelayPort    = "18443"
	DefaultGatewayRelayPath    = "/relay/v1/connect"
	DefaultGatewayP2PPort      = int32(11010)
	P2PRelayModeAuto           = "auto"
	P2PRelayModeCoordinateOnly = "coordinate-only"

	ReasonExposurePending    = "ExposurePending"
	ReasonExposureProgrammed = "ExposureProgrammed"
	ReasonExposureFailed     = "ExposureProgramFailed"
	ReasonExposureDNSFailed  = "ExposureDNSFailed"
	ReasonExposureReleasing  = "ExposureReleasing"
	ReasonGatewayChanged     = "GatewayChanged"

	GatewayStateConnected    = "Connected"
	GatewayStateDisconnected = "Disconnected"
	GatewayStateDegraded     = "Degraded"
	GatewayStateReady        = "Ready"
	GatewayStateDisabled     = "Disabled"

	GatewayParamConnectTimeout = "connectTimeout"
	GatewayParamUDPIdleTimeout = "udpIdleTimeout"

	// GatewayPortMin and GatewayPortMax bound non-direct public port pools.
	GatewayPortMin int32 = 1024
	GatewayPortMax int32 = 65535
)

// DNSProvider names a pluggable per-instance hostname DNS automation provider.
type DNSProvider string

const (
	DNSProviderDNSPod     DNSProvider = "dnspod"
	DNSProviderAliDNS     DNSProvider = "alidns"
	DNSProviderCloudflare DNSProvider = "cloudflare"
)

// GatewayPortRange is the inclusive public port pool allocated by forwarding providers.
type GatewayPortRange struct {
	Min int32 `json:"min"`
	Max int32 `json:"max"`
}

// GatewayRelayConfig configures optional Desktop reverse-tunnel public relay capabilities
// hosted alongside this Gateway so one regional edge node serves both Cloud nodes and Desktop rooms.
type GatewayRelayConfig struct {
	Enabled   bool              `json:"enabled"`
	Draining  bool              `json:"draining,omitempty"`  // when true, new leases and failovers skip this gateway while existing leases keep renewing
	Endpoint  string            `json:"endpoint,omitempty"`  // ws:// or wss:// relay-server tunnel URL
	PortRange *GatewayPortRange `json:"portRange,omitempty"` // non-overlapping public port pool
}

// GatewayP2PConfig configures the co-hosted Smart P2P engine (e.g., EasyTier) on a Gateway.
type GatewayP2PConfig struct {
	Enabled          bool   `json:"enabled"`
	Port             int32  `json:"port,omitempty"`             // TCP & UDP listen port (default 11010)
	Draining         bool   `json:"draining,omitempty"`         // when true, new rooms are not scheduled to this node
	RelayMode        string `json:"relayMode,omitempty"`        // P2PRelayModeAuto | P2PRelayModeCoordinateOnly
	BandwidthLimitMB int64  `json:"bandwidthLimitMB,omitempty"` // reference capacity in MB/s for 80% warning line
}

// GatewayRelayVerifyRequest is posted by a Gateway's co-hosted relay-server using its per-gateway JWT
// to verify an incoming Desktop tunnel ticket without distributing apiserver signing secrets to edge hosts.
type GatewayRelayVerifyRequest struct {
	Token string `json:"token"`
}

// GatewayRelayVerifyResponse returns the verified tunnel lease parameters for relay-server.
type GatewayRelayVerifyResponse struct {
	LeaseUID        string `json:"leaseUID"`
	Tenant          string `json:"tenant"`
	GatewayName     string `json:"gatewayName,omitempty"`
	EdgeNodeUID     string `json:"edgeNodeUID,omitempty"`
	Protocol        string `json:"protocol"`
	PublicPort      int    `json:"publicPort"`
	MaxBandwidthBps int64  `json:"maxBandwidthBps,omitempty"`
	MaxConnections  int    `json:"maxConnections,omitempty"`
	ExpiresAtUnix   int64  `json:"expiresAtUnix"`
}

// GatewayRelayMetricsReport is pushed periodically by a Gateway's co-hosted relay-server
// using its per-gateway JWT so Cloud can observe live Desktop relay health, tunnels, and traffic.
type GatewayRelayMetricsReport struct {
	Peer                 string           `json:"peer,omitempty"`
	ActiveLeases         int64            `json:"activeLeases"`
	ActiveTCPConnections int64            `json:"activeTcpConnections"`
	ActiveUDPSessions    int64            `json:"activeUdpSessions"`
	NetworkRxBytesPerSec int64            `json:"networkRxBytesPerSec"`
	NetworkTxBytesPerSec int64            `json:"networkTxBytesPerSec"`
	ActivePorts          []int            `json:"activePorts,omitempty"`
	TenantBytes          map[string]int64 `json:"tenantBytes,omitempty"`
	RecentLogs           []LogEntry       `json:"recentLogs,omitempty"`
}

// GatewayRelayRuntimeSummary reports live telemetry observed from a Gateway's co-hosted relay-server.
type GatewayRelayRuntimeSummary struct {
	State                 string     `json:"state,omitempty"`
	Peer                  string     `json:"peer,omitempty"`
	ActiveLeases          int64      `json:"activeLeases,omitempty"`
	ActiveTCPConnections  int64      `json:"activeTcpConnections,omitempty"`
	ActiveUDPSessions     int64      `json:"activeUdpSessions,omitempty"`
	NetworkRxBytesPerSec  int64      `json:"networkRxBytesPerSec,omitempty"`
	NetworkTxBytesPerSec  int64      `json:"networkTxBytesPerSec,omitempty"`
	QuotaExhaustedTenants []string   `json:"quotaExhaustedTenants,omitempty"`
	LastSeenTime          *time.Time `json:"lastSeenTime,omitempty"`
}

// GatewayRuntimeSummary reports ephemeral data-plane connectivity, sync state, and live traffic
// hydrated from controller telemetry / Redis cache without mutating persistent Gateway specs.
type GatewayRuntimeSummary struct {
	State                   string                      `json:"state,omitempty"`
	ConnectedReplicas       int32                       `json:"connectedReplicas,omitempty"`
	ConnectedPeers          []string                    `json:"connectedPeers,omitempty"`
	SnapshotVersion         string                      `json:"snapshotVersion,omitempty"`
	AckedVersion            string                      `json:"ackedVersion,omitempty"`
	LastSyncError           string                      `json:"lastSyncError,omitempty"`
	LastSeenTime            *time.Time                  `json:"lastSeenTime,omitempty"`
	NetworkRxBytesPerSec    int64                       `json:"networkRxBytesPerSec,omitempty"`
	NetworkTxBytesPerSec    int64                       `json:"networkTxBytesPerSec,omitempty"`
	ActiveTCPConnections    int64                       `json:"activeTcpConnections,omitempty"`
	ActiveUDPSessions       int64                       `json:"activeUdpSessions,omitempty"`
	UDPDroppedDatagrams     int64                       `json:"udpDroppedDatagrams,omitempty"`
	UpstreamConnectFailures int64                       `json:"upstreamConnectFailures,omitempty"`
	Relay                   *GatewayRelayRuntimeSummary `json:"relay,omitempty"`
}

// GatewayMetricSample holds one point in a Gateway's time-series forwarding metrics.
type GatewayMetricSample struct {
	Timestamp               time.Time `json:"timestamp"`
	NetworkRxBytesPerSec    int64     `json:"networkRxBytesPerSec"`
	NetworkTxBytesPerSec    int64     `json:"networkTxBytesPerSec"`
	ActiveTCPConnections    int64     `json:"activeTcpConnections"`
	ActiveUDPSessions       int64     `json:"activeUdpSessions"`
	UDPDroppedDatagrams     int64     `json:"udpDroppedDatagrams"`
	UpstreamConnectFailures int64     `json:"upstreamConnectFailures"`
}

// GatewayMetrics represents the /gateways/{name}/metrics subresource.
type GatewayMetrics struct {
	metav1.TypeMeta `json:",inline"`
	Metadata        metav1.ObjectMeta      `json:"metadata"`
	Runtime         *GatewayRuntimeSummary `json:"runtime,omitempty"`
	Samples         []GatewayMetricSample  `json:"samples"`
}

func (m *GatewayMetrics) GetTypeMeta() *metav1.TypeMeta     { return &m.TypeMeta }
func (m *GatewayMetrics) GetObjectMeta() *metav1.ObjectMeta { return &m.Metadata }

// Gateway is a cluster-scoped ingress entry point (flat, non-reconciled; peer of RuntimeClass).
type Gateway struct {
	metav1.TypeMeta `json:",inline"`
	Metadata        metav1.ObjectMeta      `json:"metadata"`
	Provider        GatewayProvider        `json:"provider"`
	Address         string                 `json:"address"` // public hostname or IP players connect to
	Region          string                 `json:"region,omitempty"`
	PortRange       *GatewayPortRange      `json:"portRange,omitempty"` // required for non-direct providers
	MaxPorts        *int32                 `json:"maxPorts,omitempty"`  // nil = unlimited; 0 is finite
	Parameters      map[string]string      `json:"parameters,omitempty"`
	Relay           *GatewayRelayConfig    `json:"relay,omitempty"`
	P2P             *GatewayP2PConfig      `json:"p2p,omitempty"`
	Disabled        bool                   `json:"disabled,omitempty"`
	Runtime         *GatewayRuntimeSummary `json:"runtime,omitempty"`
}

func (g *Gateway) GetTypeMeta() *metav1.TypeMeta     { return &g.TypeMeta }
func (g *Gateway) GetObjectMeta() *metav1.ObjectMeta { return &g.Metadata }

func (g *Gateway) DefaultMeta() {
	g.TypeMeta = metav1.TypeMeta{APIVersion: GroupVersion, Kind: KindGateway}
	g.Provider = GatewayProvider(strings.TrimSpace(string(g.Provider)))
	g.Address = strings.TrimSpace(g.Address)
	g.Region = strings.TrimSpace(g.Region)
	if g.Relay != nil {
		g.Relay.Endpoint = strings.TrimSpace(g.Relay.Endpoint)
		if g.Relay.Enabled {
			if g.Relay.Endpoint == "" && g.Address != "" {
				g.Relay.Endpoint = "ws://" + net.JoinHostPort(g.Address, DefaultGatewayRelayPort) + DefaultGatewayRelayPath
			}
			if g.Relay.PortRange == nil {
				minPort := int32(DefaultRelayPortMin)
				if g.PortRange != nil && g.PortRange.Max >= minPort && g.PortRange.Max < int32(DefaultRelayPortMax) {
					minPort = g.PortRange.Max + 1
				}
				g.Relay.PortRange = &GatewayPortRange{Min: minPort, Max: int32(DefaultRelayPortMax)}
			}
		}
	}
	if g.P2P != nil && g.P2P.Enabled {
		if g.P2P.Port <= 0 {
			g.P2P.Port = DefaultGatewayP2PPort
		}
		g.P2P.RelayMode = strings.TrimSpace(g.P2P.RelayMode)
		if g.P2P.RelayMode == "" {
			g.P2P.RelayMode = P2PRelayModeAuto
		}
		if g.P2P.BandwidthLimitMB <= 0 {
			g.P2P.BandwidthLimitMB = 10
		}
	}
}

// Validate checks provider-independent invariants; provider parameters are validated by the provider driver.
func (g *Gateway) Validate() error {
	if err := metav1.ValidateSingleSegmentName("gateway metadata.name", g.Metadata.Name); err != nil {
		return err
	}
	if g.Provider == "" {
		return errors.New("gateway provider is required")
	}
	if g.Address == "" || strings.ContainsAny(g.Address, " /\\") {
		return fmt.Errorf("gateway address %q must be a hostname or IP", g.Address)
	}
	if g.MaxPorts != nil && *g.MaxPorts < 0 {
		return errors.New("gateway maxPorts must be >= 0")
	}
	if g.PortRange == nil {
		if g.Provider != GatewayProviderDirect {
			return fmt.Errorf("gateway portRange is required for provider %q", g.Provider)
		}
	} else if g.PortRange.Min < GatewayPortMin || g.PortRange.Max > GatewayPortMax || g.PortRange.Min > g.PortRange.Max {
		return fmt.Errorf("gateway portRange must satisfy %d <= min <= max <= %d", GatewayPortMin, GatewayPortMax)
	}
	if err := g.validateRelay(); err != nil {
		return err
	}
	return g.validateP2P()
}

func (g *Gateway) validateP2P() error {
	if g.P2P == nil || !g.P2P.Enabled {
		return nil
	}
	if g.P2P.Port < GatewayPortMin || g.P2P.Port > GatewayPortMax {
		return fmt.Errorf("gateway p2p.port must satisfy %d <= port <= %d", GatewayPortMin, GatewayPortMax)
	}
	if g.P2P.RelayMode != "" && g.P2P.RelayMode != P2PRelayModeAuto && g.P2P.RelayMode != P2PRelayModeCoordinateOnly {
		return fmt.Errorf("gateway p2p.relayMode must be %q or %q", P2PRelayModeAuto, P2PRelayModeCoordinateOnly)
	}
	return nil
}

func (g *Gateway) validateRelay() error {
	if g.Relay == nil || !g.Relay.Enabled {
		return nil
	}
	ep := strings.TrimSpace(g.Relay.Endpoint)
	if (!strings.HasPrefix(ep, "ws://") && !strings.HasPrefix(ep, "wss://")) || strings.ContainsAny(ep, " \t\r\n") {
		return fmt.Errorf("gateway relay.endpoint %q must be a valid ws:// or wss:// URL", g.Relay.Endpoint)
	}
	if g.Relay.PortRange == nil {
		return errors.New("gateway relay.portRange is required when relay is enabled")
	}
	r := g.Relay.PortRange
	if r.Min < GatewayPortMin || r.Max > GatewayPortMax || r.Min > r.Max {
		return fmt.Errorf("gateway relay.portRange must satisfy %d <= min <= max <= %d", GatewayPortMin, GatewayPortMax)
	}
	if g.PortRange != nil && r.Min <= g.PortRange.Max && g.PortRange.Min <= r.Max {
		return fmt.Errorf("gateway relay.portRange (%d-%d) must not overlap gateway portRange (%d-%d)", r.Min, r.Max, g.PortRange.Min, g.PortRange.Max)
	}
	return nil
}

// ExposurePort maps one container port through the node port to its public port.
type ExposurePort struct {
	Name          string `json:"name"`
	Protocol      string `json:"protocol"`      // TCP | UDP
	TargetPort    int32  `json:"targetPort"`    // container port
	NodePort      int32  `json:"nodePort"`      // node port (ApprovedPorts.PublishedPort)
	PublishedPort int32  `json:"publishedPort"` // public port (equals NodePort for direct)
}

// ExposureSpec freezes the identity of one instance exposure through a Gateway.
type ExposureSpec struct {
	InstanceName   string          `json:"instanceName"`
	InstanceUID    string          `json:"instanceUID"`
	AttemptID      string          `json:"attemptID"`
	NodeName       string          `json:"nodeName"`
	NodeUID        string          `json:"nodeUID"`
	BackendAddress string          `json:"backendAddress"` // node InternalIP
	GatewayName    string          `json:"gatewayName"`
	GatewayUID     string          `json:"gatewayUID"`
	Provider       GatewayProvider `json:"provider"`
	Hostname       string          `json:"hostname,omitempty"`
	Ports          []ExposurePort  `json:"ports"`
}

// ExposureStatus reports the observed programming state of an Exposure.
type ExposureStatus struct {
	ObservedGeneration int64              `json:"observedGeneration"`
	Phase              ExposurePhase      `json:"phase"`
	Host               string             `json:"host,omitempty"` // Hostname when set, else Gateway.Address
	ProviderRefs       map[string]string  `json:"providerRefs,omitempty"`
	DNSRecordRefs      map[string]string  `json:"dnsRecordRefs,omitempty"`
	Conditions         []metav1.Condition `json:"conditions,omitempty"`
}

// Exposure is the tenant-scoped, controller-owned record of one Instance exposed through a Gateway.
// metadata.name equals the Instance name; users have read-only access.
type Exposure struct {
	metav1.TypeMeta `json:",inline"`
	Metadata        metav1.ObjectMeta `json:"metadata"`
	Spec            ExposureSpec      `json:"spec"`
	Status          ExposureStatus    `json:"status,omitempty"`
}

func (e *Exposure) GetTypeMeta() *metav1.TypeMeta     { return &e.TypeMeta }
func (e *Exposure) GetObjectMeta() *metav1.ObjectMeta { return &e.Metadata }

func (e *Exposure) DefaultMeta() {
	e.TypeMeta = metav1.TypeMeta{APIVersion: GroupVersion, Kind: KindExposure}
	e.Spec.BackendAddress = strings.TrimSpace(e.Spec.BackendAddress)
	e.Spec.Hostname = strings.TrimSpace(e.Spec.Hostname)
	if e.Status.Phase == "" {
		e.Status.Phase = ExposurePhasePending
	}
}

func (e *Exposure) Validate() error {
	if err := metav1.ValidateSingleSegmentName("exposure metadata.tenant", e.Metadata.Tenant); err != nil {
		return err
	}
	if err := metav1.ValidateSingleSegmentName("exposure metadata.name", e.Metadata.Name); err != nil {
		return err
	}
	s := e.Spec
	if s.InstanceName != e.Metadata.Name || s.InstanceUID == "" || s.AttemptID == "" || s.NodeUID == "" || s.GatewayUID == "" || s.Provider == "" {
		return errors.New("exposure spec requires matching instanceName and instance/attempt/node/gateway identities")
	}
	if s.BackendAddress != "" && strings.ContainsAny(s.BackendAddress, " /\\") {
		return fmt.Errorf("exposure spec.backendAddress %q must be a hostname or IP", s.BackendAddress)
	}
	if s.Hostname != "" && strings.ContainsAny(s.Hostname, " /\\:") {
		return fmt.Errorf("exposure spec.hostname %q must be a bare hostname", s.Hostname)
	}
	if len(s.Ports) == 0 || len(s.Ports) > MaxPortsPerPlacement {
		return fmt.Errorf("exposure spec.ports must contain 1..%d ports", MaxPortsPerPlacement)
	}
	for _, p := range s.Ports {
		if p.Protocol != ProtocolTCP && p.Protocol != ProtocolUDP {
			return fmt.Errorf("exposure port %q has unsupported protocol %q", p.Name, p.Protocol)
		}
		if p.NodePort < 1 || p.NodePort > 65535 || p.TargetPort < 1 || p.TargetPort > 65535 || p.PublishedPort < 0 || p.PublishedPort > 65535 {
			return fmt.Errorf("exposure port %q is out of range", p.Name)
		}
	}
	return nil
}

// SameExposurePorts reports whether two port sets map identical name/protocol/target/node ports
// (publishedPort is allocator output and is intentionally ignored).
func SameExposurePorts(a, b []ExposurePort) bool {
	if len(a) != len(b) {
		return false
	}
	counts := make(map[ExposurePort]int, len(a))
	for _, p := range a {
		p.PublishedPort = 0
		counts[p]++
	}
	for _, p := range b {
		p.PublishedPort = 0
		if counts[p] == 0 {
			return false
		}
		counts[p]--
	}
	return true
}
