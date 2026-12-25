package passwordreset

import (
	"net/http"

	iamv1 "github.com/smartcat999/game-panel-cloud/pkg/apis/iam/v1"
	apiruntime "github.com/smartcat999/game-panel-cloud/pkg/apiserver/runtime"
	"github.com/smartcat999/game-panel-cloud/pkg/models/iam/authcode"
)

func init() {
	apiruntime.Register("iam.gamepanel.io/v1/passwordresets", AddToContainer)
}

func AddToContainer(deps apiruntime.Dependencies, c *apiruntime.Container) {
	h := newHandler(authcode.NewOperator(deps.DB, deps.Cache, deps.Sessions, deps.MQ))
	ws := apiruntime.NewWebService(iamv1.GroupVersion, iamv1.KindPasswordReset)

	ws.Route(ws.POST("/passwordresets").
		To(h.CreatePasswordReset).
		Doc("Reset a user password using a verified 6-digit email verification code").
		Reads(iamv1.PasswordReset{}).
		Writes(iamv1.PasswordReset{}).
		Returns(http.StatusOK, "OK", iamv1.PasswordReset{}))

	c.Add(ws)
}
