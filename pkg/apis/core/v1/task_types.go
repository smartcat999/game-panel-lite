package v1

import (
	"crypto/rand"
	"encoding/hex"
	"errors"
	"fmt"
	"regexp"
	"strings"
	"time"

	metav1 "github.com/smartcat999/game-panel-cloud/pkg/apis/meta/v1"
)

const (
	KindTask         = "Task"
	KindTaskState    = "TaskState"
	KindTaskLogChunk = "TaskLogChunk"

	ResourceTasks = "tasks"

	LabelTaskInstanceUID = "core.gamepanel.io/instance-uid"

	TaskTypeBackupCreate  TaskType = "BackupCreate"
	TaskTypeBackupRestore TaskType = "BackupRestore"
	TaskTypeScheduleRun   TaskType = "ScheduleRun"
	TaskTypePrewarm       TaskType = "Prewarm"

	TaskStateActive    TaskDesiredState = "Active"
	TaskStateCancelled TaskDesiredState = "Cancelled"

	TaskPhasePending    TaskPhase = "Pending"
	TaskPhaseRunning    TaskPhase = "Running"
	TaskPhaseCancelling TaskPhase = "Cancelling"
	TaskPhaseCancelled  TaskPhase = "Cancelled"
	TaskPhaseSucceeded  TaskPhase = "Succeeded"
	TaskPhaseFailed     TaskPhase = "Failed"

	TaskLogActionReset    TaskLogAction = "reset"
	TaskLogActionAppend   TaskLogAction = "append"
	TaskLogActionComplete TaskLogAction = "complete"

	TaskErrorCancelled = "Cancelled"
	TaskErrorTimeout   = "Timeout"
	TaskErrorInternal  = "Internal"

	ConditionReasonTaskCancelled = "TaskCancelled"
	ConditionReasonTaskFailed    = "TaskFailed"
	ConditionReasonTaskSucceeded = "TaskSucceeded"
)

type TaskType string
type TaskDesiredState string
type TaskPhase string
type TaskLogAction string

var validCoreTaskNameRe = regexp.MustCompile(`^[a-zA-Z0-9._:-]{1,128}$`)

// TaskTargetRef identifies the core resource operated on by a Task.
type TaskTargetRef struct {
	Kind      string `json:"kind"`
	Tenant    string `json:"tenant,omitempty"`
	Name      string `json:"name"`
	SubTarget string `json:"subTarget,omitempty"`
}

// TaskSpec declares immutable inputs and desired execution state of a core Task.
type TaskSpec struct {
	Kind         TaskType         `json:"kind"`
	State        TaskDesiredState `json:"state"`
	CancelReason string           `json:"cancelReason,omitempty"`
	TargetRef    TaskTargetRef    `json:"targetRef"`
	RetryOf      string           `json:"retryOf,omitempty"`
}

