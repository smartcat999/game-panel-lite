package prometheus

import (
	"context"
	"encoding/json"
	"fmt"
	"math"
	"sort"
	"time"

	corev1 "github.com/smartcat999/game-panel-cloud/pkg/apis/core/v1"
	"github.com/smartcat999/game-panel-cloud/pkg/infra/cache"
	"github.com/smartcat999/game-panel-cloud/pkg/infra/metrics"
)

func latestGatewaySampleCacheKey(gatewayName string) string {
	return fmt.Sprintf("%s:%s", metrics.CachePrefixLatestGateway, gatewayName)
}

func gatewayWindowCacheKey(gatewayName string, window time.Duration) string {
	return fmt.Sprintf("%s:%s:%s", metrics.CachePrefixGatewayWindow, gatewayName, window.String())
}

// RecordLatestGatewaySample stores the most recent Gateway telemetry snapshot in the unified cache.
func (c *promClient) RecordLatestGatewaySample(ctx context.Context, gatewayName string, sum *corev1.GatewayRuntimeSummary) {
	cacheStore, _ := c.getCache()
	if cacheStore == nil || gatewayName == "" || sum == nil {
		return
	}
	sample := corev1.GatewayMetricSample{
		Timestamp:               time.Now().UTC(),
		NetworkRxBytesPerSec:    sum.NetworkRxBytesPerSec,
		NetworkTxBytesPerSec:    sum.NetworkTxBytesPerSec,
		ActiveTCPConnections:    sum.ActiveTCPConnections,
		ActiveUDPSessions:       sum.ActiveUDPSessions,
		UDPDroppedDatagrams:     sum.UDPDroppedDatagrams,
		UpstreamConnectFailures: sum.UpstreamConnectFailures,
	}
	if encoded, err := json.Marshal(sample); err == nil {
		_ = cacheStore.Set(ctx, latestGatewaySampleCacheKey(gatewayName), string(encoded), metrics.DefaultLatestSampleTTL)
	}
}

// InvalidateGateway drops cached Gateway metric samples for all windows.
func (c *promClient) InvalidateGateway(ctx context.Context, gatewayName string) {
	cacheStore, _ := c.getCache()
	if cacheStore == nil || gatewayName == "" {
		return
	}
	_ = cacheStore.Delete(ctx, latestGatewaySampleCacheKey(gatewayName))
	for _, w := range []time.Duration{metrics.DefaultWindowDuration, metrics.WindowDuration1Hour, metrics.WindowDuration6Hours} {
		_ = cacheStore.Delete(ctx, gatewayWindowCacheKey(gatewayName, w))
	}
}

// QueryGatewaySamples queries Prometheus TSDB for an ingress Gateway's historical traffic, session,
// and error counters over the requested window, backed by unified cache read-through caching.
func (c *promClient) QueryGatewaySamples(ctx context.Context, gatewayName string, window time.Duration) ([]corev1.GatewayMetricSample, error) {
	window, step := resolveWindowStep(window)
	winKey := gatewayWindowCacheKey(gatewayName, window)
	cacheStore, cacheTTL := c.getCache()
	if cacheStore != nil && cacheTTL > 0 {
		if raw, err := cacheStore.Get(ctx, winKey); err == nil && raw != "" {
			var cached []corev1.GatewayMetricSample
			if json.Unmarshal([]byte(raw), &cached) == nil && len(cached) > 0 {
				return cached, nil
			}
		}
	}
	now := time.Now().UTC()
	promQL := fmt.Sprintf(`{%s=~"%s|%s|%s|%s|%s|%s",%s=%q}`,
		metrics.LabelName, metrics.MetricNameGatewayNetworkRxBytesPerSec, metrics.MetricNameGatewayNetworkTxBytesPerSec,
		metrics.MetricNameGatewayActiveTCPConnections, metrics.MetricNameGatewayActiveUDPSessions,
		metrics.MetricNameGatewayUDPDroppedDatagrams, metrics.MetricNameGatewayUpstreamConnectFailures,
		metrics.LabelGateway, gatewayName,
	)
	seriesList, err := c.QueryRange(ctx, promQL, now.Add(-window), now, step)
	byTS := aggregateGatewaySeriesSamples(seriesList)
	samples := finalizeAndCacheGatewaySamples(ctx, cacheStore, cacheTTL, winKey, latestGatewaySampleCacheKey(gatewayName), now, window, byTS)
	return samples, err
}

func aggregateGatewaySeriesSamples(seriesList []MatrixSeries) map[int64]*corev1.GatewayMetricSample {
	byTS := make(map[int64]*corev1.GatewayMetricSample)
	for _, series := range seriesList {
		metricName := series.Metric[metrics.LabelName]
		for _, ptVal := range series.Values {
			sec := ptVal.Timestamp.Unix()
			pt, exists := byTS[sec]
			if !exists {
				pt = &corev1.GatewayMetricSample{Timestamp: ptVal.Timestamp}
				byTS[sec] = pt
			}
			applyGatewayMetricPoint(pt, metricName, ptVal.Value)
		}
	}
	return byTS
}

func applyGatewayMetricPoint(pt *corev1.GatewayMetricSample, metricName string, val float64) {
	v := int64(math.Round(val))
	switch metricName {
	case metrics.MetricNameGatewayNetworkRxBytesPerSec:
		if v > pt.NetworkRxBytesPerSec {
			pt.NetworkRxBytesPerSec = v
		}
	case metrics.MetricNameGatewayNetworkTxBytesPerSec:
		if v > pt.NetworkTxBytesPerSec {
			pt.NetworkTxBytesPerSec = v
		}
	case metrics.MetricNameGatewayActiveTCPConnections:
		if v > pt.ActiveTCPConnections {
			pt.ActiveTCPConnections = v
		}
	case metrics.MetricNameGatewayActiveUDPSessions:
		if v > pt.ActiveUDPSessions {
			pt.ActiveUDPSessions = v
		}
	case metrics.MetricNameGatewayUDPDroppedDatagrams:
		if v > pt.UDPDroppedDatagrams {
			pt.UDPDroppedDatagrams = v
		}
	case metrics.MetricNameGatewayUpstreamConnectFailures:
		if v > pt.UpstreamConnectFailures {
			pt.UpstreamConnectFailures = v
		}
	}
}

func finalizeAndCacheGatewaySamples(ctx context.Context, cacheStore cache.Interface, cacheTTL time.Duration, winKey, latestKey string, now time.Time, window time.Duration, byTS map[int64]*corev1.GatewayMetricSample) []corev1.GatewayMetricSample {
	if cacheStore != nil {
		if rawLatest, cErr := cacheStore.Get(ctx, latestKey); cErr == nil && rawLatest != "" {
			var latest corev1.GatewayMetricSample
			if json.Unmarshal([]byte(rawLatest), &latest) == nil && !latest.Timestamp.Before(now.Add(-window)) {
				byTS[latest.Timestamp.Unix()] = &latest
			}
		}
	}
	samples := make([]corev1.GatewayMetricSample, 0, len(byTS))
	for _, pt := range byTS {
		samples = append(samples, *pt)
	}
	sort.Slice(samples, func(i, j int) bool { return samples[i].Timestamp.Before(samples[j].Timestamp) })
	if len(samples) > 0 && cacheStore != nil && cacheTTL > 0 {
		if encoded, mErr := json.Marshal(samples); mErr == nil {
			_ = cacheStore.Set(ctx, winKey, string(encoded), cacheTTL)
		}
	}
	return samples
}
