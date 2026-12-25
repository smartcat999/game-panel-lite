package prometheus

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"math"
	"net/http"
	"sort"
	"strings"
	"sync"
	"time"

	"github.com/prometheus/client_golang/api"
	promv1 "github.com/prometheus/client_golang/api/prometheus/v1"
	"github.com/prometheus/common/model"

	corev1 "github.com/smartcat999/game-panel-cloud/pkg/apis/core/v1"
	"github.com/smartcat999/game-panel-cloud/pkg/config"
	"github.com/smartcat999/game-panel-cloud/pkg/infra/cache"
	"github.com/smartcat999/game-panel-cloud/pkg/infra/metrics"
)

func init() {
	metrics.RegisterSampleRecorder(DefaultClient())
}

// MatrixPoint represents a single (timestamp, value) pair in a range vector.
type MatrixPoint struct {
	Timestamp time.Time `json:"timestamp"`
	Value     float64   `json:"value"`
}

// MatrixSeries represents a single time-series returned by Prometheus /api/v1/query_range.
type MatrixSeries struct {
	Metric map[string]string `json:"metric"`
	Values []MatrixPoint     `json:"values"`
}

// Client queries historical usage samples from Prometheus TSDB with a short read-through query cache.
// The Record*/Forget* methods implement metrics.SampleRecorder: the single control-plane sink for
// accepted status observations (future in-process history backends attach here). The latest point
// is never cached here; callers merge it from the object's Status.Usage.
type Client interface {
	QueryRange(ctx context.Context, promQL string, start, end time.Time, step time.Duration) ([]MatrixSeries, error)
	QueryInstanceSamples(ctx context.Context, tenant, instance string, window time.Duration) ([]corev1.InstanceMetricSample, error)
	RecordInstanceSample(ctx context.Context, tenant, instance string, usage *corev1.InstanceUsage)
	ForgetInstance(ctx context.Context, tenant, instance string)
	QueryNodeSamples(ctx context.Context, nodeName string, window time.Duration) ([]corev1.InstanceMetricSample, error)
	RecordNodeSample(ctx context.Context, nodeName string, usage *corev1.NodeUsage)
	ForgetNode(ctx context.Context, nodeName string)
	QueryGatewaySamples(ctx context.Context, gatewayName string, window time.Duration) ([]corev1.GatewayMetricSample, error)
	RecordLatestGatewaySample(ctx context.Context, gatewayName string, sum *corev1.GatewayRuntimeSummary)
	InvalidateGateway(ctx context.Context, gatewayName string)
}

type ClientOption func(*promClient)

// WithBaseURL overrides the Prometheus server base URL.
func WithBaseURL(baseURL string) ClientOption {
	return func(c *promClient) {
		c.baseURL = strings.TrimRight(strings.TrimSpace(baseURL), "/")
	}
}

// WithHTTPClient overrides the underlying HTTP client used for TSDB requests.
func WithHTTPClient(hc *http.Client) ClientOption {
	return func(c *promClient) {
		if hc != nil {
			c.httpClient = hc
		}
	}
}

// WithCache configures the unified cache backend and TTL used by the metrics query client.
func WithCache(store cache.Interface, ttl time.Duration) ClientOption {
	return func(c *promClient) {
		if store != nil {
			c.cache = store
		}
		if ttl > 0 {
			c.cacheTTL = ttl
		}
	}
}

// WithLocalStore attaches an embedded tstorage backend used when no external Prometheus URL is configured.
func WithLocalStore(store *LocalStore) ClientOption {
	return func(c *promClient) {
		c.localStore = store
	}
}

type promClient struct {
	mu         sync.RWMutex
	baseURL    string
	httpClient *http.Client
	cache      cache.Interface
	cacheTTL   time.Duration
	localStore *LocalStore
}

func (c *promClient) getCache() (cache.Interface, time.Duration) {
	c.mu.RLock()
	defer c.mu.RUnlock()
	return c.cache, c.cacheTTL
}

func (c *promClient) getLocalStore() *LocalStore {
	c.mu.RLock()
	defer c.mu.RUnlock()
	return c.localStore
}

func (c *promClient) hasExternalPrometheus() bool {
	if c.baseURL != "" {
		return true
	}
	return strings.TrimSpace(config.Get().Observability.PrometheusURL) != ""
}

var (
	defaultClientOnce sync.Once
	defaultClientInst Client
)

// DefaultClient returns the process-wide shared TSDB query client backed by pkg/infra/cache.
func DefaultClient() Client {
	defaultClientOnce.Do(func() {
		defaultClientInst = NewClient(WithCache(cache.Default(), metrics.DefaultCacheTTL))
	})
	return defaultClientInst
}