// TaskStatus reports the full asynchronous lifecycle of a core Task.
type TaskStatus struct {
	ObservedGeneration int64              `json:"observedGeneration"`
	Phase              TaskPhase          `json:"phase"`
	Stage              string             `json:"stage,omitempty"`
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

// Task is an asynchronous state-machine resource representing a single cancellable core platform/tenant execution.
type Task struct {
	metav1.TypeMeta `json:",inline"`
	Metadata        metav1.ObjectMeta `json:"metadata"`
	Spec            TaskSpec          `json:"spec"`
	Status          TaskStatus        `json:"status,omitempty"`
}

func (t *Task) GetTypeMeta() *metav1.TypeMeta     { return &t.TypeMeta }
func (t *Task) GetObjectMeta() *metav1.ObjectMeta { return &t.Metadata }

// TaskState is the flattened subresource payload for PUT .../tasks/{name}/state.
type TaskState struct {
	metav1.TypeMeta `json:",inline"`
	Metadata        metav1.ObjectMeta `json:"metadata"`
	State           TaskDesiredState  `json:"state"`
	Reason          string            `json:"reason,omitempty"`
}

func (s *TaskState) GetTypeMeta() *metav1.TypeMeta     { return &s.TypeMeta }
func (s *TaskState) GetObjectMeta() *metav1.ObjectMeta { return &s.Metadata }

// TaskLogChunk is the flattened subresource payload for POST .../tasks/{name}/log.
type TaskLogChunk struct {
	metav1.TypeMeta `json:",inline"`
	Metadata        metav1.ObjectMeta `json:"metadata"`
	Action          TaskLogAction     `json:"action"`
	Lines           []string          `json:"lines,omitempty"`
}

func (l *TaskLogChunk) GetTypeMeta() *metav1.TypeMeta     { return &l.TypeMeta }
func (l *TaskLogChunk) GetObjectMeta() *metav1.ObjectMeta { return &l.Metadata }

// GenerateCoreTaskName returns a unique Task identifier prefixed with "tsk-".
func GenerateCoreTaskName() string {
	var raw [6]byte
	_, _ = rand.Read(raw[:])
	return fmt.Sprintf("tsk-%x-%s", time.Now().UTC().UnixMilli()&0xffffffff, hex.EncodeToString(raw[:]))
}

// CoreTaskLogKey returns the canonical tasklog key for a core Task.
// When an instance UID label is present, it matches InstanceTaskLogKey so legacy and new endpoints share one stream.
func CoreTaskLogKey(tenant, taskName, instanceUID string) string {
	if uid := strings.TrimSpace(instanceUID); uid != "" {
		return "inst:" + uid + ":" + strings.TrimSpace(taskName)
	}
	scope := strings.TrimSpace(tenant)
	if scope == "" {
		scope = "_"
	}
	return "core.task:" + scope + ":" + strings.TrimSpace(taskName)
}

// IsTerminal reports whether a TaskPhase has reached a final state.
func (p TaskPhase) IsTerminal() bool {
	return p == TaskPhaseSucceeded || p == TaskPhaseFailed || p == TaskPhaseCancelled
}

func (t *Task) DefaultMeta() {
	t.TypeMeta = metav1.TypeMeta{APIVersion: GroupVersion, Kind: KindTask}
	t.Metadata.Name = strings.TrimSpace(t.Metadata.Name)
	if t.Metadata.Name == "" {
		t.Metadata.Name = GenerateCoreTaskName()
	}
	t.Metadata.Tenant = strings.TrimSpace(t.Metadata.Tenant)
	if t.Spec.State == "" {
		t.Spec.State = TaskStateActive
	}
	t.Spec.TargetRef.Kind = strings.TrimSpace(t.Spec.TargetRef.Kind)
	t.Spec.TargetRef.Tenant = strings.TrimSpace(t.Spec.TargetRef.Tenant)
	if t.Spec.TargetRef.Tenant == "" && t.Metadata.Tenant != "" {
		t.Spec.TargetRef.Tenant = t.Metadata.Tenant
	}
	t.Spec.TargetRef.Name = strings.TrimSpace(t.Spec.TargetRef.Name)
	if t.Status.Phase == "" {
		t.Status.Phase = TaskPhasePending
	}
}

func (t *Task) Validate() error {
	if !validCoreTaskNameRe.MatchString(t.Metadata.Name) || strings.Contains(t.Metadata.Name, "..") {
		return fmt.Errorf("task metadata.name %q is invalid", t.Metadata.Name)
	}
	switch t.Spec.Kind {
	case TaskTypeBackupCreate, TaskTypeBackupRestore, TaskTypeScheduleRun, TaskTypePrewarm:
	default:
		return fmt.Errorf("unsupported core task spec.kind %q", t.Spec.Kind)
	}
	if t.Spec.State != TaskStateActive && t.Spec.State != TaskStateCancelled {
		return fmt.Errorf("unsupported task spec.state %q", t.Spec.State)
	}
	if strings.TrimSpace(t.Spec.TargetRef.Name) == "" {
		return errors.New("task spec.targetRef.name is required")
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
		l.Action = TaskLogActionAppend
	}
}

func (l *TaskLogChunk) Validate() error {
	switch l.Action {
	case TaskLogActionReset, TaskLogActionAppend, TaskLogActionComplete:
		return nil
	default:
		return fmt.Errorf("unsupported task log action %q", l.Action)
	}
}
