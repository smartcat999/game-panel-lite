package prometheus

import (
	"time"

	corev1 "github.com/smartcat999/game-panel-cloud/pkg/apis/core/v1"
)

// MergeLatestSample appends an object's latest observed usage point (taken from its Status.Usage)
// after the historical samples. An empty history always receives the point so charts can render;
// otherwise the point is appended only when strictly newer than the last historical sample.
func MergeLatestSample(history []corev1.InstanceMetricSample, latest *corev1.InstanceMetricSample) []corev1.InstanceMetricSample {
	if history == nil {
		history = []corev1.InstanceMetricSample{}
	}
	if latest == nil {
		return history
	}
	if n := len(history); n > 0 && !latest.Timestamp.After(history[n-1].Timestamp) {
		return history
	}
	return append(history, *latest)
}

// InstanceUsageSample converts Instance.Status.Usage into a metric sample observed at observedAt
// (now when unknown). It returns nil when usage is nil.
func InstanceUsageSample(usage *corev1.InstanceUsage, observedAt *time.Time) *corev1.InstanceMetricSample {
	if usage == nil {
		return nil
	}
	var custom map[string]float64
	if len(usage.CustomMetrics) > 0 {
		custom = make(map[string]float64, len(usage.CustomMetrics))
		for _, cm := range usage.CustomMetrics {
			custom[cm.ID] = cm.Value
		}
	}
	return &corev1.InstanceMetricSample{
		Timestamp:            sampleTime(observedAt),
		CPUMillicores:        usage.CPUMillicores,
		MemoryBytes:          usage.MemoryBytes,
		StorageBytes:         usage.StorageBytes,
		NetworkRxBytesPerSec: usage.NetworkRxBytesPerSec,
		NetworkTxBytesPerSec: usage.NetworkTxBytesPerSec,
		CustomMetrics:        custom,
	}
}

// NodeUsageSample converts Node.Status.Usage into a metric sample observed at observedAt
// (now when unknown). It returns nil when usage is nil.
func NodeUsageSample(usage *corev1.NodeUsage, observedAt *time.Time) *corev1.InstanceMetricSample {
	if usage == nil {
		return nil
	}
	return &corev1.InstanceMetricSample{
		Timestamp:            sampleTime(observedAt),
		CPUMillicores:        usage.CPUMillicores,
		MemoryBytes:          usage.MemoryBytes,
		StorageBytes:         usage.StorageBytes,
		NetworkRxBytesPerSec: usage.NetworkRxBytesPerSec,
		NetworkTxBytesPerSec: usage.NetworkTxBytesPerSec,
	}
}

func sampleTime(observedAt *time.Time) time.Time {
	if observedAt == nil || observedAt.IsZero() {
		return time.Now().UTC()
	}
	return observedAt.UTC()
}
