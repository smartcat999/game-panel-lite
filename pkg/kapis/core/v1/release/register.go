package release

import (
	"net/http"

	corev1 "github.com/smartcat999/game-panel-cloud/pkg/apis/core/v1"
	apiruntime "github.com/smartcat999/game-panel-cloud/pkg/apiserver/runtime"
	releasemodel "github.com/smartcat999/game-panel-cloud/pkg/models/core/release"
)

func init() {
	apiruntime.Register("core.gamepanel.io/v1/releases", AddToContainer)
}

func AddToContainer(_ apiruntime.Dependencies, c *apiruntime.Container) {
	h := newHandler(releasemodel.NewOperator(nil))
	ws := apiruntime.NewWebService(corev1.GroupVersion, corev1.KindRelease)

	ws.Route(ws.GET("/releases/{name}").
		To(h.GetRelease).
		Doc("Get GamePanel Lite release and update status (use name=latest)").
		Param(ws.PathParameter("name", "Release identifier (latest)")).
		Param(ws.QueryParameter("refresh", "Bypass cache and fetch latest release metadata (true/false)").DataType("boolean")).
		Writes(corev1.Release{}).
		Returns(http.StatusOK, "OK", corev1.Release{}))

	c.Add(ws)
}
