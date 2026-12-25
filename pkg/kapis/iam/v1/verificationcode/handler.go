package verificationcode

import (
	"encoding/json"
	"net"
	"net/http"
	"strings"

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

func (h *handler) CreateVerificationCode(w http.ResponseWriter, r *http.Request) {
	var req iamv1.VerificationCode
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		apiruntime.WriteError(w, http.StatusBadRequest, "invalid JSON payload")
		return
	}
	resp, err := h.op.SendCode(r.Context(), &req, extractClientIP(r))
	if err != nil {
		apiruntime.WriteModelError(w, err)
		return
	}
	apiruntime.WriteJSON(w, http.StatusOK, resp)
}

func extractClientIP(r *http.Request) string {
	if xff := strings.TrimSpace(r.Header.Get("X-Forwarded-For")); xff != "" {
		if first, _, _ := strings.Cut(xff, ","); strings.TrimSpace(first) != "" {
			return strings.TrimSpace(first)
		}
	}
	if xri := strings.TrimSpace(r.Header.Get("X-Real-IP")); xri != "" {
		return xri
	}
	host, _, err := net.SplitHostPort(strings.TrimSpace(r.RemoteAddr))
	if err == nil {
		return host
	}
	return strings.TrimSpace(r.RemoteAddr)
}
