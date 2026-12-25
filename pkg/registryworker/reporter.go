package registryworker

import (
	"context"
	"fmt"
	"io"
	"regexp"
	"strings"
	"sync"
	"time"

	registryv1 "github.com/smartcat999/game-panel-cloud/pkg/apis/registry/v1"
	"github.com/smartcat999/game-panel-cloud/pkg/client"
	"github.com/smartcat999/game-panel-cloud/pkg/registryworker/driver"
)

const (
	logFlushInterval   = 350 * time.Millisecond
	logFlushBatchSize  = 16
	statusPushInterval = 500 * time.Millisecond
)

var ansiEscapeRe = regexp.MustCompile(`\x1b\[[0-9;]*[A-Za-z]`)

type syncReporter struct {
	ctx       context.Context
	cli       client.Interface
	art       *registryv1.Artifact
	task      *registryv1.Task
	startedAt time.Time
	abort     context.CancelCauseFunc
	secrets   []string

	mu             sync.Mutex
	buf            []string
	lastLogFlush   time.Time
	lastStatusPush time.Time
	lastStage      registryv1.ArtifactSyncStage
}

func (r *syncReporter) SetTask(t *registryv1.Task) {
	if r == nil {
		return
	}
	r.mu.Lock()
	r.task = t
	r.mu.Unlock()
}

func (r *syncReporter) taskID() string {
	if r == nil {
		return ""
	}
	r.mu.Lock()
	defer r.mu.Unlock()
	if r.task != nil {
		return r.task.Metadata.Name
	}
	if r.art != nil {
		if r.art.Status.ActiveTaskID != "" {
			return r.art.Status.ActiveTaskID
		}
		return r.art.Status.LatestTaskID
	}
	return ""
}

func (r *syncReporter) SetSecrets(secrets ...string) {
	if r == nil {
		return
	}
	out := make([]string, 0, len(secrets))
	for _, s := range secrets {
		if trimmed := strings.TrimSpace(s); len(trimmed) >= 4 {
			out = append(out, trimmed)
		}
	}
	r.mu.Lock()
	r.secrets = out
	r.mu.Unlock()
}

func (r *syncReporter) Redact(raw string) string {
	if r == nil || raw == "" {
		return raw
	}
	r.mu.Lock()
	secs := r.secrets
	r.mu.Unlock()
	out := raw
	for _, s := range secs {
		out = strings.ReplaceAll(out, s, "[REDACTED]")
	}
	return out
}

func newSyncReporter(ctx context.Context, cli client.Interface, art *registryv1.Artifact, abort ...context.CancelCauseFunc) *syncReporter {
	now := time.Now().UTC()
	if art.Status.StartedAt == nil {
		art.Status.StartedAt = &now
	}
	var abortFn context.CancelCauseFunc
	if len(abort) > 0 {
		abortFn = abort[0]
	}
	return &syncReporter{
		ctx:       ctx,
		cli:       cli,
		art:       art,
		startedAt: *art.Status.StartedAt,
		abort:     abortFn,
	}
}

func (r *syncReporter) ResetLogs() {
	if r == nil || r.cli == nil || r.art == nil {
		return
	}
	r.sendChunkCtx(r.ctx, registryv1.ArtifactLogActionReset, nil)
}

func (r *syncReporter) Logf(format string, args ...any) {
	r.LogLine(fmt.Sprintf(format, args...))
}

func (r *syncReporter) LogLine(raw string) {
	if r == nil || r.cli == nil || r.art == nil {
		return
	}
	cleaned := sanitizeLogLine(r.Redact(raw))
	if cleaned == "" {
		return
	}
	stamped := fmt.Sprintf("[%s] %s", time.Now().Format("15:04:05"), cleaned)
	var batch []string
	r.mu.Lock()
	r.buf = append(r.buf, stamped)
	if len(r.buf) >= logFlushBatchSize || time.Since(r.lastLogFlush) >= logFlushInterval {
		batch = r.takeBatchLocked()
	}
	r.mu.Unlock()
	if len(batch) > 0 {
		r.sendChunk(registryv1.ArtifactLogActionAppend, batch)
	}
}

