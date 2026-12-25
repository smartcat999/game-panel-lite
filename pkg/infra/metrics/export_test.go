package metrics

import (
	"context"
	"testing"

	"github.com/prometheus/client_golang/prometheus"
	dto "github.com/prometheus/client_model/go"

	corev1 "github.com/smartcat999/game-panel-cloud/pkg/apis/core/v1"
)

func countSeries(c prometheus.Collector) int {
	ch := make(chan prometheus.Metric, 1024)
	c.Collect(ch)
	close(ch)
	return len(ch)
}

func gaugeValue(t *testing.T, g prometheus.Gauge) float64 {
	t.Helper()
	var m dto.Metric
	if err := g.Write(&m); err != nil {
		t.Fatalf("read gauge: %v", err)
	}
	return m.GetGauge().GetValue()
}

type fakeRecorder struct {
	instanceRecords, instanceForgets, nodeRecords, nodeForgets int
}

func (f *fakeRecorder) RecordInstanceSample(context.Context, string, string, *corev1.InstanceUsage) {
	f.instanceRecords++
}
func (f *fakeRecorder) ForgetInstance(context.Context, string, string) { f.instanceForgets++ }
func (f *fakeRecorder) RecordNodeSample(context.Context, string, *corev1.NodeUsage) {
	f.nodeRecords++
}
func (f *fakeRecorder) ForgetNode(context.Context, string) { f.nodeForgets++ }
func (f *fakeRecorder) RecordLatestGatewaySample(context.Context, string, *corev1.GatewayRuntimeSummary) {
}
func (f *fakeRecorder) InvalidateGateway(context.Context, string) {}

func withFakeRecorder(t *testing.T) *fakeRecorder {
	t.Helper()
	prev := currentRecorder()
	rec := &fakeRecorder{}
	RegisterSampleRecorder(rec)
	t.Cleanup(func() { RegisterSampleRecorder(prev) })
	return rec
}

func TestExportNodePrometheusNeverRecordsSamples(t *testing.T) {
	rec := withFakeRecorder(t)
	ExportNodePrometheus("node-export-only", &corev1.NodeUsage{CPUMillicores: 500, MemoryBytes: 1 << 20})
	if rec.nodeRecords != 0 {
		t.Fatalf("node-agent gauge export must not reach the control-plane recorder, got %d records", rec.nodeRecords)
	}
	if got := gaugeValue(t, NodeCPUPercent.WithLabelValues("node-export-only")); got != 50 {
		t.Fatalf("expected node CPU gauge 50%%, got %v", got)
	}
	NodeCPUPercent.DeleteLabelValues("node-export-only")
	NodeMemoryBytes.DeleteLabelValues("node-export-only")
	NodeDiskBytes.DeleteLabelValues("node-export-only")
	NodeNetworkRxBytesPerSec.DeleteLabelValues("node-export-only")
	NodeNetworkTxBytesPerSec.DeleteLabelValues("node-export-only")
}

func TestRecordNodeSampleNeverWritesGauges(t *testing.T) {
	rec := withFakeRecorder(t)
	before := countSeries(NodeCPUPercent)
	RecordNodeSample(context.Background(), "node-record-only", &corev1.NodeUsage{CPUMillicores: 500})
	ForgetNodeSamples(context.Background(), "node-record-only")
	if rec.nodeRecords != 1 || rec.nodeForgets != 1 {
		t.Fatalf("expected 1 record and 1 forget, got %+v", rec)
	}
	if after := countSeries(NodeCPUPercent); after != before {
		t.Fatalf("control-plane sample recording must not create node gauges: before=%d after=%d", before, after)
	}
}

func TestRecordInstanceSampleNeverWritesGauges(t *testing.T) {
	rec := withFakeRecorder(t)
	before := countSeries(InstanceCPUPercent)
	RecordInstanceSample(context.Background(), "t1", "i1", &corev1.InstanceUsage{CPUMillicores: 250})
	ForgetInstanceSamples(context.Background(), "t1", "i1")
	if rec.instanceRecords != 1 || rec.instanceForgets != 1 {
		t.Fatalf("expected 1 record and 1 forget, got %+v", rec)
	}
	if after := countSeries(InstanceCPUPercent); after != before {
		t.Fatalf("control-plane sample recording must not create instance gauges: before=%d after=%d", before, after)
	}
}

func TestRecordSampleIgnoresIncompleteInput(t *testing.T) {
	rec := withFakeRecorder(t)
	RecordInstanceSample(context.Background(), "", "i1", &corev1.InstanceUsage{})
	RecordInstanceSample(context.Background(), "t1", "i1", nil)
	RecordNodeSample(context.Background(), "", &corev1.NodeUsage{})
	RecordNodeSample(context.Background(), "n1", nil)
	ForgetInstanceSamples(context.Background(), "t1", "")
	ForgetNodeSamples(context.Background(), "")
	if *rec != (fakeRecorder{}) {
		t.Fatalf("incomplete input must not reach the recorder, got %+v", rec)
	}
}
