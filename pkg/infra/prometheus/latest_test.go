package prometheus

import (
	"testing"
	"time"

	corev1 "github.com/smartcat999/game-panel-cloud/pkg/apis/core/v1"
)

func TestMergeLatestSample(t *testing.T) {
	t0 := time.Date(2026, 12, 11, 12, 0, 0, 0, time.UTC)
	history := []corev1.InstanceMetricSample{{Timestamp: t0, CPUMillicores: 1}, {Timestamp: t0.Add(10 * time.Second), CPUMillicores: 2}}
	cases := []struct {
		name    string
		history []corev1.InstanceMetricSample
		latest  *corev1.InstanceMetricSample
		wantLen int
		wantCPU int64
	}{
		{"nil history and nil latest yields empty non-nil slice", nil, nil, 0, 0},
		{"empty history always receives latest", nil, &corev1.InstanceMetricSample{Timestamp: t0.Add(-time.Hour), CPUMillicores: 9}, 1, 9},
		{"newer latest is appended", history, &corev1.InstanceMetricSample{Timestamp: t0.Add(15 * time.Second), CPUMillicores: 3}, 3, 3},
		{"equal timestamp is skipped", history, &corev1.InstanceMetricSample{Timestamp: t0.Add(10 * time.Second), CPUMillicores: 7}, 2, 2},
		{"older latest is skipped", history, &corev1.InstanceMetricSample{Timestamp: t0, CPUMillicores: 7}, 2, 2},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			in := append([]corev1.InstanceMetricSample(nil), tc.history...)
			got := MergeLatestSample(in, tc.latest)
			if got == nil || len(got) != tc.wantLen {
				t.Fatalf("expected %d non-nil samples, got %#v", tc.wantLen, got)
			}
			if tc.wantLen > 0 && got[len(got)-1].CPUMillicores != tc.wantCPU {
				t.Fatalf("expected last CPU %d, got %d", tc.wantCPU, got[len(got)-1].CPUMillicores)
			}
		})
	}
}

func TestUsageSampleConversion(t *testing.T) {
	if InstanceUsageSample(nil, nil) != nil || NodeUsageSample(nil, nil) != nil {
		t.Fatal("nil usage must convert to nil sample")
	}
	observed := time.Date(2026, 12, 11, 12, 0, 0, 0, time.FixedZone("CST", 8*3600))
	s := InstanceUsageSample(&corev1.InstanceUsage{
		CPUMillicores: 120,
		CustomMetrics: []corev1.InstanceCustomMetric{{ID: "players", Value: 4}},
	}, &observed)
	if !s.Timestamp.Equal(observed) || s.Timestamp.Location() != time.UTC {
		t.Fatalf("expected observedAt in UTC, got %v", s.Timestamp)
	}
	if s.CPUMillicores != 120 || s.CustomMetrics["players"] != 4 {
		t.Fatalf("unexpected instance sample: %#v", s)
	}
	before := time.Now().UTC()
	n := NodeUsageSample(&corev1.NodeUsage{MemoryBytes: 42}, nil)
	if n.MemoryBytes != 42 || n.Timestamp.Before(before) {
		t.Fatalf("expected node sample stamped now with memory 42, got %#v", n)
	}
}
