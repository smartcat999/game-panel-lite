package v1

import (
	"crypto/rand"
	"encoding/hex"
	"errors"
	"fmt"
	"strings"
	"time"

	metav1 "github.com/smartcat999/game-panel-cloud/pkg/apis/meta/v1"
)

// TaskTargetRef identifies the registry resource operated on by a Task.
type TaskTargetRef struct {
	Kind       string `json:"kind"`
	Name       string `json:"name"`
	Repository string `json:"repository,omitempty"`
	Package    string `json:"package,omitempty"`
	Version    string `json:"version,omitempty"`
}

// TaskSpec declares immutable inputs and the desired execution state of a Task.
type TaskSpec struct {
	Kind         TaskKind         `json:"kind"`
	State        TaskDesiredState `json:"state"`
	CancelReason string           `json:"cancelReason,omitempty"`
	TargetRef    TaskTargetRef    `json:"targetRef"`
	RetryOf      string           `json:"retryOf,omitempty"`
}

// TaskStatus reports the full asynchronous lifecycle of a Task execution.
type TaskStatus struct {
	ObservedGeneration int64              `json:"observedGeneration"`
	Phase              TaskPhase          `json:"phase"`
	Stage              ArtifactSyncStage  `json:"stage,omitempty"`
	Progress           int32              `json:"progress,omitempty"`
	ProcessedBytes     int64              `json:"processedBytes,omitempty"`
	TotalBytes         int64              `json:"totalBytes,omitempty"`
	SpeedBytesPerSec   int64              `json:"speedBytesPerSec,omitempty"`
	WorkerID           string             `json:"workerID,omitempty"`
	LeaseUntil         *time.Time         `json:"leaseUntil,omitempty"`
	StartedAt          *time.Time         `json:"startedAt,omitempty"`
	CancelRequestedAt  *time.Time         `json:"cancelRequestedAt,omitempty"`
	FinishedAt         *time.Time         `json:"finishedAt,omitempty"`
	ErrorCode          string             `json:"errorCode,omitempty"`
	Message            string             `json:"message,omitempty"`
	ErrorDetail        string             `json:"errorDetail,omitempty"`
	Conditions         []metav1.Condition `json:"conditions,omitempty"`
}

// Task is an asynchronous state-machine resource representing a single cancellable registry execution.
type Task struct {
	metav1.TypeMeta `json:",inline"`
	Metadata        metav1.ObjectMeta `json:"metadata"`
	Spec            TaskSpec          `json:"spec"`
	Status          TaskStatus        `json:"status,omitempty"`
}

func (t *Task) GetTypeMeta() *metav1.TypeMeta     { return &t.TypeMeta }
func (t *Task) GetObjectMeta() *metav1.ObjectMeta { return &t.Metadata }

// TaskState is the flattened subresource payload for PUT /tasks/{name}/state.
type TaskState struct {
	metav1.TypeMeta `json:",inline"`
	Metadata        metav1.ObjectMeta `json:"metadata"`
	State           TaskDesiredState  `json:"state"`
	Reason          string            `json:"reason,omitempty"`
}

func (s *TaskState) GetTypeMeta() *metav1.TypeMeta     { return &s.TypeMeta }
func (s *TaskState) GetObjectMeta() *metav1.ObjectMeta { return &s.Metadata }

// TaskLogChunk is the flattened subresource payload for POST /tasks/{name}/log.
type TaskLogChunk struct {
	metav1.TypeMeta `json:",inline"`
	Metadata        metav1.ObjectMeta `json:"metadata"`
	Action          ArtifactLogAction `json:"action"`
	Lines           []string          `json:"lines,omitempty"`
}

func (l *TaskLogChunk) GetTypeMeta() *metav1.TypeMeta     { return &l.TypeMeta }
func (l *TaskLogChunk) GetObjectMeta() *metav1.ObjectMeta { return &l.Metadata }

// GenerateTaskName returns a unique DNS-safe Task identifier prefixed with "tsk-".
func GenerateTaskName() string {
	var raw [6]byte
	_, _ = rand.Read(raw[:])
	return fmt.Sprintf("tsk-%x-%s", time.Now().UTC().UnixMilli()&0xffffffff, hex.EncodeToString(raw[:]))
}

// TaskLogKey returns the canonical tasklog key for a registry Task.
func TaskLogKey(taskName string) string {
	return "registry.task:" + strings.TrimSpace(taskName)
}

// IsTerminal reports whether a TaskPhase has reached a final state.
func (p TaskPhase) IsTerminal() bool {
	return p == TaskPhaseSucceeded || p == TaskPhaseFailed || p == TaskPhaseCancelled
}

