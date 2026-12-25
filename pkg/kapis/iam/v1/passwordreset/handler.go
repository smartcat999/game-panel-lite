package passwordreset

import (
	"encoding/json"
	"net/http"

	iamv1 "github.com/smartcat999/game-panel-cloud/pkg/apis/iam/v1"
	apiruntime "github.com/smartcat999/game-panel-cloud/pkg/apiserver/runtime"
	"github.com/smartcat999/game-panel-cloud/pkg/models/iam/authcode"
)

type handler struct {
	op authcode.Operator
}

func newHandler(op authcode.Operator) *handler {
	return &handler{op: op}
}

func (h *handler) CreatePasswordReset(w http.ResponseWriter, r *http.Request) {
	var req iamv1.PasswordReset
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		apiruntime.WriteError(w, http.StatusBadRequest, "invalid JSON payload")
		return
	}
	resp, err := h.op.ResetPassword(r.Context(), &req)
	if err != nil {
		apiruntime.WriteModelError(w, err)
		return
	}
	apiruntime.WriteJSON(w, http.StatusOK, resp)
}
