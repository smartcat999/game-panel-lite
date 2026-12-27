package log

import (
	"testing"
)

func TestRecentRingCapturesStructuredFieldsAndEvictsOldest(t *testing.T) {
	t.Cleanup(func() {
		ringMu.Lock()
		ringBuf = nil
		ringMu.Unlock()
		rebuildLoggerWithRing()
	})
	EnableRecentBuffer(3)
	Info("msg-1", "gateway", "region-gz", "port", 18443)
	Warn("msg-2", "peer", "host-1")
	Error("msg-3", "err", "timeout")
	Info("msg-4", "gateway", "region-gz")

	recs := RecentRecords()
	if len(recs) != 3 {
		t.Fatalf("expected 3 buffered records, got %d", len(recs))
	}
	if recs[0].Message != "msg-2" || recs[0].Level != "WARN" || recs[0].Fields["peer"] != "host-1" {
		t.Fatalf("unexpected first record: %+v", recs[0])
	}
	if recs[1].Message != "msg-3" || recs[1].Level != "ERROR" || recs[1].Fields["err"] != "timeout" {
		t.Fatalf("unexpected second record: %+v", recs[1])
	}
	if recs[2].Message != "msg-4" || recs[2].Level != "INFO" || recs[2].Fields["gateway"] != "region-gz" {
		t.Fatalf("unexpected third record: %+v", recs[2])
	}
}
