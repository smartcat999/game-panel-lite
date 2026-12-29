package setting

import (
	"encoding/json"
	"io"
	"net/http"

	jsonpatch "gopkg.in/evanphx/json-patch.v4"

	corev1 "github.com/smartcat999/game-panel-cloud/pkg/apis/core/v1"
	apiruntime "github.com/smartcat999/game-panel-cloud/pkg/apiserver/runtime"
	"github.com/smartcat999/game-panel-cloud/pkg/infra/mail"
	settingmodel "github.com/smartcat999/game-panel-cloud/pkg/models/core/setting"
)

type handler struct {
	op settingmodel.Operator
}

func newHandler(op settingmodel.Operator) *handler {
	return &handler{op: op}
}

func (h *handler) ListSettings(w http.ResponseWriter, r *http.Request) {
	list, err := h.op.List(r.Context())
	if err != nil {
		apiruntime.WriteModelError(w, err)
		return
	}
	apiruntime.WriteJSON(w, http.StatusOK, list)
}

func (h *handler) GetSetting(w http.ResponseWriter, r *http.Request) {
	item, err := h.op.Get(r.Context(), r.PathValue("name"))
	if err != nil {
		apiruntime.WriteModelError(w, err)
		return
	}
	apiruntime.WriteJSON(w, http.StatusOK, item)
}

func (h *handler) UpdateSetting(w http.ResponseWriter, r *http.Request) {
	var in corev1.PlatformSetting
	if err := json.NewDecoder(r.Body).Decode(&in); err != nil {
		apiruntime.WriteError(w, http.StatusBadRequest, err.Error())
		return
	}
	updated, err := h.op.Update(r.Context(), r.PathValue("name"), &in)
	if err != nil {
		apiruntime.WriteModelError(w, err)
		return
	}
	apiruntime.WriteJSON(w, http.StatusOK, updated)
}

func (h *handler) PatchSetting(w http.ResponseWriter, r *http.Request) {
	name := r.PathValue("name")
	existing, err := h.op.Get(r.Context(), name)
	if err != nil {
		apiruntime.WriteModelError(w, err)
		return
	}
	patchBytes, err := io.ReadAll(io.LimitReader(r.Body, 1<<20))
	if err != nil {
		apiruntime.WriteError(w, http.StatusBadRequest, err.Error())
		return
	}
	origBytes, err := json.Marshal(existing)
	if err != nil {
		apiruntime.WriteError(w, http.StatusInternalServerError, err.Error())
		return
	}
	mergedBytes, err := jsonpatch.MergePatch(origBytes, patchBytes)
	if err != nil {
		apiruntime.WriteError(w, http.StatusBadRequest, err.Error())
		return
	}
	var merged corev1.PlatformSetting
	if err := json.Unmarshal(mergedBytes, &merged); err != nil {
		apiruntime.WriteError(w, http.StatusBadRequest, err.Error())
		return
	}
	updated, err := h.op.Update(r.Context(), name, &merged)
	if err != nil {
		apiruntime.WriteModelError(w, err)
		return
	}
	apiruntime.WriteJSON(w, http.StatusOK, updated)
}

func (h *handler) DeleteSetting(w http.ResponseWriter, r *http.Request) {
	if err := h.op.Delete(r.Context(), r.PathValue("name")); err != nil {
		apiruntime.WriteModelError(w, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func (h *handler) TestSetting(w http.ResponseWriter, r *http.Request) {
	var in corev1.PlatformSetting
	if err := json.NewDecoder(r.Body).Decode(&in); err != nil {
		apiruntime.WriteError(w, http.StatusBadRequest, err.Error())
		return
	}
	ctx := mail.WithLocale(r.Context(), mail.LocaleFromHeader(r.Header.Get("Accept-Language")))
	result, err := h.op.Test(ctx, r.PathValue("name"), &in)
	if err != nil {
		apiruntime.WriteModelError(w, err)
		return
	}
	apiruntime.WriteJSON(w, http.StatusOK, result)
}
