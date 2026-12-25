package prometheus

import (
	"context"
	"testing"
	"time"

	corev1 "github.com/smartcat999/game-panel-cloud/pkg/apis/core/v1"
	"github.com/smartcat999/game-panel-cloud/pkg/config"
)

func TestLocalStoreRecordQueryAndDiskPersistence(t *testing.T) {
	ctx := context.Background()
	dataDir := t.TempDir()
	origCfg := config.Get()
	cfgCopy := *origCfg
	cfgCopy.Observability.PrometheusURL = ""
	config.Set(&cfgCopy)
	t.Cleanup(func() { config.Set(origCfg) })

	store, err := NewLocalStore(dataDir, 24*time.Hour)
	if err != nil {
		t.Fatalf("new local store: %v", err)
	}
	cli := NewClient(WithLocalStore(store))
	cli.RecordInstanceSample(ctx, "default", "palworld-1", &corev1.InstanceUsage{
		CPUMillicores:        1250,
		MemoryBytes:          2 << 30,
		StorageBytes:         10 << 30,
		NetworkRxBytesPerSec: 4096,
		NetworkTxBytesPerSec: 8192,
		CustomMetrics:        []corev1.InstanceCustomMetric{{ID: "players", Value: 7}},
	})
	cli.RecordNodeSample(ctx, "local", &corev1.NodeUsage{
		CPUMillicores: 2400,
		MemoryBytes:   4 << 30,
		StorageBytes:  50 << 30,
	})
	assertLocalSamples(t, ctx, cli, true)
	if err := store.Close(); err != nil {
		t.Fatalf("close local store: %v", err)
	}

	reopened, err := NewLocalStore(dataDir, 24*time.Hour)
	if err != nil {
		t.Fatalf("reopen local store: %v", err)
	}
	defer func() { _ = reopened.Close() }()
	assertLocalSamples(t, ctx, NewClient(WithLocalStore(reopened)), false)
}

func assertLocalSamples(t *testing.T, ctx context.Context, cli Client, checkCustom bool) {
	t.Helper()
	instSamples, err := cli.QueryInstanceSamples(ctx, "default", "palworld-1", time.Hour)
	if err != nil || len(instSamples) == 0 {
		t.Fatalf("expected instance samples, got len=%d err=%v", len(instSamples), err)
	}
	last := instSamples[len(instSamples)-1]
	if last.CPUMillicores != 1250 || last.MemoryBytes != 2<<30 || last.NetworkTxBytesPerSec != 8192 {
		t.Fatalf("unexpected instance sample: %+v", last)
	}
	if checkCustom && last.CustomMetrics["players"] != 7 {
		t.Fatalf("expected players=7, got %+v", last.CustomMetrics)
	}
	nodeSamples, err := cli.QueryNodeSamples(ctx, "local", time.Hour)
	if err != nil || len(nodeSamples) == 0 {
		t.Fatalf("expected node samples, got len=%d err=%v", len(nodeSamples), err)
	}
	if nodeSamples[len(nodeSamples)-1].CPUMillicores != 2400 {
		t.Fatalf("unexpected node sample: %+v", nodeSamples[len(nodeSamples)-1])
	}
	empty, err := cli.QueryInstanceSamples(ctx, "default", "nonexistent", time.Hour)
	if err != nil || len(empty) != 0 {
		t.Fatalf("expected empty samples without error, got len=%d err=%v", len(empty), err)
	}
}
