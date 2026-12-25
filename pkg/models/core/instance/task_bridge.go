package instance

import (
	"context"
	"errors"
	"strings"
	"time"

	corev1 "github.com/smartcat999/game-panel-cloud/pkg/apis/core/v1"
	metav1 "github.com/smartcat999/game-panel-cloud/pkg/apis/meta/v1"
	"github.com/smartcat999/game-panel-cloud/pkg/infra/db"
	"github.com/smartcat999/game-panel-cloud/pkg/infra/mq"
	taskdb "github.com/smartcat999/game-panel-cloud/pkg/repo/core/task"
)

// ErrTaskCancelled signals that an active core Task received a declarative cancellation request.
var ErrTaskCancelled = errors.New("core task cancelled")

const coreTaskCancelPollInterval = 1 * time.Second

func (o *operator) ensureInstanceTask(ctx context.Context, inst *corev1.Instance, taskID string, kind corev1.TaskType, subTarget, msg string) {
	if o == nil || o.taskDB == nil || inst == nil || strings.TrimSpace(taskID) == "" {
		return
	}
	taskObj := &corev1.Task{
		Metadata: metav1.ObjectMeta{
			Tenant: inst.Metadata.Tenant,
			Name:   strings.TrimSpace(taskID),
			Labels: map[string]string{corev1.LabelTaskInstanceUID: inst.Metadata.UID},
		},
		Spec: corev1.TaskSpec{
			Kind:  kind,
			State: corev1.TaskStateActive,
			TargetRef: corev1.TaskTargetRef{
				Kind:      "Instance",
				Tenant:    inst.Metadata.Tenant,
				Name:      inst.Metadata.Name,
				SubTarget: subTarget,
			},
		},
		Status: corev1.TaskStatus{
			Phase:   corev1.TaskPhasePending,
			Message: msg,
		},
	}
	created, err := o.taskDB.Create(ctx, taskObj)
	if err != nil && !errors.Is(err, db.ErrAlreadyExists) {
		return
	}
	if created != nil {
		o.publishCoreTaskEvent(ctx, mq.EventCreated, created)
	}
}

func (o *operator) publishCoreTaskEvent(ctx context.Context, evType mq.EventType, t *corev1.Task) {
	if o == nil || o.mq == nil || t == nil {
		return
	}
	ev := mq.NewEvent(evType, corev1.GroupVersion, corev1.KindTask, t.Metadata.Tenant, t.Metadata.Name, t.Metadata.Generation, t.Metadata.ResourceVersion)
	ev.Topic = mq.TopicTask
	_ = o.mq.Publish(ctx, mq.TopicTask, ev)
}

func (o *operator) isCoreTaskCancelled(ctx context.Context, tenant, taskID string) bool {
	return IsTaskCancelled(ctx, o.taskDB, tenant, taskID)
}

// IsTaskCancelled reports whether the core Task has requested or completed cancellation.
func IsTaskCancelled(ctx context.Context, tdb *taskdb.DB, tenant, taskID string) bool {
	if tdb == nil || strings.TrimSpace(taskID) == "" {
		return false
	}
	t, err := tdb.Get(ctx, tenant, taskID)
	if err != nil || t == nil {
		return false
	}
	return t.Spec.State == corev1.TaskStateCancelled ||
		t.Status.Phase == corev1.TaskPhaseCancelling ||
		t.Status.Phase == corev1.TaskPhaseCancelled
}

// StartTaskCancelWatcher polls taskDB and invokes abort(ErrTaskCancelled) when cancellation is requested.
func StartTaskCancelWatcher(ctx context.Context, tdb *taskdb.DB, tenant, taskID string, abort context.CancelCauseFunc) {
	if tdb == nil || abort == nil || strings.TrimSpace(taskID) == "" {
		return
	}
	if IsTaskCancelled(ctx, tdb, tenant, taskID) {
		abort(ErrTaskCancelled)
		return
	}
	go func() {
		ticker := time.NewTicker(coreTaskCancelPollInterval)
		defer ticker.Stop()
		for {
			select {
			case <-ctx.Done():
				return
			case <-ticker.C:
				if IsTaskCancelled(ctx, tdb, tenant, taskID) {
					abort(ErrTaskCancelled)
					return
				}
			}
		}
	}()
}