func (r *syncReporter) Flush() {
	if r == nil || r.cli == nil || r.art == nil {
		return
	}
	r.mu.Lock()
	batch := r.takeBatchLocked()
	r.mu.Unlock()
	if len(batch) > 0 {
		r.sendChunk(registryv1.ArtifactLogActionAppend, batch)
	}
}

func (r *syncReporter) Finish(finalLine string) {
	if r == nil || r.cli == nil || r.art == nil {
		return
	}
	if finalLine != "" {
		if cleaned := sanitizeLogLine(r.Redact(finalLine)); cleaned != "" {
			r.mu.Lock()
			r.buf = append(r.buf, fmt.Sprintf("[%s] %s", time.Now().Format("15:04:05"), cleaned))
			r.mu.Unlock()
		}
	}
	r.mu.Lock()
	batch := r.takeBatchLocked()
	r.mu.Unlock()
	finishCtx, cancel := context.WithTimeout(context.WithoutCancel(r.ctx), 10*time.Second)
	defer cancel()
	r.sendChunkCtx(finishCtx, registryv1.ArtifactLogActionComplete, batch)
}

func (r *syncReporter) PushNotice(ctx context.Context, line string) {
	if r == nil || r.cli == nil || r.art == nil {
		return
	}
	cleaned := sanitizeLogLine(r.Redact(line))
	r.mu.Lock()
	if cleaned != "" {
		r.buf = append(r.buf, fmt.Sprintf("[%s] %s", time.Now().Format("15:04:05"), cleaned))
	}
	batch := r.takeBatchLocked()
	r.mu.Unlock()
	if len(batch) == 0 {
		return
	}
	r.sendChunkCtx(ctx, registryv1.ArtifactLogActionAppend, batch)
}

func (r *syncReporter) takeBatchLocked() []string {
	if len(r.buf) == 0 {
		return nil
	}
	batch := r.buf
	r.buf = nil
	r.lastLogFlush = time.Now()
	return batch
}

func (r *syncReporter) sendChunk(action registryv1.ArtifactLogAction, lines []string) {
	r.sendChunkCtx(r.ctx, action, lines)
}

func (r *syncReporter) sendChunkCtx(ctx context.Context, action registryv1.ArtifactLogAction, lines []string) {
	r.mu.Lock()
	taskObj := r.task
	r.mu.Unlock()
	if taskObj != nil {
		chunk := &registryv1.TaskLogChunk{Action: action, Lines: lines}
		chunk.DefaultMeta()
		if err := r.cli.RegistryV1().Tasks().PushLogs(ctx, taskObj.Metadata.Name, chunk); err != nil {
			r.checkAbortError(err)
		}
		return
	}
	chunk := &registryv1.ArtifactLogChunk{Action: action, Lines: lines}
	chunk.DefaultMeta()
	if err := r.cli.RegistryV1().Artifacts().PushLogs(ctx, r.art.Metadata.Name, chunk); err != nil {
		r.checkAbortError(err)
	}
}

func (r *syncReporter) Stage(stage registryv1.ArtifactSyncStage, pct int32, msg string) {
	if r == nil || r.cli == nil || r.art == nil {
		return
	}
	r.Flush()
	r.pushStatus(stage, pct, r.art.Status.ProcessedBytes, r.art.Status.TotalBytes, 0, msg, true)
}

func (r *syncReporter) Transfer(stage registryv1.ArtifactSyncStage, pct int32, processed, total, speed int64, msg string) {
	if r == nil || r.cli == nil || r.art == nil {
		return
	}
	r.pushStatus(stage, pct, processed, total, speed, msg, false)
}