// SetDefaultCache binds the process-wide metrics query client to the platform's unified cache.Interface (e.g. Redis).
func SetDefaultCache(store cache.Interface, ttl time.Duration) {
	if store == nil {
		return
	}
	if pc, ok := DefaultClient().(*promClient); ok {
		pc.mu.Lock()
		pc.cache = store
		if ttl > 0 {
			pc.cacheTTL = ttl
		}
		pc.mu.Unlock()
	}
}

// SetDefaultLocalStore attaches or clears the embedded local metrics store on the default client.
func SetDefaultLocalStore(store *LocalStore) {
	if pc, ok := DefaultClient().(*promClient); ok {
		pc.mu.Lock()
		pc.localStore = store
		pc.mu.Unlock()
	}
}

// NewClient constructs a new Prometheus TSDB query client with optional cache support.
func NewClient(opts ...ClientOption) Client {
	c := &promClient{
		httpClient: &http.Client{Timeout: metrics.DefaultQueryTimeout},
		cache:      cache.Default(),
		cacheTTL:   metrics.DefaultCacheTTL,
	}
	for _, opt := range opts {
		opt(c)
	}
	return c
}

func (c *promClient) candidateURLs() []string {
	if c.baseURL != "" {
		return []string{c.baseURL}
	}
	cfgURL := strings.TrimRight(strings.TrimSpace(config.Get().Observability.PrometheusURL), "/")
	if cfgURL != "" {
		return []string{cfgURL}
	}
	return []string{metrics.DefaultPromDockerURL, metrics.DefaultPromLocalURL}
}

func cacheKeyHash(prefix, raw string) string {
	sum := sha256.Sum256([]byte(raw))
	return prefix + ":" + hex.EncodeToString(sum[:12])
}

func (c *promClient) QueryRange(ctx context.Context, promQL string, start, end time.Time, step time.Duration) ([]MatrixSeries, error) {
	if step <= 0 {
		step = metrics.StepShortWindow
	}
	stepSec := max(int64(step.Seconds()), int64(metrics.StepShortWindow.Seconds()))
	qStart := (start.Unix() / stepSec) * stepSec
	qEnd := (end.Unix() / 5) * 5
	cacheKey := cacheKeyHash(metrics.CachePrefixQueryRange, fmt.Sprintf("%s|%d|%d|%d", promQL, qStart, qEnd, stepSec))
	cacheStore, cacheTTL := c.getCache()
	if cacheStore != nil && cacheTTL > 0 {
		if raw, err := cacheStore.Get(ctx, cacheKey); err == nil && raw != "" {
			var cached []MatrixSeries
			if json.Unmarshal([]byte(raw), &cached) == nil {
				return cached, nil
			}
		}
	}
	out, err := c.queryRangeViaSDK(ctx, promQL, start, end, time.Duration(stepSec)*time.Second)
	if err != nil {
		return nil, err
	}
	if cacheStore != nil && cacheTTL > 0 {
		if encoded, err := json.Marshal(out); err == nil {
			_ = cacheStore.Set(ctx, cacheKey, string(encoded), cacheTTL)
		}
	}
	return out, nil
}

func (c *promClient) queryRangeViaSDK(ctx context.Context, promQL string, start, end time.Time, step time.Duration) ([]MatrixSeries, error) {
	var lastErr error
	r := promv1.Range{Start: start, End: end, Step: step}
	for _, base := range c.candidateURLs() {
		cli, err := api.NewClient(api.Config{Address: base, Client: c.httpClient})
		if err != nil {
			lastErr = err
			continue
		}
		reqCtx, cancel := context.WithTimeout(ctx, metrics.DefaultSingleFlightStep)
		val, _, err := promv1.NewAPI(cli).QueryRange(reqCtx, promQL, r)
		cancel()
		if err != nil {
			lastErr = err
			continue
		}
		mat, ok := val.(model.Matrix)
		if !ok {
			lastErr = errors.New("unexpected prometheus range query result type")
			continue
		}
		return convertPromMatrix(mat), nil
	}
	return nil, lastErr
}

func convertPromMatrix(mat model.Matrix) []MatrixSeries {
	out := make([]MatrixSeries, 0, len(mat))
	for _, stream := range mat {
		pts := make([]MatrixPoint, 0, len(stream.Values))
		for _, pair := range stream.Values {
			v := float64(pair.Value)
			if math.IsNaN(v) || math.IsInf(v, 0) {
				continue
			}
			pts = append(pts, MatrixPoint{Timestamp: pair.Timestamp.Time().UTC(), Value: v})
		}
		if len(pts) == 0 {
			continue
		}
		m := make(map[string]string, len(stream.Metric))
		for k, lv := range stream.Metric {
			m[string(k)] = string(lv)
		}
		out = append(out, MatrixSeries{Metric: m, Values: pts})
	}
	return out
}