func (t *Task) DefaultMeta() {
	t.TypeMeta = metav1.TypeMeta{APIVersion: GroupVersion, Kind: KindTask}
	t.Metadata.Name = strings.ToLower(strings.TrimSpace(t.Metadata.Name))
	if t.Metadata.Name == "" {
		t.Metadata.Name = GenerateTaskName()
	}
	if t.Spec.Kind == "" {
		t.Spec.Kind = TaskKindArtifactSync
	}
	if t.Spec.State == "" {
		t.Spec.State = TaskStateActive
	}
	t.Spec.TargetRef.Name = strings.TrimSpace(t.Spec.TargetRef.Name)
	t.Spec.TargetRef.Repository = strings.ToLower(strings.TrimSpace(t.Spec.TargetRef.Repository))
	t.Spec.TargetRef.Package = strings.TrimSpace(t.Spec.TargetRef.Package)
	t.Spec.TargetRef.Version = strings.TrimSpace(t.Spec.TargetRef.Version)
	if t.Spec.TargetRef.Kind == "" && t.Spec.Kind == TaskKindArtifactSync {
		t.Spec.TargetRef.Kind = KindArtifact
	}
	if t.Status.Phase == "" {
		t.Status.Phase = TaskPhasePending
	}
}

func (t *Task) Validate() error {
	if err := validateDNSName("task metadata.name", t.Metadata.Name); err != nil {
		return err
	}
	if t.Spec.Kind != TaskKindArtifactSync {
		return fmt.Errorf("unsupported task spec.kind %q", t.Spec.Kind)
	}
	if t.Spec.State != TaskStateActive && t.Spec.State != TaskStateCancelled {
		return fmt.Errorf("unsupported task spec.state %q", t.Spec.State)
	}
	if strings.TrimSpace(t.Spec.TargetRef.Name) == "" && strings.TrimSpace(t.Spec.RetryOf) == "" {
		return errors.New("task requires spec.targetRef.name or spec.retryOf")
	}
	return nil
}

func (s *TaskState) DefaultMeta() {
	s.TypeMeta = metav1.TypeMeta{APIVersion: GroupVersion, Kind: KindTaskState}
	s.Reason = strings.TrimSpace(s.Reason)
}

func (s *TaskState) Validate() error {
	if s.State != TaskStateActive && s.State != TaskStateCancelled {
		return fmt.Errorf("unsupported task state %q", s.State)
	}
	return nil
}

func (l *TaskLogChunk) DefaultMeta() {
	l.TypeMeta = metav1.TypeMeta{APIVersion: GroupVersion, Kind: KindTaskLogChunk}
	if l.Action == "" {
		l.Action = ArtifactLogActionAppend
	}
}

func (l *TaskLogChunk) Validate() error {
	switch l.Action {
	case ArtifactLogActionReset, ArtifactLogActionAppend, ArtifactLogActionComplete:
		return nil
	default:
		return fmt.Errorf("unsupported task log action %q", l.Action)
	}
}

// ClassifySyncError maps a raw synchronization error string into a canonical errorCode and concise user summary.
func ClassifySyncError(raw string) (string, string) {
	s := strings.TrimSpace(raw)
	low := strings.ToLower(s)
	switch {
	case s == "":
		return TaskErrorInternal, "同步上游失败，请检查代理或网络后重试"
	case strings.Contains(low, "no space left") || strings.Contains(low, "disk full") || strings.Contains(low, "insufficient storage") || strings.Contains(low, "quota"):
		return TaskErrorStorageFull, "对象存储或磁盘空间不足，请清理空间后重试"
	case strings.Contains(low, "upload part") || strings.Contains(low, "put s3 blob") || strings.Contains(low, "complete blob upload") || strings.Contains(low, "create blob upload") || strings.Contains(low, "internalerror") || strings.Contains(low, "<?xml"):
		return TaskErrorStorageWrite, "对象存储写入异常，请检查存储服务后重试"
	case strings.Contains(low, "status 404") || strings.Contains(low, "http 404") || strings.Contains(low, "not found"):
		return TaskErrorUpstreamNotFound, "上游未找到该资源版本 (HTTP 404)"
	case strings.Contains(low, "timeout") || strings.Contains(low, "deadline") || strings.Contains(low, "timed out"):
		return TaskErrorUpstreamTimeout, "连接上游超时，请检查网络代理设置后重试"
	case strings.Contains(low, "steam login") || strings.Contains(low, "steam 账号") || strings.Contains(low, "invalid password") || strings.Contains(low, "no subscription"):
		return TaskErrorSteamAuthRequired, "需要配置拥有该游戏的 Steam 账号才能拉取"
	case strings.Contains(low, "steamcmd") || strings.Contains(low, "app_update") || strings.Contains(low, "workshop"):
		return TaskErrorSteamSyncFailed, "Steam 上游拉取失败，请稍后重试"
	case strings.Contains(low, "download") || strings.Contains(low, "connection reset") || strings.Contains(low, "eof") || strings.Contains(low, "status 5"):
		return TaskErrorUpstreamNetwork, "上游文件下载失败，请检查网络代理或稍后重试"
	default:
		return TaskErrorInternal, "同步上游失败，请查看下方错误详情与日志"
	}
}
