package prometheus

import (
	"context"
	"errors"
	"math"
	"strings"
	"sync"
	"time"

	"github.com/nakabonne/tstorage"

	corev1 "github.com/smartcat999/game-panel-cloud/pkg/apis/core/v1"
	"github.com/smartcat999/game-panel-cloud/pkg/infra/metrics"
)

const (
	defaultLocalMetricsRetention = 7 * 24 * time.Hour
	localMetricsPartitionWindow  = time.Hour
)

// LocalStore persists and queries node/instance metrics locally via embedded tstorage TSDB
// when no external Prometheus server is configured.
type LocalStore struct {
	storage   tstorage.Storage
	mu        sync.RWMutex
	closed    bool
	customIDs map[string]map[string]struct{}
}

// NewLocalStore opens an embedded tstorage TSDB. When dataPath is empty, storage is in-memory only.
func NewLocalStore(dataPath string, retention time.Duration) (*LocalStore, error) {
	if retention <= 0 {
		retention = defaultLocalMetricsRetention
	}
	opts := []tstorage.Option{
		tstorage.WithTimestampPrecision(tstorage.Seconds),
		tstorage.WithPartitionDuration(localMetricsPartitionWindow),
		tstorage.WithRetention(retention),
	}
	if dir := strings.TrimSpace(dataPath); dir != "" {
		opts = append(opts, tstorage.WithDataPath(dir))
	}
	st, err := tstorage.NewStorage(opts...)
	if err != nil {
		return nil, err
	}
	return &LocalStore{
		storage:   st,
		customIDs: make(map[string]map[string]struct{}),
	}, nil
}

// EnableLocalStorage attaches a local tstorage backend to the default metrics client.
// Call the returned close function on process shutdown to flush pending partitions to disk.
func EnableLocalStorage(dataPath string, retention time.Duration) (func() error, error) {
	store, err := NewLocalStore(dataPath, retention)
	if err != nil {
		return nil, err
	}
	SetDefaultLocalStore(store)
	return func() error {
		SetDefaultLocalStore(nil)
		return store.Close()
	}, nil
}

// Close flushes pending writes and shuts down the embedded TSDB.
func (s *LocalStore) Close() error {
	s.mu.Lock()
	if s.closed {
		s.mu.Unlock()
		return nil
	}
	s.closed = true
	st := s.storage
	s.mu.Unlock()
	if st == nil {
		return nil
	}
	return st.Close()
}

func (s *LocalStore) RecordInstanceSample(tenant, instance string, usage *corev1.InstanceUsage, ts time.Time) {
	if s == nil || usage == nil || tenant == "" || instance == "" {
		return
	}
	sec := sampleUnixSeconds(ts)
	labels := instanceLabels(tenant, instance)
	rows := []tstorage.Row{
		{Metric: metrics.MetricNameInstanceCPUPercent, Labels: labels, DataPoint: tstorage.DataPoint{Timestamp: sec, Value: float64(usage.CPUMillicores) / 10.0}},
		{Metric: metrics.MetricNameInstanceMemoryBytes, Labels: labels, DataPoint: tstorage.DataPoint{Timestamp: sec, Value: float64(usage.MemoryBytes)}},
		{Metric: metrics.MetricNameInstanceDiskBytes, Labels: labels, DataPoint: tstorage.DataPoint{Timestamp: sec, Value: float64(usage.StorageBytes)}},
		{Metric: metrics.MetricNameInstanceNetworkRxBytesPerSec, Labels: labels, DataPoint: tstorage.DataPoint{Timestamp: sec, Value: float64(usage.NetworkRxBytesPerSec)}},
		{Metric: metrics.MetricNameInstanceNetworkTxBytesPerSec, Labels: labels, DataPoint: tstorage.DataPoint{Timestamp: sec, Value: float64(usage.NetworkTxBytesPerSec)}},
	}
	rows = append(rows, s.buildCustomMetricRows(tenant, instance, usage.CustomMetrics, sec)...)
	s.insertRows(rows)
}

