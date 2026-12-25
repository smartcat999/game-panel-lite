package token

import (
	"net/http"

	metav1 "github.com/smartcat999/game-panel-cloud/pkg/apis/meta/v1"
	registryv1 "github.com/smartcat999/game-panel-cloud/pkg/apis/registry/v1"
	apiruntime "github.com/smartcat999/game-panel-cloud/pkg/apiserver/runtime"
	tokenmodel "github.com/smartcat999/game-panel-cloud/pkg/models/registry/token"
)

func init() {
	apiruntime.Register("registry.gamepanel.io/v1/tokens", AddToContainer)
}

func AddToContainer(deps apiruntime.Dependencies, c *apiruntime.Container) {
	h := &handler{op: tokenmodel.NewOperator(deps.DB)}
	ws := apiruntime.NewWebService(registryv1.GroupVersion, registryv1.KindToken)

	ws.Route(ws.GET("/tokens").To(h.ListTokens).Doc("List Registry Access Tokens").
		WithListOptions().Writes(metav1.List[*registryv1.Token]{}).
		Returns(http.StatusOK, "OK", metav1.List[*registryv1.Token]{}))

	ws.Route(ws.POST("/tokens").To(h.CreateToken).Doc("Create a Registry Access Token").
		Reads(registryv1.Token{}).Writes(registryv1.Token{}).
		Returns(http.StatusCreated, "Created", registryv1.Token{}))

	ws.Route(ws.GET("/tokens/{name}").To(h.GetToken).Doc("Get a Registry Access Token by name").
		Param(ws.PathParameter("name", "Token name")).Writes(registryv1.Token{}).
		Returns(http.StatusOK, "OK", registryv1.Token{}))

	ws.Route(ws.PUT("/tokens/{name}").To(h.UpdateToken).Doc("Update a Registry Access Token").
		Param(ws.PathParameter("name", "Token name")).Reads(registryv1.Token{}).Writes(registryv1.Token{}).
		Returns(http.StatusOK, "OK", registryv1.Token{}))

	ws.Route(ws.PATCH("/tokens/{name}").To(h.PatchToken).Doc("Patch a Registry Access Token").
		Param(ws.PathParameter("name", "Token name")).Reads(registryv1.Token{}).Writes(registryv1.Token{}).
		Returns(http.StatusOK, "OK", registryv1.Token{}))

	ws.Route(ws.DELETE("/tokens/{name}").To(h.DeleteToken).Doc("Delete a Registry Access Token").
		Param(ws.PathParameter("name", "Token name")).Returns(http.StatusNoContent, "No Content", nil))

	c.Add(ws)
}
