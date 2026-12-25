package registryworker

import (
	"context"
	"time"

	metav1 "github.com/smartcat999/game-panel-cloud/pkg/apis/meta/v1"
	registryv1 "github.com/smartcat999/game-panel-cloud/pkg/apis/registry/v1"
	"github.com/smartcat999/game-panel-cloud/pkg/infra/log"
	"github.com/smartcat999/game-panel-cloud/pkg/registryworker/driver"
)

const defaultCancelPollInterval = 1500 * time.Millisecond

func (w *Worker) cancelPollInterval() time.Duration {
	if w.cancelPoll > 0 {
		return w.cancelPoll
	}
	return defaultCancelPollInterval
}

func (w *Worker) ensureSyncTask(ctx context.Context, art *registryv1.Artifact) (*registryv1.Task, bool) {
	if w.cli == nil || art == nil {
		return nil, false
	}
	var taskObj *registryv1.Task
	if id := art.Status.ActiveTaskID; id != "" {
		if fetched, err := w.cli.RegistryV1().Tasks().Get(ctx, id); err == nil && fetched != nil {
			if fetched.Spec.State == registryv1.TaskStateCancelled || fetched.Status.Phase.IsTerminal() {
				return fetched, true
			}
			taskObj = fetched
		}
	}
	if taskObj == nil {
		created, err := w.cli.RegistryV1().Tasks().Create(ctx, &registryv1.Task{
			Spec: registryv1.TaskSpec{
				Kind:  registryv1.TaskKindArtifactSync,
				State: registryv1.TaskStateActive,
				TargetRef: registryv1.TaskTargetRef{
					Kind: registryv1.KindArtifact, Name: art.Metadata.Name,
					Repository: art.Spec.Repository, Package: art.Spec.Package, Version: art.Spec.Version,
				},
			},
		})
		if err != nil || created == nil {
			return nil, false
		}
		taskObj = created
		art.Status.ActiveTaskID = taskObj.Metadata.Name
		art.Status.LatestTaskID = taskObj.Metadata.Name
	}
	return w.markTaskRunning(ctx, taskObj), false
}

func (w *Worker) markTaskRunning(ctx context.Context, t *registryv1.Task) *registryv1.Task {
	now := time.Now().UTC()
	lease := now.Add(w.leaseTTL())
	t.Status.ObservedGeneration = t.Metadata.Generation
	t.Status.Phase = registryv1.TaskPhaseRunning
	t.Status.Stage = registryv1.ArtifactStageResolving
	t.Status.Progress = 1
	t.Status.WorkerID = w.workerID
	t.Status.LeaseUntil = &lease
	if t.Status.StartedAt == nil {
		t.Status.StartedAt = &now
	}
	t.Status.Message = "正在准备上游同步"
	updated, err := w.cli.RegistryV1().Tasks().UpdateStatus(ctx, t)
	if err != nil || updated == nil {
		return t
	}
	return updated
}

func (w *Worker) startTaskCancelWatcher(syncCtx context.Context, taskID string, abort context.CancelCauseFunc) {
	if taskID == "" || abort == nil || w.cli == nil {
		return
	}
	interval := w.cancelPollInterval()
	go func() {
		ticker := time.NewTicker(interval)
		defer ticker.Stop()
		for {
			select {
			case <-syncCtx.Done():
				return
			case <-ticker.C:
				t, err := w.cli.RegistryV1().Tasks().Get(syncCtx, taskID)
				if err != nil || t == nil {
					continue
				}
				if t.Metadata.DeletionTimestamp != nil ||
					t.Spec.State == registryv1.TaskStateCancelled ||
					t.Status.Phase == registryv1.TaskPhaseCancelling ||
					t.Status.Phase == registryv1.TaskPhaseCancelled {
					abort(driver.ErrTaskCancelled)
					return
				}
			}
		}
	}()
}

func (w *Worker) markTaskReady(ctx context.Context, rep *syncReporter, sizeBytes int64) {
	if rep == nil || rep.task == nil || w.cli == nil {
		return
	}
	statusCtx, cancel := context.WithTimeout(context.WithoutCancel(ctx), 10*time.Second)
	defer cancel()
	cur, err := w.cli.RegistryV1().Tasks().Get(statusCtx, rep.task.Metadata.Name)
	if err != nil || cur == nil {
		cur = rep.task
	}
	now := time.Now().UTC()
	cur.Status.ObservedGeneration = cur.Metadata.Generation
	cur.Status.Phase = registryv1.TaskPhaseSucceeded
	cur.Status.Stage = registryv1.ArtifactStageCompleted
	cur.Status.Progress = 100
	cur.Status.ProcessedBytes = sizeBytes
	cur.Status.TotalBytes = sizeBytes
	cur.Status.SpeedBytesPerSec = 0
	cur.Status.FinishedAt = &now
	cur.Status.ErrorCode = ""
	cur.Status.Message = "同步完成"
	cur.Status.ErrorDetail = ""
	cur.Status.Conditions = []metav1.Condition{{
		Type: metav1.ConditionTypeReady, Status: metav1.ConditionTrue,
		Reason: registryv1.ConditionReasonReady, Message: "同步完成", LastTransitionTime: now,
	}}
	_, _ = w.cli.RegistryV1().Tasks().UpdateStatus(statusCtx, cur)
}