func (s *LocalStore) buildCustomMetricRows(tenant, instance string, items []corev1.InstanceCustomMetric, sec int64) []tstorage.Row {
	if len(items) == 0 {
		return nil
	}
	key := tenant + "/" + instance
	rows := make([]tstorage.Row, 0, len(items))
	s.mu.Lock()
	ids := s.customIDs[key]
	if ids == nil {
		ids = make(map[string]struct{}, len(items))
		s.customIDs[key] = ids
	}
	for _, cm := range items {
		if cm.ID == "" || math.IsNaN(cm.Value) || math.IsInf(cm.Value, 0) {
			continue
		}
		ids[cm.ID] = struct{}{}
		rows = append(rows, tstorage.Row{
			Metric: metrics.MetricNameInstanceCustomMetric,
			Labels: append(instanceLabels(tenant, instance), tstorage.Label{Name: metrics.LabelMetricID, Value: cm.ID}),
			DataPoint: tstorage.DataPoint{
				Timestamp: sec,
				Value:     cm.Value,
			},
		})
	}
	s.mu.Unlock()
	return rows
}

func (s *LocalStore) ForgetInstance(tenant, instance string) {
	if s == nil {
		return
	}
	s.mu.Lock()
	delete(s.customIDs, tenant+"/"+instance)
	s.mu.Unlock()
}

func (s *LocalStore) RecordNodeSample(nodeName string, usage *corev1.NodeUsage, ts time.Time) {
	if s == nil || usage == nil || nodeName == "" {
		return
	}
	sec := sampleUnixSeconds(ts)
	labels := nodeLabels(nodeName)
	s.insertRows([]tstorage.Row{
		{Metric: metrics.MetricNameNodeCPUPercent, Labels: labels, DataPoint: tstorage.DataPoint{Timestamp: sec, Value: float64(usage.CPUMillicores) / 10.0}},
		{Metric: metrics.MetricNameNodeMemoryBytes, Labels: labels, DataPoint: tstorage.DataPoint{Timestamp: sec, Value: float64(usage.MemoryBytes)}},
		{Metric: metrics.MetricNameNodeDiskBytes, Labels: labels, DataPoint: tstorage.DataPoint{Timestamp: sec, Value: float64(usage.StorageBytes)}},
		{Metric: metrics.MetricNameNodeNetworkRxBytesPerSec, Labels: labels, DataPoint: tstorage.DataPoint{Timestamp: sec, Value: float64(usage.NetworkRxBytesPerSec)}},
		{Metric: metrics.MetricNameNodeNetworkTxBytesPerSec, Labels: labels, DataPoint: tstorage.DataPoint{Timestamp: sec, Value: float64(usage.NetworkTxBytesPerSec)}},
	})
}

func (s *LocalStore) QueryInstanceSamples(_ context.Context, tenant, instance string, window time.Duration) ([]corev1.InstanceMetricSample, error) {
	if s == nil || tenant == "" || instance == "" {
		return nil, nil
	}
	window, step := resolveWindowStep(window)
	now := time.Now().UTC()
	startSec, endSec := now.Add(-window).Unix(), now.Unix()+1
	stepSec := max(int64(step.Seconds()), 1)
	labels := instanceLabels(tenant, instance)
	byTS := make(map[int64]*corev1.InstanceMetricSample)
	for _, metricName := range instanceMetricNames() {
		pts, err := s.selectPoints(metricName, labels, startSec, endSec)
		if err != nil {
			return nil, err
		}
		mergeInstancePoints(byTS, metricName, "", pts, stepSec)
	}
	for _, customID := range s.knownCustomIDs(tenant, instance) {
		cLabels := append(instanceLabels(tenant, instance), tstorage.Label{Name: metrics.LabelMetricID, Value: customID})
		pts, err := s.selectPoints(metrics.MetricNameInstanceCustomMetric, cLabels, startSec, endSec)
		if err != nil {
			return nil, err
		}
		mergeInstancePoints(byTS, metrics.MetricNameInstanceCustomMetric, customID, pts, stepSec)
	}
	return sortedMetricSamples(byTS), nil
}

