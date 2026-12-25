package v1

import (
	"testing"

	metav1 "github.com/smartcat999/game-panel-cloud/pkg/apis/meta/v1"
)

func TestEffectiveNodeAllocatableOverridesSpecReserved(t *testing.T) {
	capList := ResourceList{
		ResourceCPU:     "16000m",
		ResourceMemory:  "30Gi",
		ResourceStorage: "1000Gi",
	}
	agentAlloc := ResourceList{
		ResourceCPU:     "14000m",
		ResourceMemory:  "22Gi",
		ResourceStorage: "995Gi",
	}
	got := EffectiveNodeAllocatable(capList, agentAlloc, ResourceList{
		ResourceCPU:    "1",
		ResourceMemory: "2Gi",
	})
	if got.CPUMillicores() != 15000 {
		t.Fatalf("expected 15000m allocatable cpu, got %d", got.CPUMillicores())
	}
	if got.MemoryBytes() != 28<<30 {
		t.Fatalf("expected 28Gi allocatable memory, got %d", got.MemoryBytes())
	}
	if got.StorageBytes() != 995<<30 {
		t.Fatalf("expected untouched 995Gi allocatable storage, got %d", got.StorageBytes())
	}

	zero := EffectiveNodeAllocatable(capList, agentAlloc, ResourceList{
		ResourceMemory: "0",
	})
	if zero.MemoryBytes() != 30<<30 {
		t.Fatalf("expected explicit 0 reserved memory to expose full 30Gi, got %d", zero.MemoryBytes())
	}
}

func TestNodeSpecReservedValidation(t *testing.T) {
	valid := &Node{
		Metadata: metav1.ObjectMeta{Name: "node-um773"},
		Spec: NodeSpec{
			Reserved: ResourceList{ResourceCPU: " 500m ", ResourceMemory: " 2Gi ", ResourceStorage: " 0 "},
		},
	}
	valid.DefaultMeta()
	if err := valid.Validate(); err != nil {
		t.Fatalf("expected valid node reserved spec, got %v", err)
	}
	if valid.Spec.Reserved[ResourceMemory] != "2Gi" {
		t.Fatalf("expected trimmed memory quantity, got %q", valid.Spec.Reserved[ResourceMemory])
	}

	invalid := &Node{
		Metadata: metav1.ObjectMeta{Name: "node-um773"},
		Spec:     NodeSpec{Reserved: ResourceList{ResourceMemory: "-2Gi"}},
	}
	if err := invalid.Validate(); err == nil {
		t.Fatalf("expected negative spec.reserved.memory to fail validation")
	}
}
