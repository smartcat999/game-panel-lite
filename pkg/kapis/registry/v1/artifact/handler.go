package artifact

import (
	"context"
	"encoding/json"
	"net/http"
	"net/url"
	"strings"

	registryv1 "github.com/smartcat999/game-panel-cloud/pkg/apis/registry/v1"
	apiruntime "github.com/smartcat999/game-panel-cloud/pkg/apiserver/runtime"
	"github.com/smartcat999/game-panel-cloud/pkg/infra/mq"
	artifactmodel "github.com/smartcat999/game-panel-cloud/pkg/models/registry/artifact"
)

type handler struct {
	op artifactmodel.Operator
	mq mq.Interface
}

func (h *handler) ListArtifacts(w http.ResponseWriter, r *http.Request) {
	opts, err := apiruntime.ParseListOptions(r)
	if err != nil {
		apiruntime.WriteError(w, http.StatusBadRequest, err.Error())
		return
	}
	if apiruntime.IsWatchRequest(r) {
		apiruntime.ServeWatch(w, r, h.mq, registryv1.TopicArtifacts, "", "", opts, func(ctx context.Context, _, name string) (*registryv1.Artifact, error) {
			obj, err := h.op.GetExisting(ctx, name)
			return sanitizeArtifact(obj), err
		}, apiruntime.WithWatchSource(h.op))
		return
	}
	list, err := h.op.List(r.Context(), opts)
	if err != nil {
		apiruntime.WriteModelError(w, err)
		return
	}
	for i := range list.Items {
		list.Items[i] = sanitizeArtifact(list.Items[i])
	}
	apiruntime.WriteJSON(w, http.StatusOK, list)
}

func (h *handler) CreateArtifact(w http.ResponseWriter, r *http.Request) {
	var in registryv1.Artifact
	if err := json.NewDecoder(r.Body).Decode(&in); err != nil {
		apiruntime.WriteError(w, http.StatusBadRequest, err.Error())
		return
	}
	created, err := h.op.Create(r.Context(), &in)
	if err != nil {
		apiruntime.WriteModelError(w, err)
		return
	}
	apiruntime.WriteJSON(w, http.StatusCreated, sanitizeArtifact(created))
}

func (h *handler) GetArtifact(w http.ResponseWriter, r *http.Request) {
	obj, err := h.op.Get(r.Context(), r.PathValue("name"))
	if err != nil {
		apiruntime.WriteModelError(w, err)
		return
	}
	apiruntime.WriteJSON(w, http.StatusOK, sanitizeArtifact(obj))
}

func (h *handler) GetArtifactStatus(w http.ResponseWriter, r *http.Request) {
	obj, err := h.op.GetExisting(r.Context(), r.PathValue("name"))
	if err != nil {
		apiruntime.WriteModelError(w, err)
		return
	}
	apiruntime.WriteJSON(w, http.StatusOK, sanitizeArtifact(obj))
}

func (h *handler) UpdateArtifact(w http.ResponseWriter, r *http.Request) {
	var in registryv1.Artifact
	if err := json.NewDecoder(r.Body).Decode(&in); err != nil {
		apiruntime.WriteError(w, http.StatusBadRequest, err.Error())
		return
	}
	updated, err := h.op.Update(r.Context(), r.PathValue("name"), &in)
	if err != nil {
		apiruntime.WriteModelError(w, err)
		return
	}
	apiruntime.WriteJSON(w, http.StatusOK, sanitizeArtifact(updated))
}

func (h *handler) PatchArtifact(w http.ResponseWriter, r *http.Request) {
	name := r.PathValue("name")
	current, err := h.op.Get(r.Context(), name)
	if err != nil {
		apiruntime.WriteModelError(w, err)
		return
	}
	patched, err := apiruntime.ApplyMergePatch(r, current)
	if err != nil {
		apiruntime.WriteError(w, http.StatusBadRequest, err.Error())
		return
	}
	updated, err := h.op.Update(r.Context(), name, patched)
	if err != nil {
		apiruntime.WriteModelError(w, err)
		return
	}
	apiruntime.WriteJSON(w, http.StatusOK, sanitizeArtifact(updated))
}

func (h *handler) UpdateArtifactStatus(w http.ResponseWriter, r *http.Request) {
	var in registryv1.Artifact
	if err := json.NewDecoder(r.Body).Decode(&in); err != nil {
		apiruntime.WriteError(w, http.StatusBadRequest, err.Error())
		return
	}
	updated, err := h.op.UpdateStatus(r.Context(), r.PathValue("name"), &in)
	if err != nil {
		apiruntime.WriteModelError(w, err)
		return
	}
	apiruntime.WriteJSON(w, http.StatusOK, sanitizeArtifact(updated))
}

func sanitizeArtifact(a *registryv1.Artifact) *registryv1.Artifact {
	if a == nil || a.Spec.SourceURL == "" {
		return a
	}
	redacted := stripSensitiveQueryParams(a.Spec.SourceURL)
	if redacted == a.Spec.SourceURL {
		return a
	}
	cp := *a
	cp.Spec.SourceURL = redacted
	return &cp
}

func stripSensitiveQueryParams(raw string) string {
	u, err := url.Parse(strings.TrimSpace(raw))
	if err != nil || u.RawQuery == "" {
		return raw
	}
	q := u.Query()
	changed := false
	for existing := range q {
		switch strings.ToLower(existing) {
		case "token", "username", "api_key", "apikey", "key", "secret", "password":
			q.Del(existing)
			changed = true
		}
	}
	if !changed {
		return raw
	}
	u.RawQuery = q.Encode()
	return u.String()
}

func (h *handler) DeleteArtifact(w http.ResponseWriter, r *http.Request) {
	if err := h.op.Delete(r.Context(), r.PathValue("name")); err != nil {
		apiruntime.WriteModelError(w, err)
		return
	}
	w.WriteHeader(http.StatusAccepted)
}
