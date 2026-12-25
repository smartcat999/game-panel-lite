package metrics

import (
	"context"
	"sync"

	"github.com/prometheus/client_golang/prometheus"
	corev1 "github.com/smartcat999/game-panel-cloud/pkg/apis/core/v1"
)

// SampleRecorder is the single control-plane sink for usage samples. The control plane calls it
// when it accepts a status report; node-agents never call it. pkg/infra/prometheus registers the
// default implementation so pkg/infra/metrics does not depend on any history backend.
type SampleRecorder interface {
	RecordInstanceSample(ctx context.Context, tenant, instance string, usage *corev1.InstanceUsage)
	ForgetInstance(ctx context.Context, tenant, instance string)
	RecordNodeSample(ctx context.Context, nodeName string, usage *corev1.NodeUsage)
	ForgetNode(ctx context.Context, nodeName string)
	RecordLatestGatewaySample(ctx context.Context, gatewayName string, sum *corev1.GatewayRuntimeSummary)
	InvalidateGateway(ctx context.Context, gatewayName string)
}

var (
	recorderMu     sync.RWMutex
	sampleRecorder SampleRecorder
)

// RegisterSampleRecorder binds the control-plane SampleRecorder.
func RegisterSampleRecorder(r SampleRecorder) {
	recorderMu.Lock()
	sampleRecorder = r
	recorderMu.Unlock()
}

func currentRecorder() SampleRecorder {
	recorderMu.RLock()
	defer recorderMu.RUnlock()
	return sampleRecorder
}

var instanceSeries = []*prometheus.GaugeVec{
	InstanceRunning, InstanceCPULimitMillicores, InstanceMemoryLimitBytes,
	InstanceStorageLimitBytes, InstanceCPUPercent, InstanceMemoryBytes,
	InstanceDiskBytes, InstanceNetworkRxBytesPerSec, InstanceNetworkTxBytesPerSec,
	InstanceCustomMetricGauge, InstanceCustomMetricItemInfo,
}

// DeleteInstanceSeries removes every runtime class, custom ID/label/unit and
// item variant. An empty node removes all node-label variants for the instance.
func DeleteInstanceSeries(tenant, instance, node string) {
	if tenant == "" || instance == "" {
		return
	}
	labels := prometheus.Labels{LabelTenant: tenant, LabelInstance: instance}
	if node != "" {
		labels[LabelNode] = node
	}
	deleteInstanceSeries(labels)
}

func deleteInstanceSeries(labels prometheus.Labels) {
	for _, series := range instanceSeries {
		series.DeletePartialMatch(labels)
	}
}

// ExportInstancePrometheus controls Prometheus cardinality only. Runtime usage,
// API status and durable execution observations are collected independently.
func ExportInstancePrometheus(node string, inst *corev1.Instance, enabled bool) {
	if inst == nil || node == "" || inst.Metadata.Tenant == "" || inst.Metadata.Name == "" {
		return
	}
	tenant, name := inst.Metadata.Tenant, inst.Metadata.Name
	if !enabled {
		DeleteInstanceSeries(tenant, name, node)
		return
	}
	// RuntimeClass and custom display labels can change between observations.
	InstanceRunning.DeletePartialMatch(prometheus.Labels{LabelTenant: tenant, LabelInstance: name, LabelNode: node})
	running := 0.0
	if inst.Status.Phase == corev1.InstancePhaseRunning {
		running = 1
	}
	InstanceRunning.WithLabelValues(tenant, name, node, inst.Spec.RuntimeClassName).Set(running)
	limits := inst.Spec.Resources.Limits
	InstanceCPULimitMillicores.WithLabelValues(tenant, name, node).Set(float64(limits.CPUMillicores()))
	InstanceMemoryLimitBytes.WithLabelValues(tenant, name, node).Set(float64(limits.MemoryBytes()))
	InstanceStorageLimitBytes.WithLabelValues(tenant, name, node).Set(float64(limits.StorageBytes()))
	if inst.Status.Usage != nil {
		exportInstanceUsagePrometheus(tenant, name, node, inst.Status.Usage)
	}
}

func exportInstanceUsagePrometheus(tenant, instance, node string, usage *corev1.InstanceUsage) {
	InstanceCPUPercent.WithLabelValues(tenant, instance, node).Set(float64(usage.CPUMillicores) / 10)
	InstanceMemoryBytes.WithLabelValues(tenant, instance, node).Set(float64(usage.MemoryBytes))
	InstanceDiskBytes.WithLabelValues(tenant, instance, node).Set(float64(usage.StorageBytes))
	InstanceNetworkRxBytesPerSec.WithLabelValues(tenant, instance, node).Set(float64(usage.NetworkRxBytesPerSec))
	InstanceNetworkTxBytesPerSec.WithLabelValues(tenant, instance, node).Set(float64(usage.NetworkTxBytesPerSec))
	labels := prometheus.Labels{LabelTenant: tenant, LabelInstance: instance, LabelNode: node}
	InstanceCustomMetricGauge.DeletePartialMatch(labels)
	InstanceCustomMetricItemInfo.DeletePartialMatch(labels)
	for _, custom := range usage.CustomMetrics {
		InstanceCustomMetricGauge.WithLabelValues(tenant, instance, node, custom.ID, custom.Label, custom.Unit).Set(custom.Value)
		for _, item := range custom.Items {
			InstanceCustomMetricItemInfo.WithLabelValues(tenant, instance, node, custom.ID, item).Set(1)
		}
	}
}

