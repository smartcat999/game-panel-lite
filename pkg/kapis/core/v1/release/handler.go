package release

import (
	"net/http"

	apiruntime "github.com/smartcat999/game-panel-cloud/pkg/apiserver/runtime"
	releasemodel "github.com/smartcat999/game-panel-cloud/pkg/models/core/release"
)

type handler struct {
	op releasemodel.Operator
}

func newHandler(op releasemodel.Operator) *handler {
	return &handler{op: op}
}

func (h *handler) GetRelease(w http.ResponseWriter, r *http.Request) {
	name := r.PathValue("name")
	refresh := r.URL.Query().Get("refresh") == "true"
	rel, err := h.op.Get(r.Context(), name, refresh)
	if err != nil {
		apiruntime.WriteModelError(w, err)
		return
	}
	apiruntime.WriteJSON(w, http.StatusOK, rel)
}
