package instance

import (
	"context"
	"testing"
	"time"

	corev1 "github.com/smartcat999/game-panel-cloud/pkg/apis/core/v1"
)

func TestScheduleOccurrenceManualTrigger(t *testing.T) {
	now := time.Now().UTC()
	triggered := now.Add(-5 * time.Second)
	inst := &corev1.Instance{
		Status: corev1.InstanceStatus{
			ScheduleStatuses: []corev1.InstanceScheduleStatus{
				{ID: "s1", LastResult: corev1.ScheduleResultSucceeded},
			},
		},
	}
	sched := corev1.InstanceSchedule{
		ID:              "s1",
		Enabled:         false,
		Action:          corev1.ScheduleActionCommand,
		ManualTriggerAt: &triggered,
	}
	due, ok := scheduleOccurrence(inst, sched, now)
	if !ok || !due.Equal(triggered) {
		t.Fatalf("expected manual trigger due=%v ok=true, got due=%v ok=%v", triggered, due, ok)
	}

	inst.Status.ScheduleStatuses[0].ScheduledFor = &triggered
	inst.Status.ScheduleStatuses[0].LastRunAt = &now
	if _, ok := scheduleOccurrence(inst, sched, now); ok {
		t.Fatalf("expected already-executed manualTriggerAt not to trigger again")
	}
}

func TestScheduleOccurrenceCreatedAtPreventsRetroactiveRun(t *testing.T) {
	now := time.Date(2026, 12, 27, 6, 54, 14, 0, time.UTC)
	started := now.Add(-2*time.Hour - 25*time.Minute)
	created := now.Add(-10 * time.Second)
	inst := &corev1.Instance{
		Status: corev1.InstanceStatus{StartedAt: &started},
	}
	sched := corev1.InstanceSchedule{
		ID:              "s-new",
		Enabled:         true,
		Action:          corev1.ScheduleActionCommand,
		IntervalMinutes: 60,
		CreatedAt:       &created,
	}
	if due, ok := scheduleOccurrence(inst, sched, now); ok {
		t.Fatalf("newly created interval schedule must wait for first interval, got due=%v", due)
	}
	afterOneHour := created.Add(60*time.Minute + 5*time.Second)
	due, ok := scheduleOccurrence(inst, sched, afterOneHour)
	if !ok || !due.Equal(created.Add(60*time.Minute)) {
		t.Fatalf("expected due=%v ok=true after 1h, got due=%v ok=%v", created.Add(60*time.Minute), due, ok)
	}
}

func TestScheduleClaimTTLAndTaskID(t *testing.T) {
	inst := &corev1.Instance{
		Spec: corev1.InstanceSpec{
			Schedules: []corev1.InstanceSchedule{
				{ID: "bak", Action: corev1.ScheduleActionBackup},
				{ID: "cmd", Action: corev1.ScheduleActionCommand},
			},
		},
	}
	if ttl := scheduleClaimTTL(inst, "bak"); ttl != 11*time.Minute {
		t.Fatalf("expected 11m TTL for backup schedule, got %v", ttl)
	}
	if ttl := scheduleClaimTTL(inst, "cmd"); ttl != scheduleUnknownAfter {
		t.Fatalf("expected %v TTL for command schedule, got %v", scheduleUnknownAfter, ttl)
	}
	if got := scheduleTaskID("run-1"); got != "sched-run-1" {
		t.Fatalf("expected sched-run-1, got %q", got)
	}
	if got := scheduleTaskID("sched-run-2"); got != "sched-run-2" {
		t.Fatalf("expected sched-run-2 unchanged, got %q", got)
	}
}

func TestScheduleBackupOutcomeSaveConfirmation(t *testing.T) {
	ctx := context.Background()
	resOK, outOK, err := scheduleBackupOutcome(ctx, nil, "u1", "t1", corev1.InstanceBackupRecord{
		Phase: corev1.BackupPhaseCompleted, SizeBytes: 128,
		SaveConfirmation: &corev1.InstanceBackupSaveConfirmation{Status: corev1.BackupSaveConfirmationConfirmed},
	})
	if err != nil || resOK != corev1.ScheduleResultSucceeded || outOK != "已完成定时归档备份" {
		t.Fatalf("confirmed outcome = (%q, %q, %v)", resOK, outOK, err)
	}
	resWarn, outWarn, err := scheduleBackupOutcome(ctx, nil, "u1", "t1", corev1.InstanceBackupRecord{
		Phase: corev1.BackupPhaseCompleted, SizeBytes: 128,
		SaveConfirmation: &corev1.InstanceBackupSaveConfirmation{Status: corev1.BackupSaveConfirmationUnconfirmed, Warning: "洞穴分片等待落盘确认超时"},
	})
	if err != nil || resWarn != corev1.ScheduleResultWarning || outWarn != "已归档，存档未确认：洞穴分片等待落盘确认超时" {
		t.Fatalf("warning outcome = (%q, %q, %v)", resWarn, outWarn, err)
	}
}
