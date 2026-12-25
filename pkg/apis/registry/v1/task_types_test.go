package v1

import (
	"strings"
	"testing"
)

func TestTaskDefaultAndValidate(t *testing.T) {
	taskObj := &Task{
		Spec: TaskSpec{
			TargetRef: TaskTargetRef{Name: "repo.pkg.1.0"},
		},
	}
	taskObj.DefaultMeta()
	if !strings.HasPrefix(taskObj.Metadata.Name, "tsk-") {
		t.Fatalf("expected generated tsk- prefix, got %q", taskObj.Metadata.Name)
	}
	if taskObj.Spec.Kind != TaskKindArtifactSync || taskObj.Spec.State != TaskStateActive || taskObj.Status.Phase != TaskPhasePending {
		t.Fatalf("unexpected defaults: %+v / %+v", taskObj.Spec, taskObj.Status)
	}
	if err := taskObj.Validate(); err != nil {
		t.Fatalf("expected valid task, got %v", err)
	}
	invalid := &Task{}
	invalid.DefaultMeta()
	if err := invalid.Validate(); err == nil {
		t.Fatal("expected validation error when targetRef.name and retryOf are both empty")
	}
}

func TestClassifySyncError(t *testing.T) {
	cases := []struct {
		raw      string
		wantCode string
		forbid   string
	}{
		{`download "https://github.com/tModLoader/tModLoader/releases/download/v2026.10.3.1/tModLoader.zip" returned HTTP 404`, TaskErrorUpstreamNotFound, "Steam"},
		{`download "https://github.com/tModLoader/tModLoader/releases/download/v2026.10.3.1/tModLoader.zip": unexpected EOF`, TaskErrorUpstreamNetwork, "Steam"},
		{`download "https://github.com/foo/bar.zip": context deadline exceeded (Client.Timeout)`, TaskErrorUpstreamTimeout, "Steam"},
		{`steamcmd app_update 343050 failed: exit status 8`, TaskErrorSteamSyncFailed, ""},
		{`put s3 blob: no space left on device`, TaskErrorStorageFull, ""},
	}
	for _, tc := range cases {
		code, summary := ClassifySyncError(tc.raw)
		if code != tc.wantCode {
			t.Fatalf("ClassifySyncError(%q) code=%q want %q", tc.raw, code, tc.wantCode)
		}
		if tc.forbid != "" && strings.Contains(summary, tc.forbid) {
			t.Fatalf("ClassifySyncError(%q) summary=%q must not contain %q", tc.raw, summary, tc.forbid)
		}
	}
}