// UpdateCoreTaskProgress mirrors running progress fields onto core_task_states.
func UpdateCoreTaskProgress(ctx context.Context, tdb *taskdb.DB, bus mq.Interface, tenant, taskID, stage string, pct int32, processed, total, speed int64, msg string) {
	if tdb == nil || strings.TrimSpace(taskID) == "" {
		return
	}
	t, err := tdb.Get(ctx, tenant, taskID)
	if err != nil || t == nil || t.Status.Phase.IsTerminal() {
		return
	}
	now := time.Now().UTC()
	if t.Status.Phase == corev1.TaskPhasePending {
		t.Status.Phase = corev1.TaskPhaseRunning
	}
	if t.Status.StartedAt == nil {
		t.Status.StartedAt = &now
	}
	if stage != "" {
		t.Status.Stage = stage
	}
	if pct >= 0 {
		t.Status.Progress = pct
	}
	if processed >= 0 {
		t.Status.ProcessedBytes = processed
	}
	if total >= 0 {
		t.Status.TotalBytes = total
	}
	t.Status.SpeedBytesPerSec = speed
	if msg != "" {
		t.Status.Message = msg
	}
	if updated, uErr := tdb.UpdateStatus(ctx, t); uErr == nil && updated != nil && bus != nil {
		ev := mq.NewEvent(mq.EventStateChanged, corev1.GroupVersion, corev1.KindTask, updated.Metadata.Tenant, updated.Metadata.Name, updated.Metadata.Generation, updated.Metadata.ResourceVersion)
		ev.Topic = mq.TopicTask
		_ = bus.Publish(ctx, mq.TopicTask, ev)
	}
}

// FinishCoreTask transitions a core Task to Succeeded, Failed, or Cancelled.
func FinishCoreTask(ctx context.Context, tdb *taskdb.DB, bus mq.Interface, tenant, taskID string, phase corev1.TaskPhase, stage, errCode, msg, errDetail string) {
	if tdb == nil || strings.TrimSpace(taskID) == "" {
		return
	}
	wCtx, cancel := context.WithTimeout(context.WithoutCancel(ctx), 5*time.Second)
	defer cancel()
	t, err := tdb.Get(wCtx, tenant, taskID)
	if err != nil || t == nil {
		return
	}
	now := time.Now().UTC()
	t.Status.ObservedGeneration = t.Metadata.Generation
	t.Status.Phase = phase
	t.Status.Stage = stage
	if phase == corev1.TaskPhaseSucceeded {
		t.Status.Progress = 100
	}
	t.Status.SpeedBytesPerSec = 0
	t.Status.FinishedAt = &now
	t.Status.ErrorCode = errCode
	t.Status.Message = msg
	t.Status.ErrorDetail = errDetail
	condStatus, reason := metav1.ConditionTrue, corev1.ConditionReasonTaskSucceeded
	switch phase {
	case corev1.TaskPhaseFailed:
		condStatus, reason = metav1.ConditionFalse, corev1.ConditionReasonTaskFailed
	case corev1.TaskPhaseCancelled:
		condStatus, reason = metav1.ConditionFalse, corev1.ConditionReasonTaskCancelled
	}
	t.Status.Conditions = []metav1.Condition{{
		Type: metav1.ConditionTypeReady, Status: condStatus, Reason: reason, Message: msg, LastTransitionTime: now,
	}}
	if updated, uErr := tdb.UpdateStatus(wCtx, t); uErr == nil && updated != nil && bus != nil {
		ev := mq.NewEvent(mq.EventStateChanged, corev1.GroupVersion, corev1.KindTask, updated.Metadata.Tenant, updated.Metadata.Name, updated.Metadata.Generation, updated.Metadata.ResourceVersion)
		ev.Topic = mq.TopicTask
		_ = bus.Publish(wCtx, mq.TopicTask, ev)
	}
}
