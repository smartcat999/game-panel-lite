package metrics

import (
	"strings"

	"github.com/prometheus/client_golang/prometheus"
	"github.com/prometheus/client_golang/prometheus/promauto"
)

const (
	MetricNameGatewayP2PSignalUp             = Namespace + "_" + SubsystemGateway + "_p2p_signal_up"
	MetricNameGatewayP2PSignalActiveRooms    = Namespace + "_" + SubsystemGateway + "_p2p_signal_active_rooms"
	MetricNameGatewayP2PSignalForwardedBps   = Namespace + "_" + SubsystemGateway + "_p2p_signal_forwarded_bytes_per_sec"
	MetricNameGatewayP2PSignalDirectRatePct  = Namespace + "_" + SubsystemGateway + "_p2p_signal_direct_rate_percent"
	MetricNameGatewayP2PSignalQueueFullTotal = Namespace + "_" + SubsystemGateway + "_p2p_signal_queue_full_total"
)

var (
	GatewayP2PSignalUp = promauto.NewGaugeVec(prometheus.GaugeOpts{
		Name: MetricNameGatewayP2PSignalUp,
		Help: "Whether the P2P signaling node co-hosted with a Gateway is reporting healthy (1 or 0).",
	}, []string{LabelGateway})

	GatewayP2PSignalActiveRooms = promauto.NewGaugeVec(prometheus.GaugeOpts{
		Name: MetricNameGatewayP2PSignalActiveRooms,
		Help: "Active P2P game rooms observed on a Gateway P2P signaling node.",
	}, []string{LabelGateway})

	GatewayP2PSignalForwardedBps = promauto.NewGaugeVec(prometheus.GaugeOpts{
		Name: MetricNameGatewayP2PSignalForwardedBps,
		Help: "Current relay-forwarded bytes per second on a Gateway P2P signaling node.",
	}, []string{LabelGateway})

	GatewayP2PSignalDirectRatePct = promauto.NewGaugeVec(prometheus.GaugeOpts{
		Name: MetricNameGatewayP2PSignalDirectRatePct,
		Help: "Percentage of active P2P room peers connected directly via P2P.",
	}, []string{LabelGateway})

	GatewayP2PSignalQueueFullTotal = promauto.NewGaugeVec(prometheus.GaugeOpts{
		Name: MetricNameGatewayP2PSignalQueueFullTotal,
		Help: "Cumulative send-queue-full congestion events on a Gateway P2P signaling node.",
	}, []string{LabelGateway})
)

// RecordGatewayP2PMetrics refreshes Prometheus gauges for a Gateway's P2P signaling node.
func RecordGatewayP2PMetrics(gateway string, healthy bool, activeRooms int, forwardedBps int64, directRatePct float64, queueFull int64) {
	name := strings.TrimSpace(gateway)
	if name == "" {
		return
	}
	up := 0.0
	if healthy {
		up = 1.0
	}
	GatewayP2PSignalUp.WithLabelValues(name).Set(up)
	GatewayP2PSignalActiveRooms.WithLabelValues(name).Set(float64(max(0, activeRooms)))
	GatewayP2PSignalForwardedBps.WithLabelValues(name).Set(float64(max(int64(0), forwardedBps)))
	GatewayP2PSignalDirectRatePct.WithLabelValues(name).Set(directRatePct)
	GatewayP2PSignalQueueFullTotal.WithLabelValues(name).Set(float64(max(int64(0), queueFull)))
}
