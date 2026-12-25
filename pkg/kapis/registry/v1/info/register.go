package info

import (
	"net/http"

	registryv1 "github.com/smartcat999/game-panel-cloud/pkg/apis/registry/v1"
	apiruntime "github.com/smartcat999/game-panel-cloud/pkg/apiserver/runtime"
	artifactmodel "github.com/smartcat999/game-panel-cloud/pkg/models/registry/artifact"
	repositorymodel "github.com/smartcat999/game-panel-cloud/pkg/models/registry/repository"
)

func init() {
	apiruntime.Register("registry.gamepanel.io/v1/info", AddToContainer)
}

func AddToContainer(deps apiruntime.Dependencies, c *apiruntime.Container) {
	h := &handler{
		repos:     repositorymodel.NewOperator(deps.DB, deps.MQ),
		artifacts: artifactmodel.NewOperator(deps.DB, deps.MQ, deps.Cache),
	}
	ws := apiruntime.NewWebService(registryv1.GroupVersion, registryv1.KindRegistryInfo)

	ws.Route(ws.GET("/info").To(h.GetInfo).
		Doc("Discover Registry version, access policy, and caller permissions").
		Writes(registryv1.RegistryInfo{}).
		Returns(http.StatusOK, "OK", registryv1.RegistryInfo{}))

	c.Add(ws)
}
