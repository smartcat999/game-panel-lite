package task

import (
	"context"
	"fmt"
	"io"
	"time"

	corev1 "github.com/smartcat999/game-panel-cloud/pkg/apis/core/v1"
	"github.com/smartcat999/game-panel-cloud/pkg/infra/tasklog"
	"github.com/smartcat999/game-panel-cloud/pkg/models"
)

func logKeyForTask(t *corev1.Task) string {
	if t == nil {
		return ""
	}
	return corev1.CoreTaskLogKey(t.Metadata.Tenant, t.Metadata.Name, t.Metadata.Labels[corev1.LabelTaskInstanceUID])
}

func (o *operator) appendTaskNotice(ctx context.Context, t *corev1.Task, msg string, complete bool) {
	if o.logs == nil || t == nil {
		return
	}
	key := logKeyForTask(t)
	line := fmt.Sprintf("[%s] %s", time.Now().Format("15:04:05"), msg)
	_ = o.logs.Append(ctx, key, []string{line})
	if complete {
		_ = o.logs.Complete(ctx, key)
	}
}

func (o *operator) AppendLogs(ctx context.Context, tenant, name string, req *corev1.TaskLogChunk) error {
	t, err := o.db.Get(ctx, tenant, name)
	if err != nil {
		return err
	}
	if o.logs == nil || req == nil {
		return nil
	}
	cp := *req
	cp.DefaultMeta()
	if err := cp.Validate(); err != nil {
		return fmt.Errorf("%w: %v", models.ErrBadRequest, err)
	}
	key := logKeyForTask(t)
	switch cp.Action {
	case corev1.TaskLogActionReset:
		return o.logs.Reset(ctx, key)
	case corev1.TaskLogActionAppend:
		return o.logs.Append(ctx, key, cp.Lines)
	case corev1.TaskLogActionComplete:
		if len(cp.Lines) > 0 {
			if err := o.logs.Append(ctx, key, cp.Lines); err != nil {
				return err
			}
		}
		return o.logs.Complete(ctx, key)
	default:
		return fmt.Errorf("%w: unsupported action %q", models.ErrBadRequest, cp.Action)
	}
}

func (o *operator) StreamLogs(ctx context.Context, tenant, name string, follow bool, tailLines int) (io.ReadCloser, error) {
	t, err := o.db.Get(ctx, tenant, name)
	if err != nil {
		return nil, err
	}
	if o.logs == nil {
		return io.NopCloser(noOpReader{}), nil
	}
	return o.logs.Stream(ctx, logKeyForTask(t), tasklog.StreamOptions{
		Follow:    follow,
		TailLines: tailLines,
		Completed: t.Metadata.DeletionTimestamp != nil || t.Status.Phase.IsTerminal(),
	})
}

type noOpReader struct{}

func (noOpReader) Read(_ []byte) (int, error) { return 0, io.EOF }
