package cloudbinding

import (
	"net/http"

	corev1 "github.com/smartcat999/game-panel-cloud/pkg/apis/core/v1"
	metav1 "github.com/smartcat999/game-panel-cloud/pkg/apis/meta/v1"
	apiruntime "github.com/smartcat999/game-panel-cloud/pkg/apiserver/runtime"
	cbmodel "github.com/smartcat999/game-panel-cloud/pkg/models/core/cloudbinding"
)

func init() {
	apiruntime.Register("core.gamepanel.io/v1/cloudbindings", AddToContainer)
}

func AddToContainer(deps apiruntime.Dependencies, c *apiruntime.Container) {
	h := newHandler(cbmodel.NewOperator(deps.DB, deps.MQ), deps.MQ)
	ws := apiruntime.NewWebService(corev1.GroupVersion, corev1.KindCloudBinding)

	ws.Route(ws.GET("/cloudbindings").To(h.ListCloudBindings).
		Doc("List cluster-scoped CloudBindings").
		Param(ws.QueryParameter("watch", "Watch for real-time resource changes (true/false)").DataType("boolean")).
		WithListOptions().
		Writes(metav1.List[*corev1.CloudBinding]{}).
		Returns(http.StatusOK, "OK", metav1.List[*corev1.CloudBinding]{}))

	ws.Route(ws.POST("/cloudbindings").To(h.CreateCloudBinding).
		Doc("Create a CloudBinding to connect this Lite instance to GamePanel Cloud").
		Reads(corev1.CloudBinding{}).
		Writes(corev1.CloudBinding{}).
		Returns(http.StatusCreated, "Created", corev1.CloudBinding{}))

	ws.Route(ws.GET("/cloudbindings/{name}").To(h.GetCloudBinding).
		Doc("Get a CloudBinding by name").
		Param(ws.PathParameter("name", "CloudBinding name")).
		Writes(corev1.CloudBinding{}).
		Returns(http.StatusOK, "OK", corev1.CloudBinding{}))

	ws.Route(ws.PUT("/cloudbindings/{name}").To(h.UpdateCloudBinding).
		Doc("Replace a CloudBinding spec by name").
		Param(ws.PathParameter("name", "CloudBinding name")).
		Reads(corev1.CloudBinding{}).
		Writes(corev1.CloudBinding{}).
		Returns(http.StatusOK, "OK", corev1.CloudBinding{}))

	ws.Route(ws.PATCH("/cloudbindings/{name}").To(h.PatchCloudBinding).
		Doc("Partially update a CloudBinding (JSON Merge Patch)").
		Param(ws.PathParameter("name", "CloudBinding name")).
		Reads(corev1.CloudBinding{}).
		Writes(corev1.CloudBinding{}).
		Returns(http.StatusOK, "OK", corev1.CloudBinding{}))

	ws.Route(ws.DELETE("/cloudbindings/{name}").To(h.DeleteCloudBinding).
		Doc("Delete a CloudBinding and disconnect from GamePanel Cloud").
		Param(ws.PathParameter("name", "CloudBinding name")).
		Returns(http.StatusNoContent, "No Content", nil))

	registerStatusRoutes(ws, h)
	c.Add(ws)
}

func registerStatusRoutes(ws *apiruntime.WebService, h *handler) {
	ws.Route(ws.GET("/cloudbindings/{name}/status").To(h.GetCloudBinding).
		Doc("Get a CloudBinding status subresource").
		Param(ws.PathParameter("name", "CloudBinding name")).
		Writes(corev1.CloudBinding{}).
		Returns(http.StatusOK, "OK", corev1.CloudBinding{}))

	ws.Route(ws.PUT("/cloudbindings/{name}/status").To(h.UpdateCloudBindingStatus).
		Doc("Replace a CloudBinding status subresource").
		Param(ws.PathParameter("name", "CloudBinding name")).
		Reads(corev1.CloudBinding{}).
		Writes(corev1.CloudBinding{}).
		Returns(http.StatusOK, "OK", corev1.CloudBinding{}))

	ws.Route(ws.PATCH("/cloudbindings/{name}/status").To(h.UpdateCloudBindingStatus).
		Doc("Patch a CloudBinding status subresource").
		Param(ws.PathParameter("name", "CloudBinding name")).
		Reads(corev1.CloudBinding{}).
		Writes(corev1.CloudBinding{}).
		Returns(http.StatusOK, "OK", corev1.CloudBinding{}))
}
