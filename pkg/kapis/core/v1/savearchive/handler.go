package savearchive

import (
	"encoding/json"
	"net/http"
	"net/url"
	"strings"

	corev1 "github.com/smartcat999/game-panel-cloud/pkg/apis/core/v1"
	iamv1 "github.com/smartcat999/game-panel-cloud/pkg/apis/iam/v1"
	"github.com/smartcat999/game-panel-cloud/pkg/apiserver/request"
	apiruntime "github.com/smartcat999/game-panel-cloud/pkg/apiserver/runtime"
	savearchivemodel "github.com/smartcat999/game-panel-cloud/pkg/models/core/savearchive"
)

type handler struct {
	op savearchivemodel.Operator
}

func newHandler(op savearchivemodel.Operator) *handler {
	return &handler{op: op}
}

func (h *handler) ListAccessibleSaves(w http.ResponseWriter, r *http.Request) {
	opts, err := apiruntime.ParseListOptions(r)
	if err != nil {
		apiruntime.WriteError(w, http.StatusBadRequest, err.Error())
		return
	}
	caller, _ := request.UserFrom(r.Context())
	list, err := h.op.ListAccessible(r.Context(), caller, opts)
	if err != nil {
		apiruntime.WriteModelError(w, err)
		return
	}
	apiruntime.WriteJSON(w, http.StatusOK, list)
}

func (h *handler) ListSaveWorkspaces(w http.ResponseWriter, r *http.Request) {
	caller, _ := request.UserFrom(r.Context())
	list, err := h.op.ListWritableWorkspaces(r.Context(), caller)
	if err != nil {
		apiruntime.WriteModelError(w, err)
		return
	}
	apiruntime.WriteJSON(w, http.StatusOK, list)
}

func (h *handler) ListSaves(w http.ResponseWriter, r *http.Request) {
	opts, err := apiruntime.ParseListOptions(r)
	if err != nil {
		apiruntime.WriteError(w, http.StatusBadRequest, err.Error())
		return
	}
	list, err := h.op.List(r.Context(), r.PathValue("tenant"), opts)
	if err != nil {
		apiruntime.WriteModelError(w, err)
		return
	}
	apiruntime.WriteJSON(w, http.StatusOK, list)
}

func (h *handler) CreateSave(w http.ResponseWriter, r *http.Request) {
	targetTenant := r.PathValue("tenant")
	if !h.checkCrossTenantWrite(r, targetTenant) {
		apiruntime.WriteError(w, http.StatusForbidden, "edge node owner does not have write permission on target workspace")
		return
	}
	var in corev1.SaveArchive
	if err := json.NewDecoder(r.Body).Decode(&in); err != nil {
		apiruntime.WriteError(w, http.StatusBadRequest, err.Error())
		return
	}
	if caller, ok := request.UserFrom(r.Context()); ok && caller.Kind == iamv1.SubjectKindEdgeNode && in.SourceNode == "" {
		in.SourceNode = caller.Name
		if in.SourceKind == "" {
			in.SourceKind = corev1.SaveSourceDesktopRoom
		}
	}
	created, err := h.op.Create(r.Context(), targetTenant, &in, extractClientHost(r))
	if err != nil {
		apiruntime.WriteModelError(w, err)
		return
	}
	apiruntime.WriteJSON(w, http.StatusCreated, created)
}

func (h *handler) GetSave(w http.ResponseWriter, r *http.Request) {
	targetTenant := r.PathValue("tenant")
	if !h.checkCrossTenantRead(r, targetTenant) {
		apiruntime.WriteError(w, http.StatusForbidden, "edge node owner does not have access to target workspace")
		return
	}
	inspectFlag := strings.TrimSpace(r.URL.Query().Get("inspect"))
	var (
		item *corev1.SaveArchive
		err  error
	)
	if strings.EqualFold(inspectFlag, "true") || inspectFlag == "1" {
		item, err = h.op.Inspect(r.Context(), targetTenant, r.PathValue("name"))
	} else {
		item, err = h.op.Get(r.Context(), targetTenant, r.PathValue("name"))
	}
	if err != nil {
		apiruntime.WriteModelError(w, err)
		return
	}
	apiruntime.WriteJSON(w, http.StatusOK, item)
}

func (h *handler) checkCrossTenantRead(r *http.Request, targetTenant string) bool {
	caller, ok := request.UserFrom(r.Context())
	if !ok || caller.Kind != iamv1.SubjectKindEdgeNode || caller.Tenant == targetTenant {
		return true
	}
	return h.op.CanAccessTenant(r.Context(), caller, targetTenant)
}

func (h *handler) checkCrossTenantWrite(r *http.Request, targetTenant string) bool {
	caller, ok := request.UserFrom(r.Context())
	if !ok || caller.Kind != iamv1.SubjectKindEdgeNode || caller.Tenant == targetTenant {
		return true
	}
	return h.op.CanWriteTenant(r.Context(), caller, targetTenant)
}

func (h *handler) CompleteSave(w http.ResponseWriter, r *http.Request) {
	targetTenant := r.PathValue("tenant")
	if !h.checkCrossTenantWrite(r, targetTenant) {
		apiruntime.WriteError(w, http.StatusForbidden, "edge node owner does not have write permission on target workspace")
		return
	}
	item, err := h.op.Complete(r.Context(), targetTenant, r.PathValue("name"))
	if err != nil {
		apiruntime.WriteModelError(w, err)
		return
	}
	apiruntime.WriteJSON(w, http.StatusOK, item)
}

func (h *handler) DownloadSave(w http.ResponseWriter, r *http.Request) {
	targetTenant := r.PathValue("tenant")
	if !h.checkCrossTenantRead(r, targetTenant) {
		apiruntime.WriteError(w, http.StatusForbidden, "edge node owner does not have access to target workspace")
		return
	}
	item, err := h.op.Download(r.Context(), targetTenant, r.PathValue("name"), extractClientHost(r))
	if err != nil {
		apiruntime.WriteModelError(w, err)
		return
	}
	apiruntime.WriteJSON(w, http.StatusOK, item)
}

func (h *handler) DeleteSave(w http.ResponseWriter, r *http.Request) {
	targetTenant := r.PathValue("tenant")
	if !h.checkCrossTenantWrite(r, targetTenant) {
		apiruntime.WriteError(w, http.StatusForbidden, "edge node owner does not have write permission on target workspace")
		return
	}
	if err := h.op.Delete(r.Context(), targetTenant, r.PathValue("name")); err != nil {
		apiruntime.WriteModelError(w, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func extractClientHost(r *http.Request) string {
	for _, raw := range []string{r.Header.Get("Origin"), r.Header.Get("Referer")} {
		if raw = strings.TrimSpace(raw); raw != "" {
			if u, err := url.Parse(raw); err == nil && u.Hostname() != "" {
				return u.Hostname()
			}
		}
	}
	if xfh := strings.TrimSpace(r.Header.Get("X-Forwarded-Host")); xfh != "" {
		return strings.TrimSpace(strings.Split(xfh, ",")[0])
	}
	return strings.TrimSpace(r.Host)
}