// RecordInstanceSample forwards an accepted instance usage observation to the control-plane
// SampleRecorder. It never writes Prometheus Gauges: node-agents own per-instance series.
func RecordInstanceSample(ctx context.Context, tenant, instance string, usage *corev1.InstanceUsage) {
	if tenant == "" || instance == "" || usage == nil {
		return
	}
	if rec := currentRecorder(); rec != nil {
		rec.RecordInstanceSample(ctx, tenant, instance, usage)
	}
}

// ForgetInstanceSamples drops recorded samples for a physically deleted instance.
func ForgetInstanceSamples(ctx context.Context, tenant, instance string) {
	if tenant == "" || instance == "" {
		return
	}
	if rec := currentRecorder(); rec != nil {
		rec.ForgetInstance(ctx, tenant, instance)
	}
}

// ExportNodePrometheus updates the node-agent's Prometheus Gauges for its own compute Node.
// Only node-agents call it, so each Node has exactly one series with its real node label.
func ExportNodePrometheus(nodeName string, usage *corev1.NodeUsage) {
	if nodeName == "" || usage == nil {
		return
	}
	NodeCPUPercent.WithLabelValues(nodeName).Set(float64(usage.CPUMillicores) / 10.0)
	NodeMemoryBytes.WithLabelValues(nodeName).Set(float64(usage.MemoryBytes))
	NodeDiskBytes.WithLabelValues(nodeName).Set(float64(usage.StorageBytes))
	NodeNetworkRxBytesPerSec.WithLabelValues(nodeName).Set(float64(usage.NetworkRxBytesPerSec))
	NodeNetworkTxBytesPerSec.WithLabelValues(nodeName).Set(float64(usage.NetworkTxBytesPerSec))
}

// RecordNodeSample forwards an accepted Node heartbeat usage to the control-plane SampleRecorder.
func RecordNodeSample(ctx context.Context, nodeName string, usage *corev1.NodeUsage) {
	if nodeName == "" || usage == nil {
		return
	}
	if rec := currentRecorder(); rec != nil {
		rec.RecordNodeSample(ctx, nodeName, usage)
	}
}

// ForgetNodeSamples drops recorded samples for a deleted Node.
func ForgetNodeSamples(ctx context.Context, nodeName string) {
	if nodeName == "" {
		return
	}
	if rec := currentRecorder(); rec != nil {
		rec.ForgetNode(ctx, nodeName)
	}
}

// RecordGatewayMetrics updates Prometheus Gauges for an ingress Gateway and caches the latest sample.
func RecordGatewayMetrics(ctx context.Context, gatewayName string, sum *corev1.GatewayRuntimeSummary) {
	if gatewayName == "" || sum == nil {
		return
	}
	GatewayConnectedReplicas.WithLabelValues(gatewayName).Set(float64(sum.ConnectedReplicas))
	GatewayNetworkRxBytesPerSec.WithLabelValues(gatewayName).Set(float64(sum.NetworkRxBytesPerSec))
	GatewayNetworkTxBytesPerSec.WithLabelValues(gatewayName).Set(float64(sum.NetworkTxBytesPerSec))
	GatewayActiveTCPConnections.WithLabelValues(gatewayName).Set(float64(sum.ActiveTCPConnections))
	GatewayActiveUDPSessions.WithLabelValues(gatewayName).Set(float64(sum.ActiveUDPSessions))
	GatewayUDPDroppedDatagrams.WithLabelValues(gatewayName).Set(float64(sum.UDPDroppedDatagrams))
	GatewayUpstreamConnectFailures.WithLabelValues(gatewayName).Set(float64(sum.UpstreamConnectFailures))
	if sum.Relay != nil {
		connected := 0.0
		if sum.Relay.State == corev1.GatewayStateConnected {
			connected = 1.0
		}
		GatewayRelayConnected.WithLabelValues(gatewayName).Set(connected)
		GatewayRelayActiveLeases.WithLabelValues(gatewayName).Set(float64(sum.Relay.ActiveLeases))
	}
	if rec := currentRecorder(); rec != nil {
		rec.RecordLatestGatewaySample(ctx, gatewayName, sum)
	}
}

// DeleteGatewayMetrics removes all Prometheus Gauge series and cached query entries for a deleted Gateway.
func DeleteGatewayMetrics(ctx context.Context, gatewayName string) {
	if gatewayName == "" {
		return
	}
	GatewayConnectedReplicas.DeleteLabelValues(gatewayName)
	GatewayRelayConnected.DeleteLabelValues(gatewayName)
	GatewayRelayActiveLeases.DeleteLabelValues(gatewayName)
	GatewayNetworkRxBytesPerSec.DeleteLabelValues(gatewayName)
	GatewayNetworkTxBytesPerSec.DeleteLabelValues(gatewayName)
	GatewayActiveTCPConnections.DeleteLabelValues(gatewayName)
	GatewayActiveUDPSessions.DeleteLabelValues(gatewayName)
	GatewayUDPDroppedDatagrams.DeleteLabelValues(gatewayName)
	GatewayUpstreamConnectFailures.DeleteLabelValues(gatewayName)
	if rec := currentRecorder(); rec != nil {
		rec.InvalidateGateway(ctx, gatewayName)
	}
}
