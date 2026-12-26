package info

import (
	"net/http"

	metav1 "github.com/smartcat999/game-panel-cloud/pkg/apis/meta/v1"
	registryv1 "github.com/smartcat999/game-panel-cloud/pkg/apis/registry/v1"
	"github.com/smartcat999/game-panel-cloud/pkg/apiserver/request"
	apiruntime "github.com/smartcat999/game-panel-cloud/pkg/apiserver/runtime"
	"github.com/smartcat999/game-panel-cloud/pkg/config"
	"github.com/smartcat999/game-panel-cloud/pkg/infra/db"
	"github.com/smartcat999/game-panel-cloud/pkg/kapis/registry/v1/access"
	artifactmodel "github.com/smartcat999/game-panel-cloud/pkg/models/registry/artifact"
	repositorymodel "github.com/smartcat999/game-panel-cloud/pkg/models/registry/repository"
)

type handler struct {
	repos     repositorymodel.Operator
	artifacts artifactmodel.Operator
}

func (h *handler) GetInfo(w http.ResponseWriter, r *http.Request) {
	cfg := config.Get()
	anonPolicy := access.EffectiveAnonymousPolicy(cfg.Registry.AnonymousAccess)
	authPT := access.EffectiveAuthenticatedPullThrough(cfg.Registry.AuthenticatedPullThrough)
	u, _ := request.UserFrom(r.Context())
	authenticated := !u.IsAnonymous()

	out := registryv1.RegistryInfo{
		TypeMeta:                 metav1.TypeMeta{APIVersion: registryv1.GroupVersion, Kind: registryv1.KindRegistryInfo},
		Version:                  cfg.Server.AppVersion,
		Edition:                  cfg.Edition,
		Mode:                     cfg.Registry.Mode,
		AnonymousAccess:          anonPolicy,
		AuthenticatedPullThrough: authPT,
		AuthRequired:             anonPolicy == registryv1.AnonymousAccessDisabled,
		CallerAuthenticated:      authenticated,
		CallerPullThrough:        access.CallerAllowsPullThrough(u),
	}
	if authenticated || anonPolicy != registryv1.AnonymousAccessDisabled {
		if h.repos != nil {
			if list, err := h.repos.List(r.Context(), db.ListOptions{Limit: 1}); err == nil && list != nil {
				out.RepositoryCount = int64(list.Metadata.TotalCount)
			}
		}
		if h.artifacts != nil {
			if list, err := h.artifacts.List(r.Context(), db.ListOptions{
				FieldSelector: map[string]string{"status.phase": string(registryv1.ArtifactPhaseReady)},
				Limit:         1,
			}); err == nil && list != nil {
				out.ArtifactCount = int64(list.Metadata.TotalCount)
			}
			if !access.NeedsVisibilityFilter(u) {
				if sum, err := h.artifacts.CacheSummary(r.Context()); err == nil && sum != nil {
					out.CachedPackageCount = sum.CachedPackageCount
					out.TotalSizeBytes = sum.TotalSizeBytes
					out.CachedRepositories = sum.CachedRepositories
				}
			}
		}
	}
	apiruntime.WriteJSON(w, http.StatusOK, out)
}
