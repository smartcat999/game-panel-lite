package runtime

import (
	"testing"

	corev1 "github.com/smartcat999/game-panel-cloud/pkg/apis/core/v1"
)

func TestBuildDockerPortBindingsRejectsUnassignedPublishedPort(t *testing.T) {
	_, _, err := buildDockerPortBindings([]corev1.InstancePort{
		{TargetPort: 25565, PublishedPort: 0, Protocol: corev1.ProtocolTCP},
	})
	if err == nil {
		t.Fatal("expected error for unassigned publishedPort 0, got nil")
	}

	exposed, bindings, err := buildDockerPortBindings([]corev1.InstancePort{
		{TargetPort: 25565, PublishedPort: 30001, Protocol: corev1.ProtocolTCP},
	})
	if err != nil {
		t.Fatalf("unexpected error for valid port: %v", err)
	}
	if len(exposed) != 1 || len(bindings) != 1 {
		t.Fatalf("expected 1 exposed port and 1 binding, got %d / %d", len(exposed), len(bindings))
	}
}
