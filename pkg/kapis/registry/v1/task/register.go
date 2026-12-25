package task

import (
	"net/http"

	metav1 "github.com/smartcat999/game-panel-cloud/pkg/apis/meta/v1"
	registryv1 "github.com/smartcat999/game-panel-cloud/pkg/apis/registry/v1"
	apiruntime "github.com/smartcat999/game-panel-cloud/pkg/apiserver/runtime"
	taskmodel "github.com/smartcat999/game-panel-cloud/pkg/models/registry/task"
)

func init() {
	apiruntime.Register("registry.gamepanel.io/v1/tasks", AddToContainer)
}

func AddToContainer(deps apiruntime.Dependencies, c *apiruntime.Container) {
	h := &handler{op: taskmodel.NewOperator(deps.DB, deps.MQ, deps.Cache), mq: deps.MQ}
	ws := apiruntime.NewWebService(registryv1.GroupVersion, registryv1.KindTask)

	ws.Route(ws.GET("/tasks").To(h.ListTasks).Doc("List Registry Tasks").
		Param(ws.QueryParameter("watch", "Watch for real-time changes").DataType("boolean")).
		WithListOptions().Writes(metav1.List[*registryv1.Task]{}).
		Returns(http.StatusOK, "OK", metav1.List[*registryv1.Task]{}))

	ws.Route(ws.POST("/tasks").To(h.CreateTask).Doc("Create or retry a Registry Task").
		Reads(registryv1.Task{}).Writes(registryv1.Task{}).
		Returns(http.StatusCreated, "Created", registryv1.Task{}))

	ws.Route(ws.GET("/tasks/{name}").To(h.GetTask).Doc("Get a Registry Task by name").
		Param(ws.PathParameter("name", "Task identifier")).
		Writes(registryv1.Task{}).
		Returns(http.StatusOK, "OK", registryv1.Task{}))

	ws.Route(ws.PUT("/tasks/{name}").To(h.UpdateTask).Doc("Replace a Registry Task spec").
		Param(ws.PathParameter("name", "Task identifier")).Reads(registryv1.Task{}).Writes(registryv1.Task{}).
		Returns(http.StatusOK, "OK", registryv1.Task{}))

	ws.Route(ws.PATCH("/tasks/{name}").To(h.PatchTask).Doc("Patch a Registry Task").
		Param(ws.PathParameter("name", "Task identifier")).Reads(registryv1.Task{}).Writes(registryv1.Task{}).
		Returns(http.StatusOK, "OK", registryv1.Task{}))

	ws.Route(ws.DELETE("/tasks/{name}").To(h.DeleteTask).Doc("Delete a Registry Task").
		Param(ws.PathParameter("name", "Task identifier")).Returns(http.StatusNoContent, "No Content", nil))

	registerSubresources(ws, h)
	c.Add(ws)
}

func registerSubresources(ws *apiruntime.WebService, h *handler) {
	ws.Route(ws.PUT("/tasks/{name}/"+registryv1.SubresourceState).To(h.UpdateTaskState).Doc("Update desired Task state (e.g. Cancelled)").
		Param(ws.PathParameter("name", "Task identifier")).Reads(registryv1.TaskState{}).Writes(registryv1.Task{}).
		Returns(http.StatusOK, "OK", registryv1.Task{}))

	ws.Route(ws.GET("/tasks/{name}/status").To(h.GetTask).Doc("Get Task status").
		Param(ws.PathParameter("name", "Task identifier")).Writes(registryv1.Task{}).
		Returns(http.StatusOK, "OK", registryv1.Task{}))

	ws.Route(ws.PUT("/tasks/{name}/status").To(h.UpdateTaskStatus).Doc("Replace Task status").
		Param(ws.PathParameter("name", "Task identifier")).Reads(registryv1.Task{}).Writes(registryv1.Task{}).
		Returns(http.StatusOK, "OK", registryv1.Task{}))

	ws.Route(ws.PATCH("/tasks/{name}/status").To(h.UpdateTaskStatus).Doc("Patch Task status").
		Param(ws.PathParameter("name", "Task identifier")).Reads(registryv1.Task{}).Writes(registryv1.Task{}).
		Returns(http.StatusOK, "OK", registryv1.Task{}))

	ws.Route(ws.GET("/tasks/{name}/"+registryv1.SubresourceLog).To(h.StreamTaskLogs).Doc("Stream Task logs").
		Param(ws.PathParameter("name", "Task identifier")).
		Param(ws.QueryParameter("follow", "Follow log stream in real time").DataType("boolean")).
		Param(ws.QueryParameter("tailLines", "Number of historical lines to return").DataType("integer")).
		Returns(http.StatusOK, "OK", nil))

	ws.Route(ws.POST("/tasks/{name}/"+registryv1.SubresourceLog).To(h.AppendTaskLogs).Doc("Append Task logs").
		Param(ws.PathParameter("name", "Task identifier")).Reads(registryv1.TaskLogChunk{}).
		Returns(http.StatusNoContent, "No Content", nil))
}
