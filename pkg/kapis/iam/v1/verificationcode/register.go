package verificationcode

import (
	"net/http"

	iamv1 "github.com/smartcat999/game-panel-cloud/pkg/apis/iam/v1"
	apiruntime "github.com/smartcat999/game-panel-cloud/pkg/apiserver/runtime"
	"github.com/smartcat999/game-panel-cloud/pkg/models/iam/authcode"
)

func init() {
	apiruntime.Register("iam.gamepanel.io/v1/verificationcodes", AddToContainer)
}

func AddToContainer(deps apiruntime.Dependencies, c *apiruntime.Container) {
	h := newHandler(authcode.NewOperator(deps.DB, deps.Cache, deps.Sessions, deps.MQ))
	ws := apiruntime.NewWebService(iamv1.GroupVersion, iamv1.KindVerificationCode)

	ws.Route(ws.POST("/verificationcodes").
		To(h.CreateVerificationCode).
		Doc("Send a one-time 6-digit email verification code for registration or password reset").
		Reads(iamv1.VerificationCode{}).
		Writes(iamv1.VerificationCode{}).
		Returns(http.StatusOK, "OK", iamv1.VerificationCode{}))

	c.Add(ws)
}
