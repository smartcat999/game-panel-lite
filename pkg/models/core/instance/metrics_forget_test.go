package instance

import (
	"context"
	"errors"
	"testing"

	corev1 "github.com/smartcat999/game-panel-cloud/pkg/apis/core/v1"
	"github.com/smartcat999/game-panel-cloud/pkg/infra/metrics"
	promclient "github.com/smartcat999/game-panel-cloud/pkg/infra/prometheus"
)

type forgetRecorder struct{ forgotten []string }

func (f *forgetRecorder) RecordInstanceSample(context.Context, string, string, *corev1.InstanceUsage) {
}
func (f *forgetRecorder) ForgetInstance(_ context.Context, tenant, name string) {
	f.forgotten = append(f.forgotten, tenant+"/"+name)
}
func (f *forgetRecorder) RecordNodeSample(context.Context, string, *corev1.NodeUsage) {}
func (f *forgetRecorder) ForgetNode(context.Context, string)                          {}
func (f *forgetRecorder) RecordLatestGatewaySample(context.Context, string, *corev1.GatewayRuntimeSummary) {
}
func (f *forgetRecorder) InvalidateGateway(context.Context, string) {}

func TestForgetDeletedInstanceSamplesOnlyAfterPhysicalDelete(t *testing.T) {
	rec := &forgetRecorder{}
	metrics.RegisterSampleRecorder(rec)
	t.Cleanup(func() { metrics.RegisterSampleRecorder(promclient.DefaultClient()) })

	failed := errors.New("conflict")
	if err := forgetDeletedInstanceSamples(context.Background(), "t1", "keep", failed); !errors.Is(err, failed) {
		t.Fatalf("expected delete error to propagate, got %v", err)
	}
	if err := forgetDeletedInstanceSamples(context.Background(), "t1", "gone", nil); err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if len(rec.forgotten) != 1 || rec.forgotten[0] != "t1/gone" {
		t.Fatalf("expected only the physically deleted instance to be forgotten, got %v", rec.forgotten)
	}
}
