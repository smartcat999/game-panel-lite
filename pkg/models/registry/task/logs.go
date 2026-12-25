package task

import (
	"context"
	"fmt"
	"io"
	"time"

	registryv1 "github.com/smartcat999/game-panel-cloud/pkg/apis/registry/v1"
	"github.com/smartcat999/game-panel-cloud/pkg/infra/tasklog"
	"github.com/smartcat999/game-panel-cloud/pkg/models"
)

func (o *operator) appendTaskNotice(ctx context.Context, taskName, msg string, complete bool) {
	if o.logs == nil || taskName == "" {
		return
	}
	key := registryv1.TaskLogKey(taskName)
	line := fmt.Sprintf("[%s] %s", time.Now().Format("15:04:05"), msg)
	_ = o.logs.Append(ctx, key, []string{line})
	if complete {
		_ = o.logs.Complete(ctx, key)
	}
}

func (o *operator) AppendLogs(ctx context.Context, name string, req *registryv1.TaskLogChunk) error {
	if _, err := o.db.Get(ctx, name); err != nil {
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
	key := registryv1.TaskLogKey(name)
	switch cp.Action {
	case registryv1.ArtifactLogActionReset:
		return o.logs.Reset(ctx, key)
	case registryv1.ArtifactLogActionAppend:
		return o.logs.Append(ctx, key, cp.Lines)
	case registryv1.ArtifactLogActionComplete:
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

func (o *operator) StreamLogs(ctx context.Context, name string, follow bool, tailLines int) (io.ReadCloser, error) {
	t, err := o.db.Get(ctx, name)
	if err != nil {
		return nil, err
	}
	if o.logs == nil {
		return io.NopCloser(noOpReader{}), nil
	}
	return o.logs.Stream(ctx, registryv1.TaskLogKey(name), tasklog.StreamOptions{
		Follow:    follow,
		TailLines: tailLines,
		Completed: t.Metadata.DeletionTimestamp != nil || t.Status.Phase.IsTerminal(),
	})
}

type noOpReader struct{}

func (noOpReader) Read(_ []byte) (int, error) { return 0, io.EOF }
