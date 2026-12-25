package v1

import (
	"context"

	metav1 "github.com/smartcat999/game-panel-cloud/pkg/apis/meta/v1"
	registryv1 "github.com/smartcat999/game-panel-cloud/pkg/apis/registry/v1"
	"github.com/smartcat999/game-panel-cloud/pkg/client/rest"
)

// TaskInterface provides typed access to cluster-scoped registry Task resources.
type TaskInterface interface {
	Get(ctx context.Context, name string) (*registryv1.Task, error)
	List(ctx context.Context, opts rest.ListOptions) (*metav1.List[registryv1.Task], error)
	Create(ctx context.Context, obj *registryv1.Task) (*registryv1.Task, error)
	Update(ctx context.Context, obj *registryv1.Task) (*registryv1.Task, error)
	UpdateState(ctx context.Context, name string, req *registryv1.TaskState) (*registryv1.Task, error)
	UpdateStatus(ctx context.Context, obj *registryv1.Task) (*registryv1.Task, error)
	Patch(ctx context.Context, name string, patchData []byte) (*registryv1.Task, error)
	Delete(ctx context.Context, name string) error
	PushLogs(ctx context.Context, name string, chunk *registryv1.TaskLogChunk) error
}

type tasks struct {
	rest rest.Interface
}

func newTasks(r rest.Interface) *tasks {
	return &tasks{rest: r}
}

const registryTaskResource = registryv1.ResourceTasks + "." + registryv1.GroupName

func (c *tasks) Get(ctx context.Context, name string) (*registryv1.Task, error) {
	var out registryv1.Task
	if err := c.rest.Get(ctx, registryTaskResource, "", name, &out); err != nil {
		return nil, err
	}
	return &out, nil
}

func (c *tasks) List(ctx context.Context, opts rest.ListOptions) (*metav1.List[registryv1.Task], error) {
	var out metav1.List[registryv1.Task]
	if err := c.rest.List(ctx, registryTaskResource, "", opts, &out); err != nil {
		return nil, err
	}
	return &out, nil
}

func (c *tasks) Create(ctx context.Context, obj *registryv1.Task) (*registryv1.Task, error) {
	var out registryv1.Task
	if err := c.rest.Create(ctx, obj, &out); err != nil {
		return nil, err
	}
	return &out, nil
}

func (c *tasks) Update(ctx context.Context, obj *registryv1.Task) (*registryv1.Task, error) {
	var out registryv1.Task
	if err := c.rest.Update(ctx, obj, &out); err != nil {
		return nil, err
	}
	return &out, nil
}

func (c *tasks) UpdateState(ctx context.Context, name string, req *registryv1.TaskState) (*registryv1.Task, error) {
	var out registryv1.Task
	if err := c.rest.PutSubresource(ctx, registryTaskResource, "", name, registryv1.SubresourceState, req, &out); err != nil {
		return nil, err
	}
	return &out, nil
}

func (c *tasks) UpdateStatus(ctx context.Context, obj *registryv1.Task) (*registryv1.Task, error) {
	var out registryv1.Task
	if err := c.rest.UpdateStatus(ctx, obj, &out); err != nil {
		return nil, err
	}
	return &out, nil
}

func (c *tasks) Patch(ctx context.Context, name string, patchData []byte) (*registryv1.Task, error) {
	var out registryv1.Task
	if err := c.rest.Patch(ctx, registryTaskResource, "", name, patchData, &out); err != nil {
		return nil, err
	}
	return &out, nil
}

func (c *tasks) Delete(ctx context.Context, name string) error {
	return c.rest.Delete(ctx, registryTaskResource, "", name)
}

func (c *tasks) PushLogs(ctx context.Context, name string, chunk *registryv1.TaskLogChunk) error {
	return c.rest.PostSubresource(ctx, registryTaskResource, "", name, registryv1.SubresourceLog, chunk, nil)
}
