package repository

import (
	"context"
	"encoding/json"
	"net/http"

	registryv1 "github.com/smartcat999/game-panel-cloud/pkg/apis/registry/v1"
	"github.com/smartcat999/game-panel-cloud/pkg/apiserver/request"
	apiruntime "github.com/smartcat999/game-panel-cloud/pkg/apiserver/runtime"
	"github.com/smartcat999/game-panel-cloud/pkg/infra/mq"
	"github.com/smartcat999/game-panel-cloud/pkg/kapis/registry/v1/access"
	repositorymodel "github.com/smartcat999/game-panel-cloud/pkg/models/registry/repository"
)

type handler struct {
	op repositorymodel.Operator
	mq mq.Interface
}

func (h *handler) ListRepositories(w http.ResponseWriter, r *http.Request) {
	opts, err := apiruntime.ParseListOptions(r)
	if err != nil {
		apiruntime.WriteError(w, http.StatusBadRequest, err.Error())
		return
	}
	if apiruntime.IsWatchRequest(r) {
		apiruntime.ServeWatch(w, r, h.mq, registryv1.TopicRepositories, "", "", opts, func(ctx context.Context, _, name string) (*registryv1.Repository, error) {
			return h.op.Get(ctx, name)
		}, apiruntime.WithWatchSource(h.op))
		return
	}
	u, _ := request.UserFrom(r.Context())
	queryOpts := opts
	if access.NeedsVisibilityFilter(u) {
		queryOpts = access.UnpaginatedOpts(opts)
	}
	list, err := h.op.List(r.Context(), queryOpts)
	if err != nil {
		apiruntime.WriteModelError(w, err)
		return
	}
	if access.NeedsVisibilityFilter(u) {
		filtered := access.FilterRepositories(u, list.Items)
		list.Items, list.Metadata.TotalCount, list.Metadata.Continue = access.PaginateSlice(filtered, opts)
	}
	apiruntime.WriteJSON(w, http.StatusOK, list)
}

func (h *handler) CreateRepository(w http.ResponseWriter, r *http.Request) {
	var in registryv1.Repository
	if err := json.NewDecoder(r.Body).Decode(&in); err != nil {
		apiruntime.WriteError(w, http.StatusBadRequest, err.Error())
		return
	}
	created, err := h.op.Create(r.Context(), &in)
	if err != nil {
		apiruntime.WriteModelError(w, err)
		return
	}
	request.SetAuditResourceName(r.Context(), created.Metadata.Name)
	apiruntime.WriteJSON(w, http.StatusCreated, created)
}

func (h *handler) GetRepository(w http.ResponseWriter, r *http.Request) {
	obj, err := h.op.Get(r.Context(), r.PathValue("name"))
	if err != nil {
		apiruntime.WriteModelError(w, err)
		return
	}
	if u, _ := request.UserFrom(r.Context()); !access.CanReadRepoObj(u, obj) {
		apiruntime.WriteError(w, http.StatusNotFound, "repository not found")
		return
	}
	apiruntime.WriteJSON(w, http.StatusOK, obj)
}

func (h *handler) UpdateRepository(w http.ResponseWriter, r *http.Request) {
	var in registryv1.Repository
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

func (h *handler) PatchRepository(w http.ResponseWriter, r *http.Request) {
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
	apiruntime.WriteJSON(w, http.StatusOK, updated)
}

func (h *handler) UpdateRepositoryStatus(w http.ResponseWriter, r *http.Request) {
	var in registryv1.Repository
	if err := json.NewDecoder(r.Body).Decode(&in); err != nil {
		apiruntime.WriteError(w, http.StatusBadRequest, err.Error())
		return
	}
	updated, err := h.op.UpdateStatus(r.Context(), r.PathValue("name"), &in)
	if err != nil {
		apiruntime.WriteModelError(w, err)
		return
	}
	apiruntime.WriteJSON(w, http.StatusOK, updated)
}

func (h *handler) DeleteRepository(w http.ResponseWriter, r *http.Request) {
	if err := h.op.Delete(r.Context(), r.PathValue("name")); err != nil {
		apiruntime.WriteModelError(w, err)
		return
	}
	w.WriteHeader(http.StatusAccepted)
}
