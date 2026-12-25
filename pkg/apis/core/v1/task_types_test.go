package v1

import (
	"strings"
	"testing"
)

func TestCoreTaskDefaultAndValidate(t *testing.T) {
	taskObj := &Task{
		Spec: TaskSpec{
			Kind:      TaskTypeBackupCreate,
			TargetRef: TaskTargetRef{Kind: "Instance", Name: "mc-01"},
		},
	}
	taskObj.DefaultMeta()
	if !strings.HasPrefix(taskObj.Metadata.Name, "tsk-") {
		t.Fatalf("expected generated tsk- prefix, got %q", taskObj.Metadata.Name)
	}
	if taskObj.Spec.State != TaskStateActive || taskObj.Status.Phase != TaskPhasePending {
		t.Fatalf("unexpected defaults: %+v / %+v", taskObj.Spec, taskObj.Status)
	}
	if err := taskObj.Validate(); err != nil {
		t.Fatalf("expected valid task, got %v", err)
	}
	if key := CoreTaskLogKey("team-a", "bak-op1", "uid-99"); key != "inst:uid-99:bak-op1" {
		t.Fatalf("expected shared instance tasklog key, got %q", key)
	}
	if key := CoreTaskLogKey("", "pw-job-node1", ""); key != "core.task:_:pw-job-node1" {
		t.Fatalf("expected cluster tasklog key, got %q", key)
	}
}
