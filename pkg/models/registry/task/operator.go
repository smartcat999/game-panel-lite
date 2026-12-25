package task

import (
	"context"
	"errors"
	"fmt"
	"io"
	"maps"
	"strings"
	"time"

	metav1 "github.com/smartcat999/game-panel-cloud/pkg/apis/meta/v1"
	registryv1 "github.com/smartcat999/game-panel-cloud/pkg/apis/registry/v1"
	"github.com/smartcat999/game-panel-cloud/pkg/infra/cache"
	"github.com/smartcat999/game-panel-cloud/pkg/infra/db"
	"github.com/smartcat999/game-panel-cloud/pkg/infra/mq"
	"github.com/smartcat999/game-panel-cloud/pkg/infra/tasklog"
	"github.com/smartcat999/game-panel-cloud/pkg/models"
	"github.com/smartcat999/game-panel-cloud/pkg/repo"
	artifactdb "github.com/smartcat999/game-panel-cloud/pkg/repo/registry/artifact"
	taskdb "github.com/smartcat999/game-panel-cloud/pkg/repo/registry/task"
)

type Operator interface {
	List(ctx context.Context, opts db.ListOptions) (*metav1.List[*registryv1.Task], error)
	Get(ctx context.Context, name string) (*registryv1.Task, error)
	Create(ctx context.Context, in *registryv1.Task) (*registryv1.Task, error)
	Update(ctx context.Context, name string, in *registryv1.Task) (*registryv1.Task, error)
	UpdateState(ctx context.Context, name string, req *registryv1.TaskState) (*registryv1.Task, error)
	UpdateStatus(ctx context.Context, name string, in *registryv1.Task) (*registryv1.Task, error)
	Delete(ctx context.Context, name string) error
	AppendLogs(ctx context.Context, name string, req *registryv1.TaskLogChunk) error
	StreamLogs(ctx context.Context, name string, follow bool, tailLines int) (io.ReadCloser, error)
}

type operator struct {
	db         *taskdb.DB
	artifactDB *artifactdb.DB
	bus        mq.Interface
	logs       tasklog.Interface
}

func NewOperator(reg *repo.Registry, bus mq.Interface, caches ...cache.Interface) Operator {
	kv := cache.Default()
	if len(caches) > 0 && caches[0] != nil {
		kv = caches[0]
	}
	op := &operator{bus: bus, logs: tasklog.New(kv, bus)}
	if reg != nil {
		op.db = taskdb.NewDB(reg.Pool())
		op.artifactDB = artifactdb.NewDB(reg.Pool())
	}
	return op
}

func (o *operator) publish(ctx context.Context, evType mq.EventType, t *registryv1.Task) {
	if o.bus == nil || t == nil {
		return
	}
	ev := mq.NewEvent(evType, registryv1.GroupVersion, registryv1.KindTask, "", t.Metadata.Name, t.Metadata.Generation, t.Metadata.ResourceVersion)
	ev.Topic = registryv1.TopicTasks
	_ = o.bus.Publish(ctx, registryv1.TopicTasks, ev)
}

func (o *operator) publishArtifact(ctx context.Context, evType mq.EventType, a *registryv1.Artifact) {
	if o.bus == nil || a == nil {
		return
	}
	ev := mq.NewEvent(evType, registryv1.GroupVersion, registryv1.KindArtifact, "", a.Metadata.Name, a.Metadata.Generation, a.Metadata.ResourceVersion)
	ev.Topic = registryv1.TopicArtifacts
	_ = o.bus.Publish(ctx, registryv1.TopicArtifacts, ev)
}

func (o *operator) List(ctx context.Context, opts db.ListOptions) (*metav1.List[*registryv1.Task], error) {
	return o.db.List(ctx, opts)
}

func (o *operator) Get(ctx context.Context, name string) (*registryv1.Task, error) {
	return o.db.Get(ctx, name)
}

func (o *operator) Create(ctx context.Context, in *registryv1.Task) (*registryv1.Task, error) {
	cp := *in
	if err := o.inheritRetryTarget(ctx, &cp); err != nil {
		return nil, err
	}
	cp.DefaultMeta()
	if err := cp.Validate(); err != nil {
		return nil, fmt.Errorf("%w: %v", models.ErrBadRequest, err)
	}
	art, err := o.hydrateTargetArtifact(ctx, &cp)
	if err != nil {
		return nil, err
	}
	cp.Status.Phase = registryv1.TaskPhasePending
	cp.Status.Stage = registryv1.ArtifactStageQueued
	cp.Status.Message = "排队等待拉取"
	created, err := o.db.Create(ctx, &cp)
	if err != nil {
		return nil, err
	}
	if art != nil {
		o.bindArtifactForTask(ctx, art, created)
	}
	o.publish(ctx, mq.EventCreated, created)
	return created, nil
}