// RecordInstanceSample implements metrics.SampleRecorder. When an embedded LocalStore is active,
// accepted observations are persisted locally so Lite deployments serve historical charts without Prometheus.
func (c *promClient) RecordInstanceSample(_ context.Context, tenant, instance string, usage *corev1.InstanceUsage) {
	if store := c.getLocalStore(); store != nil {
		store.RecordInstanceSample(tenant, instance, usage, time.Now().UTC())
	}
}

// ForgetInstance implements metrics.SampleRecorder.
func (c *promClient) ForgetInstance(_ context.Context, tenant, instance string) {
	if store := c.getLocalStore(); store != nil {
		store.ForgetInstance(tenant, instance)
	}
}

func resolveWindowStep(window time.Duration) (time.Duration, time.Duration) {
	if window <= 0 {
		window = metrics.DefaultWindowDuration
	}
	step := metrics.StepShortWindow
	if window > metrics.LongWindowThreshold {
		step = metrics.StepLongWindow
	} else if window > metrics.MediumWindowThreshold {
		step = metrics.StepMediumWindow
	}
	return window, step
}

// QueryInstanceSamples queries Prometheus TSDB (or the embedded LocalStore when no external
// Prometheus URL is configured) for an instance's historical usage over the requested window.
func (c *promClient) QueryInstanceSamples(ctx context.Context, tenant, instance string, window time.Duration) ([]corev1.InstanceMetricSample, error) {
	if !c.hasExternalPrometheus() {
		if store := c.getLocalStore(); store != nil {
			return store.QueryInstanceSamples(ctx, tenant, instance, window)
		}
	}
	window, step := resolveWindowStep(window)
	now := time.Now().UTC()
	promQL := fmt.Sprintf(`{%s=~"%s|%s|%s|%s|%s|%s",%s=%q}`,
		metrics.LabelName, metrics.MetricNameInstanceCPUPercent, metrics.MetricNameInstanceMemoryBytes,
		metrics.MetricNameInstanceDiskBytes, metrics.MetricNameInstanceNetworkRxBytesPerSec,
		metrics.MetricNameInstanceNetworkTxBytesPerSec, metrics.MetricNameInstanceCustomMetric,
		metrics.LabelTenant, tenant,
	)
	seriesList, err := c.QueryRange(ctx, promQL, now.Add(-window), now, step)
	return sortedMetricSamples(aggregateInstanceSeriesSamples(seriesList, instance)), err
}

func aggregateInstanceSeriesSamples(seriesList []MatrixSeries, instance string) map[int64]*corev1.InstanceMetricSample {
	byTS := make(map[int64]*corev1.InstanceMetricSample)
	for _, series := range seriesList {
		instLabel := series.Metric[metrics.LabelExportedInstance]
		if instLabel == "" {
			instLabel = series.Metric[metrics.LabelInstance]
		}
		if instLabel != instance {
			continue
		}
		metricName := series.Metric[metrics.LabelName]
		customID := series.Metric[metrics.LabelMetricID]
		for _, ptVal := range series.Values {
			sec := ptVal.Timestamp.Unix()
			pt, exists := byTS[sec]
			if !exists {
				pt = &corev1.InstanceMetricSample{Timestamp: ptVal.Timestamp}
				byTS[sec] = pt
			}
			applyInstanceMetricPoint(pt, metricName, customID, ptVal.Value)
		}
	}
	return byTS
}

func applyInstanceMetricPoint(pt *corev1.InstanceMetricSample, metricName, customID string, val float64) {
	switch metricName {
	case metrics.MetricNameInstanceCPUPercent:
		if milli := int64(math.Round(val * 10)); milli > pt.CPUMillicores {
			pt.CPUMillicores = milli
		}
	case metrics.MetricNameInstanceMemoryBytes:
		if mb := int64(math.Round(val)); mb > pt.MemoryBytes {
			pt.MemoryBytes = mb
		}
	case metrics.MetricNameInstanceDiskBytes:
		if db := int64(math.Round(val)); db > pt.StorageBytes {
			pt.StorageBytes = db
		}
	case metrics.MetricNameInstanceNetworkRxBytesPerSec:
		if rx := int64(math.Round(val)); rx > pt.NetworkRxBytesPerSec {
			pt.NetworkRxBytesPerSec = rx
		}
	case metrics.MetricNameInstanceNetworkTxBytesPerSec:
		if tx := int64(math.Round(val)); tx > pt.NetworkTxBytesPerSec {
			pt.NetworkTxBytesPerSec = tx
		}
	case metrics.MetricNameInstanceCustomMetric:
		if customID != "" {
			if pt.CustomMetrics == nil {
				pt.CustomMetrics = make(map[string]float64)
			}
			if prev, has := pt.CustomMetrics[customID]; !has || val > prev {
				pt.CustomMetrics[customID] = val
			}
		}
	}
}

