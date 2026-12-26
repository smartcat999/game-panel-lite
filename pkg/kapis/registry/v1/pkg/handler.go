package pkg

import (
	"encoding/json"
	"net/http"
	"strings"

	registryv1 "github.com/smartcat999/game-panel-cloud/pkg/apis/registry/v1"
	"github.com/smartcat999/game-panel-cloud/pkg/apiserver/request"
	apiruntime "github.com/smartcat999/game-panel-cloud/pkg/apiserver/runtime"
	"github.com/smartcat999/game-panel-cloud/pkg/kapis/registry/v1/access"
	pkgmodel "github.com/smartcat999/game-panel-cloud/pkg/models/registry/pkg"
	repositorymodel "github.com/smartcat999/game-panel-cloud/pkg/models/registry/repository"
)

type handler struct {
	op    pkgmodel.Operator
	repos repositorymodel.Operator
}

func (h *handler) ListPackages(w http.ResponseWriter, r *http.Request) {
	opts, err := apiruntime.ParseListOptions(r)
	if err != nil {
		apiruntime.WriteError(w, http.StatusBadRequest, err.Error())
		return
	}
	q := r.URL.Query()
	for _, key := range []string{"repository", "repositories", "q", "sort", "gameVersion", "resolve", "grouped", "category", "status"} {
		if val := strings.TrimSpace(q.Get(key)); val != "" {
			if opts.FieldSelector == nil {
				opts.FieldSelector = make(map[string]string)
			}
			if _, exists := opts.FieldSelector[key]; !exists {
				opts.FieldSelector[key] = val
			}
		}
	}
	u, _ := request.UserFrom(r.Context())
	repoFilter := strings.TrimSpace(opts.FieldSelector["repository"])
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
		filtered := access.FilterPackages(r.Context(), u, h.repos, list.Items)
		list.Items, list.Metadata.TotalCount, list.Metadata.Continue = access.PaginateSlice(filtered, opts)
	}
	for _, item := range list.Items {
		if item == nil {
			continue
		}
		for i := range item.CachedArtifacts {
			item.CachedArtifacts[i] = access.SanitizeArtifact(item.CachedArtifacts[i])
		}
	}
	apiruntime.WriteJSON(w, http.StatusOK, list)
}

func (h *handler) CreatePackage(w http.ResponseWriter, r *http.Request) {
	var in registryv1.Package
	if err := json.NewDecoder(r.Body).Decode(&in); err != nil {
		apiruntime.WriteError(w, http.StatusBadRequest, err.Error())
		return
	}
	if u, _ := request.UserFrom(r.Context()); !access.CanWriteRepo(u, packageTargetRepo(&in)) {
		apiruntime.WriteError(w, http.StatusForbidden, "repository is outside token allowlist")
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

func packageTargetRepo(in *registryv1.Package) string {
	if in == nil {
		return ""
	}
	if repo := strings.TrimSpace(in.Repository); repo != "" {
		return repo
	}
	repo, _, _ := registryv1.ParsePackageName(in.Metadata.Name)
	return repo
}

func (h *handler) GetPackage(w http.ResponseWriter, r *http.Request) {
	name := r.PathValue("name")
	if u, _ := request.UserFrom(r.Context()); !access.CanReadPackageCoord(r.Context(), u, h.repos, name) {
		apiruntime.WriteError(w, http.StatusNotFound, "package not found")
		return
	}
	gameVer := strings.TrimSpace(r.URL.Query().Get("gameVersion"))
	obj, err := h.op.GetForGameVersion(r.Context(), name, gameVer)
	if err != nil {
		apiruntime.WriteModelError(w, err)
		return
	}
	apiruntime.WriteJSON(w, http.StatusOK, obj)
}

func (h *handler) UpdatePackage(w http.ResponseWriter, r *http.Request) {
	var in registryv1.Package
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

func (h *handler) PatchPackage(w http.ResponseWriter, r *http.Request) {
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

func (h *handler) DeletePackage(w http.ResponseWriter, r *http.Request) {
	if err := h.op.Delete(r.Context(), r.PathValue("name")); err != nil {
		apiruntime.WriteModelError(w, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func (h *handler) GetPackageIcon(w http.ResponseWriter, r *http.Request) {
	q := r.URL.Query()
	data, ctype, err := h.op.FetchIcon(r.Context(), r.PathValue("name"), q.Get("u"), q.Get("sig"))
	if err != nil {
		apiruntime.WriteModelError(w, err)
		return
	}
	w.Header().Set("Content-Type", ctype)
	w.Header().Set("Cache-Control", "public, max-age=7200, immutable")
	w.WriteHeader(http.StatusOK)
	_, _ = w.Write(data)
}
