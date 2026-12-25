package agent

import (
	"context"
	"errors"
	"fmt"
	"strings"
	"time"

	corev1 "github.com/smartcat999/game-panel-cloud/pkg/apis/core/v1"
	metav1 "github.com/smartcat999/game-panel-cloud/pkg/apis/meta/v1"
	"github.com/smartcat999/game-panel-cloud/pkg/client"
)

var errPrewarmTaskCancelled = errors.New("prewarm task cancelled")

const prewarmTaskCancelPoll = 2 * time.Second

type prewarmTaskHandle struct {
	cli    client.Interface
	task   *corev1.Task
	taskID string
}

func (a *Agent) startPrewarmTask(ctx context.Context, cli client.Interface, job *corev1.PrewarmJob) (*prewarmTaskHandle, bool) {
	if cli == nil || job == nil {
		return &prewarmTaskHandle{}, false
	}
	now := time.Now().UTC()
	taskID := fmt.Sprintf("pw-%s-%s", job.Metadata.Name, a.cfg.NodeName)
	if len(taskID) > 120 {
		taskID = taskID[:120]
	}
	opCtx, cancel := a.operationContext(ctx)
	defer cancel()
	existing, err := cli.CoreV1().Tasks("").Get(opCtx, taskID)
	if err == nil && existing != nil {
		if existing.Spec.State == corev1.TaskStateCancelled || existing.Status.Phase == corev1.TaskPhaseCancelling || existing.Status.Phase == corev1.TaskPhaseCancelled {
			return &prewarmTaskHandle{cli: cli, task: existing, taskID: taskID}, true
		}
		return &prewarmTaskHandle{cli: cli, task: existing, taskID: taskID}, false
	}
	created, err := cli.CoreV1().Tasks("").Create(opCtx, &corev1.Task{
		Metadata: metav1.ObjectMeta{Name: taskID},
		Spec: corev1.TaskSpec{
			Kind: corev1.TaskTypePrewarm, State: corev1.TaskStateActive,
			TargetRef: corev1.TaskTargetRef{Kind: corev1.KindPrewarmJob, Name: job.Metadata.Name, SubTarget: a.cfg.NodeName},
		},
		Status: corev1.TaskStatus{
			Phase: corev1.TaskPhaseRunning, WorkerID: a.cfg.NodeName, StartedAt: &now, Message: "正在预热镜像与制品",
		},
	})
	if err != nil || created == nil {
		return &prewarmTaskHandle{}, false
	}
	return &prewarmTaskHandle{cli: cli, task: created, taskID: created.Metadata.Name}, false
}

func (h *prewarmTaskHandle) watchCancel(ctx context.Context, abort context.CancelCauseFunc) {
	if h == nil || h.cli == nil || h.taskID == "" || abort == nil {
		return
	}
	go func() {
		ticker := time.NewTicker(prewarmTaskCancelPoll)
		defer ticker.Stop()
		for {
			select {
			case <-ctx.Done():
				return
			case <-ticker.C:
				t, err := h.cli.CoreV1().Tasks("").Get(ctx, h.taskID)
				if err != nil || t == nil {
					continue
				}
				if t.Spec.State == corev1.TaskStateCancelled || t.Status.Phase == corev1.TaskPhaseCancelling || t.Status.Phase == corev1.TaskPhaseCancelled {
					abort(errPrewarmTaskCancelled)
					return
				}
			}
		}
	}()
}

func (h *prewarmTaskHandle) logf(ctx context.Context, format string, args ...any) {
	if h == nil || h.cli == nil || h.taskID == "" {
		return
	}
	line := fmt.Sprintf("[%s] %s", time.Now().Format("15:04:05"), fmt.Sprintf(format, args...))
	chunk := &corev1.TaskLogChunk{Action: corev1.TaskLogActionAppend, Lines: []string{line}}
	chunk.DefaultMeta()
	_ = h.cli.CoreV1().Tasks("").PushLogs(ctx, h.taskID, chunk)
}

func (h *prewarmTaskHandle) finish(ctx context.Context, phase corev1.TaskPhase, errCode, msg, detail, finalLine string) {
	if h == nil || h.cli == nil || h.taskID == "" {
		return
	}
	wCtx, cancel := context.WithTimeout(context.WithoutCancel(ctx), 10*time.Second)
	defer cancel()
	if cur, err := h.cli.CoreV1().Tasks("").Get(wCtx, h.taskID); err == nil && cur != nil {
		now := time.Now().UTC()
		cur.Status.Phase = phase
		if phase == corev1.TaskPhaseSucceeded {
			cur.Status.Progress = 100
		}
		cur.Status.FinishedAt = &now
		cur.Status.ErrorCode = errCode
		cur.Status.Message = msg
		cur.Status.ErrorDetail = detail
		_, _ = h.cli.CoreV1().Tasks("").UpdateStatus(wCtx, cur)
	}
	lines := []string{}
	if strings.TrimSpace(finalLine) != "" {
		lines = append(lines, fmt.Sprintf("[%s] %s", time.Now().Format("15:04:05"), finalLine))
	}
	chunk := &corev1.TaskLogChunk{Action: corev1.TaskLogActionComplete, Lines: lines}
	chunk.DefaultMeta()
	_ = h.cli.CoreV1().Tasks("").PushLogs(wCtx, h.taskID, chunk)
}
