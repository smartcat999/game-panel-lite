package v1

import (
	"context"

	corev1 "github.com/smartcat999/game-panel-cloud/pkg/apis/core/v1"
	metav1 "github.com/smartcat999/game-panel-cloud/pkg/apis/meta/v1"
	"github.com/smartcat999/game-panel-cloud/pkg/client/rest"
)

const coreTaskResource = corev1.ResourceTasks + "." + corev1.GroupName

// TaskInterface provides typed access to core.gamepanel.io/v1 Task resources.
type TaskInterface interface {
	Get(ctx context.Context, name string) (*corev1.Task, error)
	List(ctx context.Context, opts rest.ListOptions) (*metav1.List[corev1.Task], error)
	Create(ctx context.Context, obj *corev1.Task) (*corev1.Task, error)
	Update(ctx context.Context, obj *corev1.Task) (*corev1.Task, error)
	UpdateState(ctx context.Context, name string, req *corev1.TaskState) (*corev1.Task, error)
	UpdateStatus(ctx context.Context, obj *corev1.Task) (*corev1.Task, error)
	Delete(ctx context.Context, name string) error
	PushLogs(ctx context.Context, name string, chunk *corev1.TaskLogChunk) error
}

type tasks struct {
	rest   rest.Interface
	tenant string
}

func newTasks(r rest.Interface, tenant string) *tasks {
	return &tasks{rest: r, tenant: tenant}
}

func (c *tasks) Get(ctx context.Context, name string) (*corev1.Task, error) {
	var out corev1.Task
	if err := c.rest.Get(ctx, coreTaskResource, c.tenant, name, &out); err != nil {
		return nil, err
	}
	return &out, nil
}

func (c *tasks) List(ctx context.Context, opts rest.ListOptions) (*metav1.List[corev1.Task], error) {
	var out metav1.List[corev1.Task]
	if err := c.rest.List(ctx, coreTaskResource, c.tenant, opts, &out); err != nil {
		return nil, err
	}
	return &out, nil
}

func (c *tasks) Create(ctx context.Context, obj *corev1.Task) (*corev1.Task, error) {
	cp := *obj
	if c.tenant != "" && cp.Metadata.Tenant == "" {
		cp.Metadata.Tenant = c.tenant
	}
	var out corev1.Task
	if err := c.rest.Create(ctx, &cp, &out); err != nil {
		return nil, err
	}
	return &out, nil
}

func (c *tasks) Update(ctx context.Context, obj *corev1.Task) (*corev1.Task, error) {
	cp := *obj
	if c.tenant != "" && cp.Metadata.Tenant == "" {
		cp.Metadata.Tenant = c.tenant
	}
	var out corev1.Task
	if err := c.rest.Update(ctx, &cp, &out); err != nil {
		return nil, err
	}
	return &out, nil
}

func (c *tasks) UpdateState(ctx context.Context, name string, req *corev1.TaskState) (*corev1.Task, error) {
	var out corev1.Task
	if err := c.rest.PutSubresource(ctx, coreTaskResource, c.tenant, name, corev1.SubresourceState, req, &out); err != nil {
		return nil, err
	}
	return &out, nil
}

func (c *tasks) UpdateStatus(ctx context.Context, obj *corev1.Task) (*corev1.Task, error) {
	cp := *obj
	if c.tenant != "" && cp.Metadata.Tenant == "" {
		cp.Metadata.Tenant = c.tenant
	}
	var out corev1.Task
	if err := c.rest.UpdateStatus(ctx, &cp, &out); err != nil {
		return nil, err
	}
	return &out, nil
}

func (c *tasks) Delete(ctx context.Context, name string) error {
	return c.rest.Delete(ctx, coreTaskResource, c.tenant, name)
}

func (c *tasks) PushLogs(ctx context.Context, name string, chunk *corev1.TaskLogChunk) error {
	return c.rest.PostSubresource(ctx, coreTaskResource, c.tenant, name, corev1.SubresourceLog, chunk, nil)
}