func (r *syncReporter) pushStatus(stage registryv1.ArtifactSyncStage, pct int32, processed, total, speed int64, msg string, force bool) {
	r.mu.Lock()
	now := time.Now()
	if !force && stage == r.lastStage && now.Sub(r.lastStatusPush) < statusPushInterval {
		r.mu.Unlock()
		return
	}
	r.lastStage = stage
	r.lastStatusPush = now
	r.art.Status.Phase = registryv1.ArtifactPhaseSyncing
	r.art.Status.Stage = stage
	r.art.Status.Progress = pct
	r.art.Status.ProcessedBytes = processed
	r.art.Status.TotalBytes = total
	r.art.Status.SpeedBytesPerSec = speed
	r.art.Status.StartedAt = &r.startedAt
	r.art.Status.Message = r.redactLocked(msg)
	snap := *r.art
	r.mu.Unlock()

	updated, err := r.cli.RegistryV1().Artifacts().UpdateStatus(r.ctx, &snap)
	if err != nil {
		r.checkAbortError(err)
		return
	}
	if updated != nil {
		if updated.Metadata.DeletionTimestamp != nil {
			r.triggerAbort()
			return
		}
		r.mu.Lock()
		r.art.Metadata.StatusVersion = updated.Metadata.StatusVersion
		r.mu.Unlock()
	}
	r.pushTaskProgress(stage, pct, processed, total, speed, msg)
}

func (r *syncReporter) pushTaskProgress(stage registryv1.ArtifactSyncStage, pct int32, processed, total, speed int64, msg string) {
	r.mu.Lock()
	if r.task == nil {
		r.mu.Unlock()
		return
	}
	r.task.Status.Phase = registryv1.TaskPhaseRunning
	r.task.Status.Stage = stage
	r.task.Status.Progress = pct
	r.task.Status.ProcessedBytes = processed
	r.task.Status.TotalBytes = total
	r.task.Status.SpeedBytesPerSec = speed
	r.task.Status.StartedAt = &r.startedAt
	r.task.Status.Message = r.redactLocked(msg)
	snap := *r.task
	r.mu.Unlock()

	updated, err := r.cli.RegistryV1().Tasks().UpdateStatus(r.ctx, &snap)
	if client.IsConflict(err) {
		updated, err = r.cli.RegistryV1().Tasks().Get(r.ctx, snap.Metadata.Name)
	}
	if err == nil && updated != nil {
		if updated.Spec.State == registryv1.TaskStateCancelled || updated.Status.Phase == registryv1.TaskPhaseCancelling {
			if r.abort != nil {
				r.abort(driver.ErrTaskCancelled)
			}
			return
		}
		r.mu.Lock()
		r.task.Metadata.StatusVersion = updated.Metadata.StatusVersion
		r.mu.Unlock()
	}
}

func (r *syncReporter) checkAbortError(err error) {
	if client.IsNotFound(err) {
		r.triggerAbort()
	}
}

func (r *syncReporter) triggerAbort() {
	if r.abort != nil {
		r.abort(driver.ErrArtifactAborted)
	}
}

type progressReader struct {
	r        io.Reader
	total    int64
	base     int64
	done     int64
	from, to int32
	speed    *driver.ByteSpeedTracker
	onStep   func(pct int32, done, total, speedBps int64)
}

func (p *progressReader) Read(buf []byte) (int, error) {
	n, err := p.r.Read(buf)
	if n > 0 {
		p.done += int64(n)
		cur := p.base + p.done
		var spd int64
		if p.speed != nil {
			spd = p.speed.Update(cur)
		}
		if p.onStep != nil && p.total > 0 {
			pct := driver.ScalePercent(cur, p.total, p.from, p.to)
			p.onStep(pct, cur, p.total, spd)
		}
	}
	return n, err
}

func (r *syncReporter) redactLocked(raw string) string {
	out := raw
	for _, s := range r.secrets {
		out = strings.ReplaceAll(out, s, "[REDACTED]")
	}
	return out
}

func sanitizeLogLine(raw string) string {
	s := ansiEscapeRe.ReplaceAllString(raw, "")
	s = strings.ReplaceAll(s, "\r", "")
	s = strings.ReplaceAll(s, "\t", "  ")
	return strings.TrimSpace(s)
}
