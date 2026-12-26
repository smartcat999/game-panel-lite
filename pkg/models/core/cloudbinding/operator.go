package cloudbinding

import (
	"context"
	"encoding/json"
	"errors"
	"strings"

	corev1 "github.com/smartcat999/game-panel-cloud/pkg/apis/core/v1"
	metav1 "github.com/smartcat999/game-panel-cloud/pkg/apis/meta/v1"
	"github.com/smartcat999/game-panel-cloud/pkg/config"
	"github.com/smartcat999/game-panel-cloud/pkg/infra/db"
	"github.com/smartcat999/game-panel-cloud/pkg/infra/mq"
	"github.com/smartcat999/game-panel-cloud/pkg/repo"
	cbrepo "github.com/smartcat999/game-panel-cloud/pkg/repo/core/cloudbinding"
)

// Store abstracts persistence for CloudBinding so the operator is unit-testable without PostgreSQL.
type Store interface {
	List(ctx context.Context, opts db.ListOptions) (*metav1.List[*corev1.CloudBinding], error)
	Get(ctx context.Context, name string) (*corev1.CloudBinding, error)
	Create(ctx context.Context, in *corev1.CloudBinding) (*corev1.CloudBinding, error)
	Update(ctx context.Context, in *corev1.CloudBinding) (*corev1.CloudBinding, error)
	UpdateStatus(ctx context.Context, in *corev1.CloudBinding) (*corev1.CloudBinding, error)
	Delete(ctx context.Context, name string) error
}

// Operator manages declarative CRUD and status transitions for CloudBinding resources.
type Operator interface {
	List(ctx context.Context, opts db.ListOptions) (*metav1.List[*corev1.CloudBinding], error)
	Get(ctx context.Context, name string) (*corev1.CloudBinding, error)
	Create(ctx context.Context, in *corev1.CloudBinding) (*corev1.CloudBinding, error)
	Update(ctx context.Context, name string, in *corev1.CloudBinding) (*corev1.CloudBinding, error)
	Patch(ctx context.Context, name string, patch []byte) (*corev1.CloudBinding, error)
	UpdateStatus(ctx context.Context, name string, in *corev1.CloudBinding) (*corev1.CloudBinding, error)
	Delete(ctx context.Context, name string) error
}

type operator struct {
	store Store
	mq    mq.Interface
}

func NewOperator(reg *repo.Registry, bus mq.Interface) Operator {
	return NewOperatorWithStore(cbrepo.NewDB(reg.Pool()), bus)
}

func NewOperatorWithStore(store Store, bus mq.Interface) Operator {
	return &operator{store: store, mq: bus}
}

func (o *operator) List(ctx context.Context, opts db.ListOptions) (*metav1.List[*corev1.CloudBinding], error) {
	return o.store.List(ctx, opts)
}

func (o *operator) Get(ctx context.Context, name string) (*corev1.CloudBinding, error) {
	return o.store.Get(ctx, name)
}

func (o *operator) Create(ctx context.Context, in *corev1.CloudBinding) (*corev1.CloudBinding, error) {
	if in == nil {
		return nil, errors.New("cloudbinding payload is required")
	}
	cp := *in
	if strings.TrimSpace(cp.Spec.CloudURL) == "" {
		cp.Spec.CloudURL = defaultCloudURL()
	}
	cp.DefaultMeta()
	cp.Status = corev1.CloudBindingStatus{Phase: corev1.CloudBindingPhasePending}
	created, err := o.store.Create(ctx, &cp)
	if err != nil {
		return nil, err
	}
	o.publish(ctx, mq.EventCreated, created)
	return created, nil
}

func defaultCloudURL() string {
	if cfg := config.Get(); cfg != nil {
		if u := strings.TrimRight(strings.TrimSpace(cfg.Server.CloudURL), "/"); u != "" {
			return u
		}
	}
	return corev1.DefaultCloudURL
}

func (o *operator) Update(ctx context.Context, name string, in *corev1.CloudBinding) (*corev1.CloudBinding, error) {
	if in == nil {
		return nil, errors.New("cloudbinding payload is required")
	}
	cp := *in
	cp.Metadata.Name = name
	updated, err := o.store.Update(ctx, &cp)
	if err != nil {
		return nil, err
	}
	o.publish(ctx, mq.EventUpdated, updated)
	return updated, nil
}

func (o *operator) Patch(ctx context.Context, name string, patch []byte) (*corev1.CloudBinding, error) {
	existing, err := o.store.Get(ctx, name)
	if err != nil {
		return nil, err
	}
	cp := *existing
	if err := json.Unmarshal(patch, &cp); err != nil {
		return nil, err
	}
	cp.Metadata.Name = name
	cp.Metadata.UID = existing.Metadata.UID
	cp.Metadata.ResourceVersion = existing.Metadata.ResourceVersion
	updated, err := o.store.Update(ctx, &cp)
	if err != nil {
		return nil, err
	}
	o.publish(ctx, mq.EventUpdated, updated)
	return updated, nil
}

func (o *operator) UpdateStatus(ctx context.Context, name string, in *corev1.CloudBinding) (*corev1.CloudBinding, error) {
	if in == nil {
		return nil, errors.New("cloudbinding status payload is required")
	}
	cp := *in
	cp.Metadata.Name = name
	updated, err := o.store.UpdateStatus(ctx, &cp)
	if err != nil {
		return nil, err
	}
	o.publish(ctx, mq.EventStateChanged, updated)
	return updated, nil
}

func (o *operator) Delete(ctx context.Context, name string) error {
	existing, err := o.store.Get(ctx, name)
	if err != nil {
		return err
	}
	if err := o.store.Delete(ctx, name); err != nil {
		return err
	}
	o.publish(ctx, mq.EventDeleted, existing)
	return nil
}

func (o *operator) publish(ctx context.Context, evType mq.EventType, obj *corev1.CloudBinding) {
	if o.mq == nil || obj == nil {
		return
	}
	_ = o.mq.Publish(ctx, mq.TopicCloudBinding, mq.NewEvent(
		evType, corev1.GroupVersion, corev1.KindCloudBinding,
		"", obj.Metadata.Name, obj.Metadata.Generation, obj.Metadata.ResourceVersion,
	))
}
