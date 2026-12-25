package artifact

import (
	"context"
	"encoding/json"
	"net/http"
	"net/url"
	"strings"
	"time"

	registryv1 "github.com/smartcat999/game-panel-cloud/pkg/apis/registry/v1"
	"github.com/smartcat999/game-panel-cloud/pkg/apiserver/request"
	apiruntime "github.com/smartcat999/game-panel-cloud/pkg/apiserver/runtime"
	"github.com/smartcat999/game-panel-cloud/pkg/infra/mq"
	"github.com/smartcat999/game-panel-cloud/pkg/kapis/registry/v1/access"
	artifactmodel "github.com/smartcat999/game-panel-cloud/pkg/models/registry/artifact"
	repositorymodel "github.com/smartcat999/game-panel-cloud/pkg/models/registry/repository"
)

type handler struct {
	op    artifactmodel.Operator
	repos repositorymodel.Operator
	mq    mq.Interface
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
	u, _ := request.UserFrom(r.Context())
	repoFilter := strings.TrimSpace(opts.FieldSelector["spec.repository"])
	if repoFilter != "" && !access.CanReadRepo(r.Context(), u, h.repos, repoFilter) {
		apiruntime.WriteError(w, http.StatusNotFound, "repository not found")
		return
	}
	postFilter := access.NeedsVisibilityFilter(u) && repoFilter == ""
	queryOpts := opts
	if postFilter {
		queryOpts = access.UnpaginatedOpts(opts)
	}
	list, err := h.op.List(r.Context(), queryOpts)
	if err != nil {
		apiruntime.WriteModelError(w, err)
		return
	}
	if postFilter {
		filtered := access.FilterArtifacts(r.Context(), u, h.repos, list.Items)
		list.Items, list.Metadata.TotalCount, list.Metadata.Continue = access.PaginateSlice(filtered, opts)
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
	if u, _ := request.UserFrom(r.Context()); !access.CanWriteRepo(u, artifactTargetRepo(&in)) {
		apiruntime.WriteError(w, http.StatusForbidden, "repository is outside token allowlist")
		return
	}
	created, err := h.op.Create(r.Context(), &in)
	if err != nil {
		apiruntime.WriteModelError(w, err)
		return
	}
	request.SetAuditResourceName(r.Context(), created.Metadata.Name)
	apiruntime.WriteJSON(w, http.StatusCreated, sanitizeArtifact(created))
}

func artifactTargetRepo(in *registryv1.Artifact) string {
	if in == nil {
		return ""
	}
	if repo := strings.TrimSpace(in.Spec.Repository); repo != "" {
		return repo
	}
	repo, _, _, _ := registryv1.ParseArtifactName(in.Metadata.Name)
	return repo
}

func (h *handler) GetArtifact(w http.ResponseWriter, r *http.Request) {
	name := r.PathValue("name")
	u, _ := request.UserFrom(r.Context())
	if !access.CanReadArtifactCoord(r.Context(), u, h.repos, name) {
		apiruntime.WriteError(w, http.StatusNotFound, "artifact not found")
		return
	}
	getOpts := artifactmodel.GetOptions{AllowPullThrough: access.CallerAllowsPullThrough(u)}
	if rawRetry := strings.TrimSpace(r.URL.Query().Get("retryAfter")); rawRetry != "" {
		retryAfter, err := time.Parse(time.RFC3339Nano, rawRetry)
		if err != nil {
			apiruntime.WriteError(w, http.StatusBadRequest, "invalid retryAfter timestamp")
			return
		}
		obj, err := h.op.RetryProxyAfterWithOptions(r.Context(), name, retryAfter, getOpts)
		if err != nil {
			apiruntime.WriteModelError(w, err)
			return
		}
		apiruntime.WriteJSON(w, http.StatusOK, sanitizeArtifact(obj))
		return
	}
	obj, err := h.op.GetWithOptions(r.Context(), name, getOpts)
	if err != nil {
		apiruntime.WriteModelError(w, err)
		return
	}
	apiruntime.WriteJSON(w, http.StatusOK, sanitizeArtifact(obj))
}

func (h *handler) GetArtifactStatus(w http.ResponseWriter, r *http.Request) {
	name := r.PathValue("name")
	if u, _ := request.UserFrom(r.Context()); !access.CanReadArtifactCoord(r.Context(), u, h.repos, name) {
		apiruntime.WriteError(w, http.StatusNotFound, "artifact not found")
		return
	}
	obj, err := h.op.GetExisting(r.Context(), name)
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
