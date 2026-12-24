package runtime

import (
	"slices"
	"testing"

	"github.com/docker/go-connections/nat"

	corev1 "github.com/smartcat999/game-panel-cloud/pkg/apis/core/v1"
)

func TestBuildDockerPortBindingsRejectsUnassignedPublishedPort(t *testing.T) {
	_, _, err := buildDockerPortBindings([]corev1.InstancePort{
		{TargetPort: 25565, PublishedPort: 0, Protocol: corev1.ProtocolTCP},
	}, false)
	if err == nil {
		t.Fatal("expected error for unassigned publishedPort 0, got nil")
	}

	exposed, bindings, err := buildDockerPortBindings([]corev1.InstancePort{
		{TargetPort: 25565, PublishedPort: 30001, Protocol: corev1.ProtocolTCP},
	}, false)
	if err != nil {
		t.Fatalf("unexpected error for valid port: %v", err)
	}
	if len(exposed) != 1 || len(bindings) != 1 {
		t.Fatalf("expected 1 exposed port and 1 binding, got %d / %d", len(exposed), len(bindings))
	}
	if _, ok := bindings[nat.Port("25565/tcp")]; !ok {
		t.Fatalf("expected target port 25565/tcp binding when syncPorts=false, got %+v", bindings)
	}
}

func TestSyncContainerPortsAlignsContainerPortAndInjectsEnv(t *testing.T) {
	inst := &corev1.Instance{
		Spec: corev1.InstanceSpec{
			Env: map[string]string{
				corev1.EnvSyncContainerPorts: "true",
			},
			Ports: []corev1.InstancePort{
				{Name: "master", TargetPort: 10999, PublishedPort: 20562, Protocol: corev1.ProtocolUDP},
				{Name: "caves", TargetPort: 11000, PublishedPort: 21574, Protocol: corev1.ProtocolUDP},
			},
		},
	}

	exposed, bindings, err := buildDockerPortBindings(inst.Spec.Ports, syncContainerPorts(inst))
	if err != nil {
		t.Fatalf("buildDockerPortBindings failed: %v", err)
	}
	if len(exposed) != 2 {
		t.Fatalf("expected 2 exposed ports, got %d", len(exposed))
	}
	for _, want := range []nat.Port{"20562/udp", "21574/udp"} {
		if _, ok := bindings[want]; !ok {
			t.Fatalf("expected synced container port %s in bindings, got %+v", want, bindings)
		}
	}
	if err := verifyDockerPortMap(bindings, inst.Spec.Ports, true); err != nil {
		t.Fatalf("verifyDockerPortMap failed for synced ports: %v", err)
	}

	env := buildDockerContainerEnv(inst)
	for _, want := range []string{"GP_PORT_MASTER=20562", "GP_PORT_CAVES=21574"} {
		if !slices.Contains(env, want) {
			t.Fatalf("expected %q in container env, got %v", want, env)
		}
	}
}