func (o *operator) inheritRetryTarget(ctx context.Context, cp *registryv1.Task) error {
	retryID := strings.TrimSpace(cp.Spec.RetryOf)
	if retryID == "" {
		return nil
	}
	prev, err := o.db.Get(ctx, retryID)
	if err != nil {
		if errors.Is(err, db.ErrNotFound) {
			return fmt.Errorf("%w: retryOf task %q not found", models.ErrBadRequest, retryID)
		}
		return err
	}
	if cp.Spec.Kind == "" {
		cp.Spec.Kind = prev.Spec.Kind
	}
	if strings.TrimSpace(cp.Spec.TargetRef.Name) == "" {
		cp.Spec.TargetRef = prev.Spec.TargetRef
	}
	return nil
}

func (o *operator) hydrateTargetArtifact(ctx context.Context, cp *registryv1.Task) (*registryv1.Artifact, error) {
	if cp.Spec.Kind != registryv1.TaskKindArtifactSync || o.artifactDB == nil {
		return nil, nil
	}
	art, err := o.artifactDB.Get(ctx, cp.Spec.TargetRef.Name)
	if err != nil {
		if errors.Is(err, db.ErrNotFound) {
			return nil, fmt.Errorf("%w: artifact %q not found", models.ErrBadRequest, cp.Spec.TargetRef.Name)
		}
		return nil, err
	}
	cp.Spec.TargetRef.Kind = registryv1.KindArtifact
	cp.Spec.TargetRef.Repository = art.Spec.Repository
	cp.Spec.TargetRef.Package = art.Spec.Package
	cp.Spec.TargetRef.Version = art.Spec.Version
	return art, nil
}

func (o *operator) bindArtifactForTask(ctx context.Context, art *registryv1.Artifact, t *registryv1.Task) {
	if art.Metadata.DeletionTimestamp != nil || art.Spec.Descriptor != nil {
		return
	}
	nextAnn := maps.Clone(art.Metadata.Annotations)
	delete(nextAnn, registryv1.AnnotationSyncClaimedBy)
	delete(nextAnn, registryv1.AnnotationSyncLeaseUntil)
	art.Metadata.Annotations = nextAnn
	updated, err := o.artifactDB.UpdateObject(ctx, art)
	if err != nil || updated == nil {
		updated = art
	}
	updated.Status.Phase = registryv1.ArtifactPhasePending
	updated.Status.Stage = registryv1.ArtifactStageQueued
	updated.Status.Progress = 0
	updated.Status.ProcessedBytes = 0
	updated.Status.TotalBytes = 0
	updated.Status.SpeedBytesPerSec = 0
	updated.Status.StartedAt = nil
	updated.Status.ActiveTaskID = t.Metadata.Name
	updated.Status.LatestTaskID = t.Metadata.Name
	updated.Status.Message = "排队等待拉取"
	updated.Status.ErrorDetail = ""
	updated.Status.Conditions = nil
	if res, sErr := o.artifactDB.UpdateStatus(ctx, updated); sErr == nil && res != nil {
		o.publishArtifact(ctx, mq.EventStateChanged, res)
	}
}

func (o *operator) Update(ctx context.Context, name string, in *registryv1.Task) (*registryv1.Task, error) {
	existing, err := o.db.Get(ctx, name)
	if err != nil {
		return nil, err
	}
	if in.Spec.State == registryv1.TaskStateCancelled && existing.Spec.State != registryv1.TaskStateCancelled {
		return o.UpdateState(ctx, name, &registryv1.TaskState{
			State:  registryv1.TaskStateCancelled,
			Reason: in.Spec.CancelReason,
		})
	}
	cp := *in
	cp.Metadata.Name = existing.Metadata.Name
	cp.Spec.Kind = existing.Spec.Kind
	cp.Spec.TargetRef = existing.Spec.TargetRef
	cp.Spec.RetryOf = existing.Spec.RetryOf
	updated, err := o.db.Update(ctx, &cp)
	if err != nil {
		return nil, err
	}
	o.publish(ctx, mq.EventUpdated, updated)
	return updated, nil
}

func (o *operator) UpdateState(ctx context.Context, name string, req *registryv1.TaskState) (*registryv1.Task, error) {
	if req == nil {
		return nil, fmt.Errorf("%w: task state payload is required", models.ErrBadRequest)
	}
	cp := *req
	cp.DefaultMeta()
	if err := cp.Validate(); err != nil {
		return nil, fmt.Errorf("%w: %v", models.ErrBadRequest, err)
	}
	existing, err := o.db.Get(ctx, name)
	if err != nil {
		return nil, err
	}
	if cp.State != registryv1.TaskStateCancelled {
		return existing, nil
	}
	if existing.Status.Phase.IsTerminal() {
		return existing, nil
	}
	return o.requestCancel(ctx, existing, cp.Reason)
}

