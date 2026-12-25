package setting

import (
	"net/http"

	corev1 "github.com/smartcat999/game-panel-cloud/pkg/apis/core/v1"
	metav1 "github.com/smartcat999/game-panel-cloud/pkg/apis/meta/v1"
	apiruntime "github.com/smartcat999/game-panel-cloud/pkg/apiserver/runtime"
	settingmodel "github.com/smartcat999/game-panel-cloud/pkg/models/core/setting"
)

func init() {
	apiruntime.Register("core.gamepanel.io/v1/settings", AddToContainer)
}

func AddToContainer(deps apiruntime.Dependencies, c *apiruntime.Container) {
	h := newHandler(settingmodel.NewOperator(deps.DB, deps.MQ, nil))
	ws := apiruntime.NewWebService(corev1.GroupVersion, "PlatformSetting")

	ws.Route(ws.GET("/settings").
		To(h.ListSettings).
		Doc("List cluster-scoped runtime integration settings").
		Writes(metav1.List[*corev1.PlatformSetting]{}).
		Returns(http.StatusOK, "OK", metav1.List[*corev1.PlatformSetting]{}))

	ws.Route(ws.GET("/settings/{name}").
		To(h.GetSetting).
		Doc("Get a cluster-scoped runtime integration setting by name").
		Param(ws.PathParameter("name", "Setting group name (storage or observability)")).
		Writes(corev1.PlatformSetting{}).
		Returns(http.StatusOK, "OK", corev1.PlatformSetting{}))

	ws.Route(ws.PUT("/settings/{name}").
		To(h.UpdateSetting).
		Doc("Update and hot-reload a runtime integration setting").
		Param(ws.PathParameter("name", "Setting group name (storage or observability)")).
		Reads(corev1.PlatformSetting{}).
		Writes(corev1.PlatformSetting{}).
		Returns(http.StatusOK, "OK", corev1.PlatformSetting{}))

	ws.Route(ws.PATCH("/settings/{name}").
		To(h.PatchSetting).
		Doc("Partially update and hot-reload a runtime integration setting").
		Param(ws.PathParameter("name", "Setting group name (storage or observability)")).
		Reads(corev1.PlatformSetting{}).
		Writes(corev1.PlatformSetting{}).
		Returns(http.StatusOK, "OK", corev1.PlatformSetting{}))

	ws.Route(ws.DELETE("/settings/{name}").
		To(h.DeleteSetting).
		Doc("Reset a runtime integration setting back to environment/default values").
		Param(ws.PathParameter("name", "Setting group name (storage or observability)")).
		Returns(http.StatusNoContent, "No Content", nil))

	ws.Route(ws.POST("/settings/{name}/test").
		To(h.TestSetting).
		Doc("Probe connectivity of candidate runtime integration settings without saving").
		Param(ws.PathParameter("name", "Setting group name (storage or observability)")).
		Reads(corev1.PlatformSetting{}).
		Writes(corev1.PlatformSettingTestResult{}).
		Returns(http.StatusOK, "OK", corev1.PlatformSettingTestResult{}))

	c.Add(ws)
}
