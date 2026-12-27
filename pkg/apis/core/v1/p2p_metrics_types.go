package v1

import (
	"time"

	metav1 "github.com/smartcat999/game-panel-cloud/pkg/apis/meta/v1"
)

const (
	KindP2PMetrics        = "P2PMetrics"
	SubresourceP2PMetrics = "p2p-metrics"

	P2PAlertRuleNodeAlive      = "p2p-signal-node-alive"
	P2PAlertRuleBandwidthQueue = "p2p-signal-bandwidth-queue"
)

// P2PSignalRoomTraffic reports per-room relay forwarding counters observed on a P2P signaling node.
type P2PSignalRoomTraffic struct {
	NetworkName          string `json:"networkName"`
	ForwardedBytesPerSec int64  `json:"forwardedBytesPerSec"`
	ForwardedBytesTotal  int64  `json:"forwardedBytesTotal"`
	QueueFullTotal       int64  `json:"queueFullTotal"`
}

// GatewayP2PMetricsReport is pushed periodically by a P2P signaling node exporter using its per-gateway JWT.
type GatewayP2PMetricsReport struct {
	NodeName                  string                 `json:"nodeName,omitempty"`
	Address                   string                 `json:"address,omitempty"`
	SignalPort                int                    `json:"signalPort,omitempty"`
	EngineVersion             string                 `json:"engineVersion,omitempty"`
	UptimeSeconds             int64                  `json:"uptimeSeconds,omitempty"`
	Healthy                   bool                   `json:"healthy"`
	ActiveRooms               int                    `json:"activeRooms"`
	ProcessMemoryBytes        int64                  `json:"processMemoryBytes,omitempty"`
	ProcessCPUPercent         float64                `json:"processCpuPercent,omitempty"`
	ForwardedBytesPerSec      int64                  `json:"forwardedBytesPerSec"`
	BandwidthLimitBytesPerSec int64                  `json:"bandwidthLimitBytesPerSec,omitempty"`
	TodayForwardedBytes       int64                  `json:"todayForwardedBytes"`
	QueueFullTotal            int64                  `json:"queueFullTotal"`
	Rooms                     []P2PSignalRoomTraffic `json:"rooms,omitempty"`
	RecentLogs                []string               `json:"recentLogs,omitempty"`
}

// P2PSignalRuntimeSummary is the cached latest snapshot received from a P2P signaling node exporter.
type P2PSignalRuntimeSummary struct {
	GatewayP2PMetricsReport
	LastSeenTime *time.Time `json:"lastSeenTime,omitempty"`
}

// P2PSignalSample holds one 1-minute bucket point in the 24-hour rolling P2P bandwidth time-series.
type P2PSignalSample struct {
	Timestamp            time.Time `json:"timestamp"`
	ForwardedBytesPerSec int64     `json:"forwardedBytesPerSec"`
	ActiveRooms          int       `json:"activeRooms"`
	DirectRatePercent    float64   `json:"directRatePercent"`
}

// P2PActiveRoomItem joins an active Cloud LobbyRoom with its live P2P signaling node forwarding counters.
type P2PActiveRoomItem struct {
	LobbyName            string                  `json:"lobbyName,omitempty"`
	Title                string                  `json:"title"`
	OwnerUser            string                  `json:"ownerUser,omitempty"`
	AppDisplayName       string                  `json:"appDisplayName,omitempty"`
	NetworkName          string                  `json:"networkName"`
	DirectPeers          int                     `json:"directPeers"`
	RelayPeers           int                     `json:"relayPeers"`
	AvgLatencyMs         float64                 `json:"avgLatencyMs,omitempty"`
	LossRate             float64                 `json:"lossRate,omitempty"`
	CreatedAt            *time.Time              `json:"createdAt,omitempty"`
	Peers                []LobbyP2PPeerTelemetry `json:"peers,omitempty"`
	ForwardedBytesPerSec int64                   `json:"forwardedBytesPerSec"`
	ForwardedBytesTotal  int64                   `json:"forwardedBytesTotal"`
	QueueFullTotal       int64                   `json:"queueFullTotal"`
}

// GatewayProbeCheck reports one live connectivity check for a Gateway's data-plane endpoints.
type GatewayProbeCheck struct {
	Name      string  `json:"name"`
	Target    string  `json:"target"`
	OK        bool    `json:"ok"`
	LatencyMs float64 `json:"latencyMs,omitempty"`
	Detail    string  `json:"detail,omitempty"`
}

// GatewayProbeResult is returned by POST /gateways/{name}/p2p-probe.
type GatewayProbeResult struct {
	CheckedAt time.Time           `json:"checkedAt"`
	Checks    []GatewayProbeCheck `json:"checks"`
}

// P2PAlertRuleStatus summarizes one P2P signaling alert condition for the Admin monitoring panel.
type P2PAlertRuleStatus struct {
	ID      string `json:"id"`
	Title   string `json:"title"`
	Healthy bool   `json:"healthy"`
	Message string `json:"message,omitempty"`
}

// GatewayP2PMetrics represents the GET /gateways/{name}/p2p-metrics subresource response.
type GatewayP2PMetrics struct {
	metav1.TypeMeta `json:",inline"`
	Metadata        metav1.ObjectMeta `json:"metadata"`

	Healthy                   bool                 `json:"healthy"`
	Draining                  bool                 `json:"draining,omitempty"`
	NodeName                  string               `json:"nodeName,omitempty"`
	Address                   string               `json:"address,omitempty"`
	SignalPort                int                  `json:"signalPort,omitempty"`
	EngineVersion             string               `json:"engineVersion,omitempty"`
	UptimeSeconds             int64                `json:"uptimeSeconds,omitempty"`
	ActiveRooms               int                  `json:"activeRooms"`
	OnlinePeers               int                  `json:"onlinePeers"`
	DirectPeers               int                  `json:"directPeers"`
	RelayPeers                int                  `json:"relayPeers"`
	DirectRatePercent         float64              `json:"directRatePercent"`
	MedianDirectLatencyMs     float64              `json:"medianDirectLatencyMs,omitempty"`
	ProcessMemoryBytes        int64                `json:"processMemoryBytes,omitempty"`
	ProcessCPUPercent         float64              `json:"processCpuPercent,omitempty"`
	ForwardedBytesPerSec      int64                `json:"forwardedBytesPerSec"`
	BandwidthLimitBytesPerSec int64                `json:"bandwidthLimitBytesPerSec,omitempty"`
	TodayForwardedBytes       int64                `json:"todayForwardedBytes"`
	QueueFullTotal            int64                `json:"queueFullTotal"`
	LastSeenTime              *time.Time           `json:"lastSeenTime,omitempty"`
	Samples                   []P2PSignalSample    `json:"samples"`
	Rooms                     []P2PActiveRoomItem  `json:"rooms"`
	Alerts                    []P2PAlertRuleStatus `json:"alerts"`
}

func (m *GatewayP2PMetrics) GetTypeMeta() *metav1.TypeMeta     { return &m.TypeMeta }
func (m *GatewayP2PMetrics) GetObjectMeta() *metav1.ObjectMeta { return &m.Metadata }
