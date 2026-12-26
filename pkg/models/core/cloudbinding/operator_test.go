package cloudbinding

import (
	"context"
	"testing"

	corev1 "github.com/smartcat999/game-panel-cloud/pkg/apis/core/v1"
	metav1 "github.com/smartcat999/game-panel-cloud/pkg/apis/meta/v1"
	"github.com/smartcat999/game-panel-cloud/pkg/infra/db"
)

type memStore struct {
	items map[string]*corev1.CloudBinding
}

func (m *memStore) List(_ context.Context, _ db.ListOptions) (*metav1.List[*corev1.CloudBinding], error) {
	out := make([]*corev1.CloudBinding, 0, len(m.items))
	for _, v := range m.items {
		cp := *v
		out = append(out, &cp)
	}
	return &metav1.List[*corev1.CloudBinding]{
		TypeMeta: metav1.TypeMeta{APIVersion: corev1.GroupVersion, Kind: corev1.KindCloudBindingList},
		Items:    out,
	}, nil
}

func (m *memStore) Get(_ context.Context, name string) (*corev1.CloudBinding, error) {
	v, ok := m.items[name]
	if !ok {
		return nil, db.ErrNotFound
	}
	cp := *v
	return &cp, nil
}

func (m *memStore) Create(_ context.Context, in *corev1.CloudBinding) (*corev1.CloudBinding, error) {
	cp := *in
	cp.DefaultMeta()
	if err := cp.Validate(); err != nil {
		return nil, err
	}
	if _, exists := m.items[cp.Metadata.Name]; exists {
		return nil, db.ErrAlreadyExists
	}
	cp.Metadata.UID = "uid-" + cp.Metadata.Name
	cp.Metadata.ResourceVersion = "1"
	m.items[cp.Metadata.Name] = &cp
	res := cp
	return &res, nil
}

func (m *memStore) Update(_ context.Context, in *corev1.CloudBinding) (*corev1.CloudBinding, error) {
	if _, ok := m.items[in.Metadata.Name]; !ok {
		return nil, db.ErrNotFound
	}
	cp := *in
	cp.DefaultMeta()
	if err := cp.Validate(); err != nil {
		return nil, err
	}
	m.items[cp.Metadata.Name] = &cp
	res := cp
	return &res, nil
}

func (m *memStore) UpdateStatus(_ context.Context, in *corev1.CloudBinding) (*corev1.CloudBinding, error) {
	cur, ok := m.items[in.Metadata.Name]
	if !ok {
		return nil, db.ErrNotFound
	}
	cp := *cur
	cp.Status = in.Status
	m.items[in.Metadata.Name] = &cp
	res := cp
	return &res, nil
}

func (m *memStore) Delete(_ context.Context, name string) error {
	if _, ok := m.items[name]; !ok {
		return db.ErrNotFound
	}
	delete(m.items, name)
	return nil
}

func TestCloudBindingOperatorLifecycle(t *testing.T) {
	op := NewOperatorWithStore(&memStore{items: map[string]*corev1.CloudBinding{}}, nil)

	created, err := op.Create(t.Context(), &corev1.CloudBinding{
		Spec: corev1.CloudBindingSpec{
			CloudURL:   "https://cloud.gamepanel.site/",
			DeviceName: "home-nas",
			AllowRelay: true,
		},
	})
	if err != nil {
		t.Fatalf("Create failed: %v", err)
	}
	if created.Metadata.Name != corev1.DefaultCloudBindingName || created.Spec.CloudURL != "https://cloud.gamepanel.site" {
		t.Fatalf("unexpected created object: %+v", created)
	}

	patched, err := op.Patch(t.Context(), corev1.DefaultCloudBindingName, []byte(`{"spec":{"allowLobby":true}}`))
	if err != nil || !patched.Spec.AllowLobby || !patched.Spec.AllowRelay {
		t.Fatalf("Patch failed: %v %+v", err, patched)
	}

	updated, err := op.UpdateStatus(t.Context(), corev1.DefaultCloudBindingName, &corev1.CloudBinding{
		Status: corev1.CloudBindingStatus{
			Phase:    corev1.CloudBindingPhaseConnected,
			Username: "alice",
		},
	})
	if err != nil || updated.Status.Phase != corev1.CloudBindingPhaseConnected {
		t.Fatalf("UpdateStatus failed: %v %+v", err, updated)
	}

	if err := op.Delete(t.Context(), corev1.DefaultCloudBindingName); err != nil {
		t.Fatalf("Delete failed: %v", err)
	}

	// Empty CloudURL automatically falls back to configured default Cloud URL.
	autoCreated, err := op.Create(t.Context(), &corev1.CloudBinding{
		Spec: corev1.CloudBindingSpec{DeviceName: "home-nas", AllowLobby: true},
	})
	if err != nil {
		t.Fatalf("Create with default CloudURL failed: %v", err)
	}
	if autoCreated.Spec.CloudURL != corev1.DefaultCloudURL {
		t.Fatalf("expected default CloudURL %q, got %q", corev1.DefaultCloudURL, autoCreated.Spec.CloudURL)
	}
}
