package verificationcode

import (
	"encoding/json"
	"net/http"

	iamv1 "github.com/smartcat999/game-panel-cloud/pkg/apis/iam/v1"
	"github.com/smartcat999/game-panel-cloud/pkg/apiserver/request"
	apiruntime "github.com/smartcat999/game-panel-cloud/pkg/apiserver/runtime"
	"github.com/smartcat999/game-panel-cloud/pkg/infra/mail"
	"github.com/smartcat999/game-panel-cloud/pkg/models/iam/authcode"
)

type handler struct {
	op authcode.Operator
}

func newHandler(op authcode.Operator) *handler {
	return &handler{op: op}
}

func (h *handler) CreateVerificationCode(w http.ResponseWriter, r *http.Request) {
	var req iamv1.VerificationCode
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		apiruntime.WriteError(w, http.StatusBadRequest, "invalid JSON payload")
		return
	}
	ctx := mail.WithLocale(r.Context(), mail.LocaleFromHeader(r.Header.Get("Accept-Language")))
	resp, err := h.op.SendCode(ctx, &req, request.ClientIP(r))
	if err != nil {
		apiruntime.WriteModelError(w, err)
		return
	}
	apiruntime.WriteJSON(w, http.StatusOK, resp)
}