func (o *operator) requestCancel(ctx context.Context, existing *registryv1.Task, reason string) (*registryv1.Task, error) {
	existing.Spec.State = registryv1.TaskStateCancelled
	if reason != "" {
		existing.Spec.CancelReason = reason
	}
	updated, err := o.db.Update(ctx, existing)
	if err != nil {
		return nil, err
	}
	now := time.Now().UTC()
	updated.Status.ObservedGeneration = updated.Metadata.Generation
	if updated.Status.CancelRequestedAt == nil {
		updated.Status.CancelRequestedAt = &now
	}
	if updated.Status.Phase == registryv1.TaskPhasePending {
		return o.finalizeImmediateCancel(ctx, updated, now)
	}
	updated.Status.Phase = registryv1.TaskPhaseCancelling
	updated.Status.Message = "正在取消任务..."
	res, err := o.db.UpdateStatus(ctx, updated)
	if err != nil {
		return nil, err
	}
	o.appendTaskNotice(ctx, res.Metadata.Name, "[CANCEL] 收到取消请求，正在中止任务...", false)
	o.publish(ctx, mq.EventStateChanged, res)
	return res, nil
}

func (o *operator) finalizeImmediateCancel(ctx context.Context, t *registryv1.Task, now time.Time) (*registryv1.Task, error) {
	t.Status.Phase = registryv1.TaskPhaseCancelled
	t.Status.Stage = registryv1.ArtifactStageCancelled
	t.Status.SpeedBytesPerSec = 0
	t.Status.FinishedAt = &now
	t.Status.ErrorCode = registryv1.TaskErrorCancelled
	t.Status.Message = "任务已取消"
	t.Status.Conditions = []metav1.Condition{{
		Type: metav1.ConditionTypeReady, Status: metav1.ConditionFalse,
		Reason: registryv1.ConditionReasonSyncCancelled, Message: "任务已取消", LastTransitionTime: now,
	}}
	res, err := o.db.UpdateStatus(ctx, t)
	if err != nil {
		return nil, err
	}
	o.appendTaskNotice(ctx, res.Metadata.Name, "[CANCELLED] 任务尚未开始，已直接取消", true)
	o.mirrorArtifactCancelled(ctx, res)
	o.publish(ctx, mq.EventStateChanged, res)
	return res, nil
}

func (o *operator) mirrorArtifactCancelled(ctx context.Context, t *registryv1.Task) {
	if o.artifactDB == nil || t.Spec.Kind != registryv1.TaskKindArtifactSync || t.Spec.TargetRef.Name == "" {
		return
	}
	art, err := o.artifactDB.Get(ctx, t.Spec.TargetRef.Name)
	if err != nil || art == nil || art.Metadata.DeletionTimestamp != nil {
		return
	}
	if art.Status.ActiveTaskID != "" && art.Status.ActiveTaskID != t.Metadata.Name {
		return
	}
	art.Status.ActiveTaskID = ""
	if art.Status.Descriptor != nil && art.Status.Descriptor.Digest != "" {
		art.Status.Phase = registryv1.ArtifactPhaseReady
		art.Status.Stage = registryv1.ArtifactStageCompleted
		art.Status.Message = "已取消更新，保留现有缓存"
	} else {
		art.Status.Phase = registryv1.ArtifactPhaseCancelled
		art.Status.Stage = registryv1.ArtifactStageCancelled
		art.Status.SpeedBytesPerSec = 0
		art.Status.Message = "同步已取消"
	}
	if updated, uErr := o.artifactDB.UpdateStatus(ctx, art); uErr == nil && updated != nil {
		o.publishArtifact(ctx, mq.EventStateChanged, updated)
	}
}

func (o *operator) UpdateStatus(ctx context.Context, name string, in *registryv1.Task) (*registryv1.Task, error) {
	cp := *in
	cp.Metadata.Name = name
	updated, err := o.db.UpdateStatus(ctx, &cp)
	if err != nil {
		return nil, err
	}
	o.publish(ctx, mq.EventStateChanged, updated)
	return updated, nil
}

func (o *operator) Delete(ctx context.Context, name string) error {
	existing, err := o.db.Get(ctx, name)
	if err != nil {
		return err
	}
	if err := o.db.Delete(ctx, name); err != nil {
		return err
	}
	o.publish(ctx, mq.EventDeleted, existing)
	return nil
}
