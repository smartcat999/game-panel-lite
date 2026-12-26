package authorization

import (
	"slices"
	"strings"

	iamv1 "github.com/smartcat999/game-panel-cloud/pkg/apis/iam/v1"
	metav1 "github.com/smartcat999/game-panel-cloud/pkg/apis/meta/v1"
	registryv1 "github.com/smartcat999/game-panel-cloud/pkg/apis/registry/v1"
	"github.com/smartcat999/game-panel-cloud/pkg/config"
)

// authorizeAnonymousRegistry evaluates unauthenticated requests to registry.gamepanel.io/v1
// using the runtime-configurable Registry.AnonymousAccess policy (disabled | catalogOnly | cacheOnly | pullThrough).
func authorizeAnonymousRegistry(a AttributesRecord) (Decision, string) {
	if !a.User.IsAnonymous() || a.APIGroup != registryv1.GroupName || a.Tenant != "" {
		return DecisionNoOpinion, ""
	}
	if a.Resource == registryv1.ResourceInfo && a.Subresource == "" && (a.Verb == iamv1.VerbList || a.Verb == iamv1.VerbGet) {
		return DecisionAllow, "public registry discovery info"
	}
	policy := strings.TrimSpace(config.Get().Registry.AnonymousAccess)
	switch policy {
	case registryv1.AnonymousAccessCatalogOnly:
		if isPublicRegistryCatalogRead(a) {
			return DecisionAllow, "RegistryPolicy: anonymous catalog read allowed (" + policy + ")"
		}
	case registryv1.AnonymousAccessCacheOnly, registryv1.AnonymousAccessPullThrough:
		if isPublicRegistryRead(a) {
			return DecisionAllow, "RegistryPolicy: anonymous read allowed (" + policy + ")"
		}
	}
	return DecisionNoOpinion, ""
}

func isPublicRegistryCatalogRead(a AttributesRecord) bool {
	isGetOrList := a.Verb == iamv1.VerbGet || a.Verb == iamv1.VerbList
	switch a.Resource {
	case registryv1.ResourceRepositories:
		return a.Subresource == "" && isGetOrList
	case registryv1.ResourcePackages:
		if a.Subresource == "" && isGetOrList {
			return true
		}
		return a.Subresource == registryv1.SubresourceIcon && a.Verb == iamv1.VerbGet
	default:
		return false
	}
}

func isPublicRegistryRead(a AttributesRecord) bool {
	if isPublicRegistryCatalogRead(a) {
		return true
	}
	isGetOrList := a.Verb == iamv1.VerbGet || a.Verb == iamv1.VerbList
	switch a.Resource {
	case registryv1.ResourceArtifacts:
		if a.Subresource == "" && isGetOrList {
			return true
		}
		return a.Subresource == registryv1.SubresourceStatus && a.Verb == iamv1.VerbGet
	case registryv1.ResourceBlobs:
		return a.Subresource == "" && a.Verb == iamv1.VerbGet && a.Name != ""
	default:
		return false
	}
}

// registryTokenRestriction enforces least-privilege isolation for SubjectKindRegistryToken (gpr_*) principals.
func registryTokenRestriction(a AttributesRecord) (Decision, string) {
	if a.APIGroup != registryv1.GroupName || a.Tenant != "" {
		return DecisionDeny, "RegistryTokenRestriction: tokens may only access cluster-scoped registry.gamepanel.io resources"
	}
	if slices.Contains(a.User.RegistryScopes, string(registryv1.TokenScopeAdmin)) {
		return DecisionAllow, "RegistryTokenRestriction: admin scope granted"
	}
	if a.Resource == registryv1.ResourceInfo && a.Subresource == "" && (a.Verb == iamv1.VerbGet || a.Verb == iamv1.VerbList) {
		return DecisionAllow, "RegistryTokenRestriction: registry info read"
	}
	canPull := slices.Contains(a.User.RegistryScopes, string(registryv1.TokenScopePull)) ||
		slices.Contains(a.User.RegistryScopes, string(registryv1.TokenScopePush))
	canPush := slices.Contains(a.User.RegistryScopes, string(registryv1.TokenScopePush))
	if !matchesTokenRepoScope(a) {
		return DecisionDeny, "RegistryTokenRestriction: repository is outside token allowlist"
	}
	if canPull && isTokenPullRequest(a) {
		return DecisionAllow, "RegistryTokenRestriction: pull scope granted"
	}
	if canPush && isTokenPushRequest(a) {
		return DecisionAllow, "RegistryTokenRestriction: push scope granted"
	}
	return DecisionDeny, "RegistryTokenRestriction: insufficient token scope for " + a.Verb + " on " + a.QualifiedResource()
}

func isTokenPullRequest(a AttributesRecord) bool {
	isRead := a.Verb == iamv1.VerbGet || a.Verb == iamv1.VerbList || a.Verb == iamv1.VerbWatch
	switch a.Resource {
	case registryv1.ResourceRepositories:
		return a.Subresource == "" && isRead
	case registryv1.ResourcePackages:
		return (a.Subresource == "" && isRead) || (a.Subresource == registryv1.SubresourceIcon && a.Verb == iamv1.VerbGet)
	case registryv1.ResourceArtifacts:
		return (a.Subresource == "" && isRead) || (a.Subresource == registryv1.SubresourceStatus && a.Verb == iamv1.VerbGet)
	case registryv1.ResourceBlobs:
		return a.Subresource == "" && a.Verb == iamv1.VerbGet && a.Name != ""
	default:
		return false
	}
}

func isTokenPushRequest(a AttributesRecord) bool {
	isWrite := a.Verb == iamv1.VerbCreate || a.Verb == iamv1.VerbUpdate || a.Verb == iamv1.VerbPatch || a.Verb == iamv1.VerbDelete
	switch a.Resource {
	case registryv1.ResourcePackages, registryv1.ResourceArtifacts:
		return a.Subresource == "" && isWrite
	case registryv1.ResourceBlobUploads:
		return a.Subresource == "" && (isWrite || a.Verb == iamv1.VerbGet)
	case registryv1.ResourceBlobs:
		if a.Subresource != "" {
			return false
		}
		if len(a.User.RegistryRepos) > 0 && (a.Verb == iamv1.VerbList || a.Verb == iamv1.VerbDelete) {
			return false
		}
		return isWrite || a.Verb == iamv1.VerbGet || a.Verb == iamv1.VerbList
	default:
		return false
	}
}

func matchesTokenRepoScope(a AttributesRecord) bool {
	if len(a.User.RegistryRepos) == 0 || a.Name == "" {
		return true
	}
	repo := extractRepoFromResource(a.Resource, a.Name)
	if repo == "" {
		return true
	}
	for _, pat := range a.User.RegistryRepos {
		if metav1.WildcardMatch(strings.TrimSpace(pat), repo) {
			return true
		}
	}
	return false
}

func extractRepoFromResource(resource, name string) string {
	switch resource {
	case registryv1.ResourceRepositories:
		return name
	case registryv1.ResourcePackages:
		repo, _, err := registryv1.ParsePackageName(name)
		if err == nil {
			return repo
		}
	case registryv1.ResourceArtifacts:
		repo, _, _, err := registryv1.ParseArtifactName(name)
		if err == nil {
			return repo
		}
	}
	return ""
}