func (s *LocalStore) QueryNodeSamples(_ context.Context, nodeName string, window time.Duration) ([]corev1.InstanceMetricSample, error) {
	if s == nil || nodeName == "" {
		return nil, nil
	}
	window, step := resolveWindowStep(window)
	now := time.Now().UTC()
	startSec, endSec := now.Add(-window).Unix(), now.Unix()+1
	stepSec := max(int64(step.Seconds()), 1)
	labels := nodeLabels(nodeName)
	byTS := make(map[int64]*corev1.InstanceMetricSample)
	for _, metricName := range nodeMetricNames() {
		pts, err := s.selectPoints(metricName, labels, startSec, endSec)
		if err != nil {
			return nil, err
		}
		mergeNodePoints(byTS, metricName, pts, stepSec)
	}
	return sortedMetricSamples(byTS), nil
}

func (s *LocalStore) insertRows(rows []tstorage.Row) {
	if len(rows) == 0 {
		return
	}
	s.mu.RLock()
	defer s.mu.RUnlock()
	if s.closed || s.storage == nil {
		return
	}
	_ = s.storage.InsertRows(rows)
}

func (s *LocalStore) selectPoints(metricName string, labels []tstorage.Label, start, end int64) ([]*tstorage.DataPoint, error) {
	s.mu.RLock()
	defer s.mu.RUnlock()
	if s.closed || s.storage == nil {
		return nil, nil
	}
	pts, err := s.storage.Select(metricName, labels, start, end)
	if errors.Is(err, tstorage.ErrNoDataPoints) {
		return nil, nil
	}
	return pts, err
}

func (s *LocalStore) knownCustomIDs(tenant, instance string) []string {
	s.mu.RLock()
	defer s.mu.RUnlock()
	ids := s.customIDs[tenant+"/"+instance]
	out := make([]string, 0, len(ids))
	for id := range ids {
		out = append(out, id)
	}
	return out
}

func mergeInstancePoints(byTS map[int64]*corev1.InstanceMetricSample, metricName, customID string, pts []*tstorage.DataPoint, stepSec int64) {
	for _, p := range pts {
		bucket := (p.Timestamp / stepSec) * stepSec
		pt, ok := byTS[bucket]
		if !ok {
			pt = &corev1.InstanceMetricSample{Timestamp: time.Unix(bucket, 0).UTC()}
			byTS[bucket] = pt
		}
		applyInstanceMetricPoint(pt, metricName, customID, p.Value)
	}
}

func mergeNodePoints(byTS map[int64]*corev1.InstanceMetricSample, metricName string, pts []*tstorage.DataPoint, stepSec int64) {
	for _, p := range pts {
		bucket := (p.Timestamp / stepSec) * stepSec
		pt, ok := byTS[bucket]
		if !ok {
			pt = &corev1.InstanceMetricSample{Timestamp: time.Unix(bucket, 0).UTC()}
			byTS[bucket] = pt
		}
		applyNodeMetricPoint(pt, metricName, p.Value)
	}
}

func instanceLabels(tenant, instance string) []tstorage.Label {
	return []tstorage.Label{
		{Name: metrics.LabelTenant, Value: tenant},
		{Name: metrics.LabelInstance, Value: instance},
	}
}

func nodeLabels(nodeName string) []tstorage.Label {
	return []tstorage.Label{{Name: metrics.LabelNode, Value: nodeName}}
}

func instanceMetricNames() []string {
	return []string{
		metrics.MetricNameInstanceCPUPercent,
		metrics.MetricNameInstanceMemoryBytes,
		metrics.MetricNameInstanceDiskBytes,
		metrics.MetricNameInstanceNetworkRxBytesPerSec,
		metrics.MetricNameInstanceNetworkTxBytesPerSec,
	}
}

func nodeMetricNames() []string {
	return []string{
		metrics.MetricNameNodeCPUPercent,
		metrics.MetricNameNodeMemoryBytes,
		metrics.MetricNameNodeDiskBytes,
		metrics.MetricNameNodeNetworkRxBytesPerSec,
		metrics.MetricNameNodeNetworkTxBytesPerSec,
	}
}

func sampleUnixSeconds(ts time.Time) int64 {
	if ts.IsZero() {
		return time.Now().UTC().Unix()
	}
	return ts.UTC().Unix()
}