// sortedMetricSamples flattens per-timestamp aggregates into a chronologically ordered slice.
func sortedMetricSamples(byTS map[int64]*corev1.InstanceMetricSample) []corev1.InstanceMetricSample {
	samples := make([]corev1.InstanceMetricSample, 0, len(byTS))
	for _, pt := range byTS {
		samples = append(samples, *pt)
	}
	sort.Slice(samples, func(i, j int) bool { return samples[i].Timestamp.Before(samples[j].Timestamp) })
	return samples
}

// RecordNodeSample implements metrics.SampleRecorder; see RecordInstanceSample.
func (c *promClient) RecordNodeSample(_ context.Context, nodeName string, usage *corev1.NodeUsage) {
	if store := c.getLocalStore(); store != nil {
		store.RecordNodeSample(nodeName, usage, time.Now().UTC())
	}
}

// ForgetNode implements metrics.SampleRecorder; Prometheus series expire via staleness.
func (c *promClient) ForgetNode(context.Context, string) {}

// QueryNodeSamples queries Prometheus TSDB (or the embedded LocalStore when no external
// Prometheus URL is configured) for a compute Node's historical usage over the requested window.
func (c *promClient) QueryNodeSamples(ctx context.Context, nodeName string, window time.Duration) ([]corev1.InstanceMetricSample, error) {
	if !c.hasExternalPrometheus() {
		if store := c.getLocalStore(); store != nil {
			return store.QueryNodeSamples(ctx, nodeName, window)
		}
	}
	window, step := resolveWindowStep(window)
	now := time.Now().UTC()
	promQL := fmt.Sprintf(`{%s=~"%s|%s|%s|%s|%s",%s=%q}`,
		metrics.LabelName, metrics.MetricNameNodeCPUPercent, metrics.MetricNameNodeMemoryBytes,
		metrics.MetricNameNodeDiskBytes, metrics.MetricNameNodeNetworkRxBytesPerSec,
		metrics.MetricNameNodeNetworkTxBytesPerSec, metrics.LabelNode, nodeName,
	)
	seriesList, err := c.QueryRange(ctx, promQL, now.Add(-window), now, step)
	return sortedMetricSamples(aggregateNodeSeriesSamples(seriesList)), err
}

func aggregateNodeSeriesSamples(seriesList []MatrixSeries) map[int64]*corev1.InstanceMetricSample {
	byTS := make(map[int64]*corev1.InstanceMetricSample)
	for _, series := range seriesList {
		metricName := series.Metric[metrics.LabelName]
		for _, ptVal := range series.Values {
			sec := ptVal.Timestamp.Unix()
			pt, exists := byTS[sec]
			if !exists {
				pt = &corev1.InstanceMetricSample{Timestamp: ptVal.Timestamp}
				byTS[sec] = pt
			}
			applyNodeMetricPoint(pt, metricName, ptVal.Value)
		}
	}
	return byTS
}

func applyNodeMetricPoint(pt *corev1.InstanceMetricSample, metricName string, val float64) {
	switch metricName {
	case metrics.MetricNameNodeCPUPercent:
		if milli := int64(math.Round(val * 10)); milli > pt.CPUMillicores {
			pt.CPUMillicores = milli
		}
	case metrics.MetricNameNodeMemoryBytes:
		if mb := int64(math.Round(val)); mb > pt.MemoryBytes {
			pt.MemoryBytes = mb
		}
	case metrics.MetricNameNodeDiskBytes:
		if db := int64(math.Round(val)); db > pt.StorageBytes {
			pt.StorageBytes = db
		}
	case metrics.MetricNameNodeNetworkRxBytesPerSec:
		if rx := int64(math.Round(val)); rx > pt.NetworkRxBytesPerSec {
			pt.NetworkRxBytesPerSec = rx
		}
	case metrics.MetricNameNodeNetworkTxBytesPerSec:
		if tx := int64(math.Round(val)); tx > pt.NetworkTxBytesPerSec {
			pt.NetworkTxBytesPerSec = tx
		}
	}
}
