package task

import (
	"net/http"

	corev1 "github.com/smartcat999/game-panel-cloud/pkg/apis/core/v1"
	metav1 "github.com/smartcat999/game-panel-cloud/pkg/apis/meta/v1"
	apiruntime "github.com/smartcat999/game-panel-cloud/pkg/apiserver/runtime"
	taskmodel "github.com/smartcat999/game-panel-cloud/pkg/models/core/task"
)

func init() {
	apiruntime.Register("core.gamepanel.io/v1/tasks", AddToContainer)
}

func AddToContainer(deps apiruntime.Dependencies, c *apiruntime.Container) {
	h := &handler{op: taskmodel.NewOperator(deps.DB, deps.MQ, deps.Cache), mq: deps.MQ}
	ws := apiruntime.NewWebService(corev1.GroupVersion, corev1.KindTask)

	registerClusterRoutes(ws, h)
	registerTenantRoutes(ws, h)
	c.Add(ws)
}

func registerClusterRoutes(ws *apiruntime.WebService, h *handler) {
	ws.Route(ws.GET("/tasks").To(h.ListTasks).Doc("List cluster-wide Tasks").
		Param(ws.QueryParameter("watch", "Watch for real-time changes").DataType("boolean")).
		WithListOptions().Writes(metav1.List[*corev1.Task]{}).
		Returns(http.StatusOK, "OK", metav1.List[*corev1.Task]{}))

	ws.Route(ws.POST("/tasks").To(h.CreateTask).Doc("Create a cluster-scoped Task").
		Reads(corev1.Task{}).Writes(corev1.Task{}).
		Returns(http.StatusCreated, "Created", corev1.Task{}))

	ws.Route(ws.GET("/tasks/{name}").To(h.GetTask).Doc("Get a cluster-scoped Task").
		Param(ws.PathParameter("name", "Task identifier")).Writes(corev1.Task{}).
		Returns(http.StatusOK, "OK", corev1.Task{}))

	ws.Route(ws.PUT("/tasks/{name}").To(h.UpdateTask).Doc("Replace a cluster-scoped Task spec").
		Param(ws.PathParameter("name", "Task identifier")).Reads(corev1.Task{}).Writes(corev1.Task{}).
		Returns(http.StatusOK, "OK", corev1.Task{}))

	ws.Route(ws.PATCH("/tasks/{name}").To(h.PatchTask).Doc("Patch a cluster-scoped Task").
		Param(ws.PathParameter("name", "Task identifier")).Reads(corev1.Task{}).Writes(corev1.Task{}).
		Returns(http.StatusOK, "OK", corev1.Task{}))

	ws.Route(ws.DELETE("/tasks/{name}").To(h.DeleteTask).Doc("Delete a cluster-scoped Task").
		Param(ws.PathParameter("name", "Task identifier")).Returns(http.StatusNoContent, "No Content", nil))

	registerTaskSubresources(ws, h, "/tasks/{name}")
}

func registerTenantRoutes(ws *apiruntime.WebService, h *handler) {
	ws.Route(ws.GET("/tenants/{tenant}/tasks").To(h.ListTasks).Doc("List tenant-scoped Tasks").
		Param(ws.PathParameter("tenant", "Tenant workspace name")).
		Param(ws.QueryParameter("watch", "Watch for real-time changes").DataType("boolean")).
		WithListOptions().Writes(metav1.List[*corev1.Task]{}).
		Returns(http.StatusOK, "OK", metav1.List[*corev1.Task]{}))

	ws.Route(ws.POST("/tenants/{tenant}/tasks").To(h.CreateTask).Doc("Create a tenant-scoped Task").
		Param(ws.PathParameter("tenant", "Tenant workspace name")).
		Reads(corev1.Task{}).Writes(corev1.Task{}).
		Returns(http.StatusCreated, "Created", corev1.Task{}))

	ws.Route(ws.GET("/tenants/{tenant}/tasks/{name}").To(h.GetTask).Doc("Get a tenant-scoped Task").
		Param(ws.PathParameter("tenant", "Tenant workspace name")).
		Param(ws.PathParameter("name", "Task identifier")).Writes(corev1.Task{}).
		Returns(http.StatusOK, "OK", corev1.Task{}))

	ws.Route(ws.PUT("/tenants/{tenant}/tasks/{name}").To(h.UpdateTask).Doc("Replace a tenant-scoped Task spec").
		Param(ws.PathParameter("tenant", "Tenant workspace name")).
		Param(ws.PathParameter("name", "Task identifier")).Reads(corev1.Task{}).Writes(corev1.Task{}).
		Returns(http.StatusOK, "OK", corev1.Task{}))

	ws.Route(ws.PATCH("/tenants/{tenant}/tasks/{name}").To(h.PatchTask).Doc("Patch a tenant-scoped Task").
		Param(ws.PathParameter("tenant", "Tenant workspace name")).
		Param(ws.PathParameter("name", "Task identifier")).Reads(corev1.Task{}).Writes(corev1.Task{}).
		Returns(http.StatusOK, "OK", corev1.Task{}))

	ws.Route(ws.DELETE("/tenants/{tenant}/tasks/{name}").To(h.DeleteTask).Doc("Delete a tenant-scoped Task").
		Param(ws.PathParameter("tenant", "Tenant workspace name")).
		Param(ws.PathParameter("name", "Task identifier")).Returns(http.StatusNoContent, "No Content", nil))

	registerTaskSubresources(ws, h, "/tenants/{tenant}/tasks/{name}")
}

func registerTaskSubresources(ws *apiruntime.WebService, h *handler, base string) {
	ws.Route(ws.PUT(base+"/"+corev1.SubresourceState).To(h.UpdateTaskState).Doc("Update desired Task state (e.g. Cancelled)").
		Reads(corev1.TaskState{}).Writes(corev1.Task{}).Returns(http.StatusOK, "OK", corev1.Task{}))

	ws.Route(ws.GET(base+"/status").To(h.GetTask).Doc("Get Task status").
		Writes(corev1.Task{}).Returns(http.StatusOK, "OK", corev1.Task{}))

	ws.Route(ws.PUT(base+"/status").To(h.UpdateTaskStatus).Doc("Replace Task status").
		Reads(corev1.Task{}).Writes(corev1.Task{}).Returns(http.StatusOK, "OK", corev1.Task{}))

	ws.Route(ws.PATCH(base+"/status").To(h.UpdateTaskStatus).Doc("Patch Task status").
		Reads(corev1.Task{}).Writes(corev1.Task{}).Returns(http.StatusOK, "OK", corev1.Task{}))

	ws.Route(ws.GET(base+"/"+corev1.SubresourceLog).To(h.StreamTaskLogs).Doc("Stream Task logs").
		Param(ws.QueryParameter("follow", "Follow log stream in real time").DataType("boolean")).
		Param(ws.QueryParameter("tailLines", "Number of historical lines to return").DataType("integer")).
		Returns(http.StatusOK, "OK", nil))

	ws.Route(ws.POST(base+"/"+corev1.SubresourceLog).To(h.AppendTaskLogs).Doc("Append Task logs").
		Reads(corev1.TaskLogChunk{}).Returns(http.StatusNoContent, "No Content", nil))
}