func (w *Worker) markTaskFailed(ctx context.Context, rep *syncReporter, errCode, summary, detail string) {
	if rep == nil || rep.task == nil || w.cli == nil {
		return
	}
	cur, err := w.cli.RegistryV1().Tasks().Get(ctx, rep.task.Metadata.Name)
	if err != nil || cur == nil {
		cur = rep.task
	}
	now := time.Now().UTC()
	cur.Status.ObservedGeneration = cur.Metadata.Generation
	cur.Status.Phase = registryv1.TaskPhaseFailed
	cur.Status.Stage = registryv1.ArtifactStageFailed
	cur.Status.SpeedBytesPerSec = 0
	cur.Status.FinishedAt = &now
	cur.Status.ErrorCode = errCode
	cur.Status.Message = summary
	cur.Status.ErrorDetail = detail
	cur.Status.Conditions = []metav1.Condition{{
		Type: metav1.ConditionTypeReady, Status: metav1.ConditionFalse,
		Reason: registryv1.ConditionReasonSyncFailed, Message: summary, LastTransitionTime: now,
	}}
	_, _ = w.cli.RegistryV1().Tasks().UpdateStatus(ctx, cur)
}

func (w *Worker) markCancelled(ctx context.Context, rep *syncReporter, art *registryv1.Artifact) {
	log.Info("artifact sync cancelled", "artifact", art.Metadata.Name, "task", rep.taskID())
	statusCtx, cancel := context.WithTimeout(context.WithoutCancel(ctx), 15*time.Second)
	defer cancel()
	now := time.Now().UTC()
	w.markTaskCancelled(statusCtx, rep, now)
	w.markArtifactCancelled(statusCtx, rep, art, now)
	if rep != nil {
		rep.Finish("[CANCELLED] 任务已取消，已清理临时文件")
	}
}

func (w *Worker) markTaskCancelled(ctx context.Context, rep *syncReporter, now time.Time) {
	if rep == nil || rep.task == nil || w.cli == nil {
		return
	}
	cur, err := w.cli.RegistryV1().Tasks().Get(ctx, rep.task.Metadata.Name)
	if err != nil || cur == nil {
		cur = rep.task
	}
	cur.Status.ObservedGeneration = cur.Metadata.Generation
	cur.Status.Phase = registryv1.TaskPhaseCancelled
	cur.Status.Stage = registryv1.ArtifactStageCancelled
	cur.Status.SpeedBytesPerSec = 0
	cur.Status.FinishedAt = &now
	cur.Status.ErrorCode = registryv1.TaskErrorCancelled
	cur.Status.Message = "任务已取消"
	cur.Status.Conditions = []metav1.Condition{{
		Type: metav1.ConditionTypeReady, Status: metav1.ConditionFalse,
		Reason: registryv1.ConditionReasonSyncCancelled, Message: "任务已取消", LastTransitionTime: now,
	}}
	_, _ = w.cli.RegistryV1().Tasks().UpdateStatus(ctx, cur)
}

func (w *Worker) markArtifactCancelled(ctx context.Context, rep *syncReporter, art *registryv1.Artifact, now time.Time) {
	cur, err := w.cli.RegistryV1().Artifacts().Get(ctx, art.Metadata.Name)
	if shouldAbortSyncLease(cur, err, w.workerID) {
		return
	}
	if err != nil || cur == nil {
		cur = art
	}
	cur.Status.ObservedGeneration = cur.Metadata.Generation
	cur.Status.ActiveTaskID = ""
	if tid := rep.taskID(); tid != "" {
		cur.Status.LatestTaskID = tid
	}
	cur.Status.SpeedBytesPerSec = 0
	if cur.Status.Descriptor != nil && cur.Status.Descriptor.Digest != "" {
		cur.Status.Phase = registryv1.ArtifactPhaseReady
		cur.Status.Stage = registryv1.ArtifactStageCompleted
		cur.Status.Message = "已取消更新，保留现有缓存"
	} else {
		cur.Status.Phase = registryv1.ArtifactPhaseCancelled
		cur.Status.Stage = registryv1.ArtifactStageCancelled
		cur.Status.Message = "同步已取消"
		cur.Status.Conditions = []metav1.Condition{{
			Type: metav1.ConditionTypeReady, Status: metav1.ConditionFalse,
			Reason: registryv1.ConditionReasonSyncCancelled, Message: "同步已取消", LastTransitionTime: now,
		}}
	}
	_, _ = w.cli.RegistryV1().Artifacts().UpdateStatus(ctx, cur)
}
