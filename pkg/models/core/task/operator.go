package task

import (
	"context"
	"fmt"
	"io"
	"time"

	corev1 "github.com/smartcat999/game-panel-cloud/pkg/apis/core/v1"
	metav1 "github.com/smartcat999/game-panel-cloud/pkg/apis/meta/v1"
	"github.com/smartcat999/game-panel-cloud/pkg/infra/cache"
	"github.com/smartcat999/game-panel-cloud/pkg/infra/db"
	"github.com/smartcat999/game-panel-cloud/pkg/infra/mq"
	"github.com/smartcat999/game-panel-cloud/pkg/infra/tasklog"
	"github.com/smartcat999/game-panel-cloud/pkg/models"
	"github.com/smartcat999/game-panel-cloud/pkg/repo"
	taskdb "github.com/smartcat999/game-panel-cloud/pkg/repo/core/task"
)

type Operator interface {
	List(ctx context.Context, opts db.ListOptions) (*metav1.List[*corev1.Task], error)
	Get(ctx context.Context, tenant, name string) (*corev1.Task, error)
	Create(ctx context.Context, tenant string, in *corev1.Task) (*corev1.Task, error)
	Update(ctx context.Context, tenant, name string, in *corev1.Task) (*corev1.Task, error)
	UpdateState(ctx context.Context, tenant, name string, req *corev1.TaskState) (*corev1.Task, error)
	UpdateStatus(ctx context.Context, tenant, name string, in *corev1.Task) (*corev1.Task, error)
	Delete(ctx context.Context, tenant, name string) error
	AppendLogs(ctx context.Context, tenant, name string, req *corev1.TaskLogChunk) error
	StreamLogs(ctx context.Context, tenant, name string, follow bool, tailLines int) (io.ReadCloser, error)
}

type operator struct {
	db   *taskdb.DB
	bus  mq.Interface
	logs tasklog.Interface
}

func NewOperator(reg *repo.Registry, bus mq.Interface, caches ...cache.Interface) Operator {
	kv := cache.Default()
	if len(caches) > 0 && caches[0] != nil {
		kv = caches[0]
	}
	op := &operator{bus: bus, logs: tasklog.New(kv, bus)}
	if reg != nil {
		op.db = taskdb.NewDB(reg.Pool())
	}
	return op
}

func (o *operator) publish(ctx context.Context, evType mq.EventType, t *corev1.Task) {
	if o.bus == nil || t == nil {
		return
	}
	ev := mq.NewEvent(evType, corev1.GroupVersion, corev1.KindTask, t.Metadata.Tenant, t.Metadata.Name, t.Metadata.Generation, t.Metadata.ResourceVersion)
	ev.Topic = mq.TopicTask
	_ = o.bus.Publish(ctx, mq.TopicTask, ev)
}

func (o *operator) List(ctx context.Context, opts db.ListOptions) (*metav1.List[*corev1.Task], error) {
	return o.db.List(ctx, opts)
}

func (o *operator) Get(ctx context.Context, tenant, name string) (*corev1.Task, error) {
	return o.db.Get(ctx, tenant, name)
}

func (o *operator) Create(ctx context.Context, tenant string, in *corev1.Task) (*corev1.Task, error) {
	cp := *in
	if tenant != "" {
		cp.Metadata.Tenant = tenant
	}
	cp.DefaultMeta()
	if err := cp.Validate(); err != nil {
		return nil, fmt.Errorf("%w: %v", models.ErrBadRequest, err)
	}
	created, err := o.db.Create(ctx, &cp)
	if err != nil {
		return nil, err
	}
	o.publish(ctx, mq.EventCreated, created)
	return created, nil
}

func (o *operator) Update(ctx context.Context, tenant, name string, in *corev1.Task) (*corev1.Task, error) {
	existing, err := o.db.Get(ctx, tenant, name)
	if err != nil {
		return nil, err
	}
	if in.Spec.State == corev1.TaskStateCancelled && existing.Spec.State != corev1.TaskStateCancelled {
		return o.UpdateState(ctx, tenant, name, &corev1.TaskState{
			State:  corev1.TaskStateCancelled,
			Reason: in.Spec.CancelReason,
		})
	}
	cp := *in
	cp.Metadata.Tenant = existing.Metadata.Tenant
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

func (o *operator) UpdateState(ctx context.Context, tenant, name string, req *corev1.TaskState) (*corev1.Task, error) {
	if req == nil {
		return nil, fmt.Errorf("%w: task state payload is required", models.ErrBadRequest)
	}
	cp := *req
	cp.DefaultMeta()
	if err := cp.Validate(); err != nil {
		return nil, fmt.Errorf("%w: %v", models.ErrBadRequest, err)
	}
	existing, err := o.db.Get(ctx, tenant, name)
	if err != nil {
		return nil, err
	}
	if cp.State != corev1.TaskStateCancelled || existing.Status.Phase.IsTerminal() {
		return existing, nil
	}
	return o.requestCancel(ctx, existing, cp.Reason)
}

func (o *operator) requestCancel(ctx context.Context, existing *corev1.Task, reason string) (*corev1.Task, error) {
	existing.Spec.State = corev1.TaskStateCancelled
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
	if updated.Status.Phase == corev1.TaskPhasePending {
		updated.Status.Phase = corev1.TaskPhaseCancelled
		updated.Status.Stage = corev1.BackupStageCancelled
		updated.Status.SpeedBytesPerSec = 0
		updated.Status.FinishedAt = &now
		updated.Status.ErrorCode = corev1.TaskErrorCancelled
		updated.Status.Message = "任务已取消"
		updated.Status.Conditions = []metav1.Condition{{
			Type: metav1.ConditionTypeReady, Status: metav1.ConditionFalse,
			Reason: corev1.ConditionReasonTaskCancelled, Message: "任务已取消", LastTransitionTime: now,
		}}
		res, sErr := o.db.UpdateStatus(ctx, updated)
		if sErr != nil {
			return nil, sErr
		}
		o.appendTaskNotice(ctx, res, "[CANCELLED] 任务尚未开始，已直接取消", true)
		o.publish(ctx, mq.EventStateChanged, res)
		return res, nil
	}
	updated.Status.Phase = corev1.TaskPhaseCancelling
	updated.Status.Message = "正在取消任务..."
	res, err := o.db.UpdateStatus(ctx, updated)
	if err != nil {
		return nil, err
	}
	o.appendTaskNotice(ctx, res, "[CANCEL] 收到取消请求，正在中止任务...", false)
	o.publish(ctx, mq.EventStateChanged, res)
	return res, nil
}

func (o *operator) UpdateStatus(ctx context.Context, tenant, name string, in *corev1.Task) (*corev1.Task, error) {
	cp := *in
	cp.Metadata.Tenant = tenant
	cp.Metadata.Name = name
	updated, err := o.db.UpdateStatus(ctx, &cp)
	if err != nil {
		return nil, err
	}
	o.publish(ctx, mq.EventStateChanged, updated)
	return updated, nil
}

func (o *operator) Delete(ctx context.Context, tenant, name string) error {
	existing, err := o.db.Get(ctx, tenant, name)
	if err != nil {
		return err
	}
	if err := o.db.Delete(ctx, tenant, name); err != nil {
		return err
	}
	o.publish(ctx, mq.EventDeleted, existing)
	return nil
}
