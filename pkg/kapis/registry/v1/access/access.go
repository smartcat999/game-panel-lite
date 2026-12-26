package access

import (
	"context"
	"net/url"
	"slices"
	"strconv"
	"strings"

	iamv1 "github.com/smartcat999/game-panel-cloud/pkg/apis/iam/v1"
	metav1 "github.com/smartcat999/game-panel-cloud/pkg/apis/meta/v1"
	registryv1 "github.com/smartcat999/game-panel-cloud/pkg/apis/registry/v1"
	"github.com/smartcat999/game-panel-cloud/pkg/apiserver/request"
	"github.com/smartcat999/game-panel-cloud/pkg/config"
	"github.com/smartcat999/game-panel-cloud/pkg/infra/db"
	artifactmodel "github.com/smartcat999/game-panel-cloud/pkg/models/registry/artifact"
	repositorymodel "github.com/smartcat999/game-panel-cloud/pkg/models/registry/repository"
)

// EffectiveAnonymousPolicy normalizes the configured anonymous registry policy.
func EffectiveAnonymousPolicy(raw string) string {
	switch strings.TrimSpace(raw) {
	case registryv1.AnonymousAccessCatalogOnly, registryv1.AnonymousAccessCacheOnly, registryv1.AnonymousAccessPullThrough:
		return strings.TrimSpace(raw)
	default:
		return registryv1.AnonymousAccessDisabled
	}
}

// EffectiveAuthenticatedPullThrough normalizes the authenticated pull-through policy.
func EffectiveAuthenticatedPullThrough(raw string) string {
	if strings.TrimSpace(raw) == registryv1.PullThroughPolicyCacheOnly {
		return registryv1.PullThroughPolicyCacheOnly
	}
	return registryv1.PullThroughPolicyEnabled
}

// CallerAllowsPullThrough reports whether caller u may trigger upstream pull-through on cache miss.
func CallerAllowsPullThrough(u request.UserInfo) bool {
	regCfg := config.Get().Registry
	anonPolicy := EffectiveAnonymousPolicy(regCfg.AnonymousAccess)
	authPT := EffectiveAuthenticatedPullThrough(regCfg.AuthenticatedPullThrough)
	if u.IsAnonymous() {
		return anonPolicy == registryv1.AnonymousAccessPullThrough
	}
	switch u.Kind {
	case request.KindRegistryToken:
		if u.RegistryPullThrough != nil {
			return *u.RegistryPullThrough
		}
		return authPT != registryv1.PullThroughPolicyCacheOnly
	case request.KindEdgeNode:
		return authPT != registryv1.PullThroughPolicyCacheOnly
	default:
		return true
	}
}

// IsScopedRegistryToken reports whether u is a non-admin RegistryToken bound to a repository allowlist.
func IsScopedRegistryToken(u request.UserInfo) bool {
	if u.Kind != iamv1.SubjectKindRegistryToken || len(u.RegistryRepos) == 0 {
		return false
	}
	return !slices.Contains(u.RegistryScopes, string(registryv1.TokenScopeAdmin))
}

// NeedsVisibilityFilter reports whether registry reads must be filtered per caller (anonymous or repo-scoped token).
func NeedsVisibilityFilter(u request.UserInfo) bool {
	return u.IsAnonymous() || IsScopedRegistryToken(u)
}

// TokenAllowsRepo reports whether repoName satisfies a RegistryToken's repository allowlist.
func TokenAllowsRepo(u request.UserInfo, repoName string) bool {
	if !IsScopedRegistryToken(u) {
		return true
	}
	target := strings.TrimSpace(repoName)
	if target == "" {
		return false
	}
	for _, pat := range u.RegistryRepos {
		if metav1.WildcardMatch(strings.TrimSpace(pat), target) {
			return true
		}
	}
	return false
}

// CanWriteRepo reports whether caller u is allowed to mutate resources belonging to repoName.
func CanWriteRepo(u request.UserInfo, repoName string) bool {
	return TokenAllowsRepo(u, repoName)
}

// CanReadRepoObj reports whether caller u may read the given Repository object.
func CanReadRepoObj(u request.UserInfo, repoObj *registryv1.Repository) bool {
	if repoObj == nil {
		return false
	}
	if u.IsAnonymous() {
		return repoObj.Spec.Mode != registryv1.RepositoryModeHosted || repoObj.Spec.PublicRead
	}
	return TokenAllowsRepo(u, repoObj.Metadata.Name)
}

// CanReadRepo reports whether caller u may read resources belonging to repoName.
func CanReadRepo(ctx context.Context, u request.UserInfo, repos repositorymodel.Operator, repoName string) bool {
	if !NeedsVisibilityFilter(u) {
		return true
	}
	if !TokenAllowsRepo(u, repoName) {
		return false
	}
	if !u.IsAnonymous() {
		return true
	}
	if repos == nil {
		return false
	}
	repoObj, err := repos.Get(ctx, strings.TrimSpace(repoName))
	if err != nil || repoObj == nil {
		return false
	}
	return CanReadRepoObj(u, repoObj)
}

// CanReadArtifactCoord checks visibility for an artifact coordinate "<repo>.<pkg>.<ver>".
func CanReadArtifactCoord(ctx context.Context, u request.UserInfo, repos repositorymodel.Operator, coord string) bool {
	if !NeedsVisibilityFilter(u) {
		return true
	}
	repoName, _, _, err := registryv1.ParseArtifactName(coord)
	if err != nil {
		return false
	}
	return CanReadRepo(ctx, u, repos, repoName)
}

// CanReadPackageCoord checks visibility for a package coordinate "<repo>.<pkg>".
func CanReadPackageCoord(ctx context.Context, u request.UserInfo, repos repositorymodel.Operator, coord string) bool {
	if !NeedsVisibilityFilter(u) {
		return true
	}
	repoName, _, err := registryv1.ParsePackageName(coord)
	if err != nil {
		return false
	}
	return CanReadRepo(ctx, u, repos, repoName)
}

// CanReadBlob reports whether caller u may read or download the given SHA-256 blob digest.
func CanReadBlob(ctx context.Context, u request.UserInfo, artifacts artifactmodel.Operator, repos repositorymodel.Operator, rawDigest string) bool {
	if !NeedsVisibilityFilter(u) {
		return true
	}
	if artifacts == nil {
		return false
	}
	canonical, _, err := registryv1.NormalizeDigest(rawDigest)
	if err != nil {
		return false
	}
	arts, err := artifacts.List(ctx, db.ListOptions{
		FieldSelector:  map[string]string{"status.blobDigest": canonical},
		Limit:          50,
		SkipTotalCount: true,
	})
	if err != nil || arts == nil || len(arts.Items) == 0 {
		return false
	}
	for _, a := range arts.Items {
		if a != nil && CanReadRepo(ctx, u, repos, a.Spec.Repository) {
			return true
		}
	}
	return false
}

// FilterRepositories filters repository items to those visible to caller u.
func FilterRepositories(u request.UserInfo, items []*registryv1.Repository) []*registryv1.Repository {
	if !NeedsVisibilityFilter(u) || len(items) == 0 {
		return items
	}
	out := make([]*registryv1.Repository, 0, len(items))
	for _, item := range items {
		if CanReadRepoObj(u, item) {
			out = append(out, item)
		}
	}
	return out
}

// FilterPackages filters package items to those whose repository is visible to caller u.
func FilterPackages(ctx context.Context, u request.UserInfo, repos repositorymodel.Operator, items []*registryv1.Package) []*registryv1.Package {
	if !NeedsVisibilityFilter(u) || len(items) == 0 {
		return items
	}
	allowed := allowedRepoSet(ctx, u, repos)
	out := make([]*registryv1.Package, 0, len(items))
	for _, it := range items {
		if it != nil && isRepoAllowed(u, allowed, it.Repository) {
			out = append(out, it)
		}
	}
	return out
}

// FilterArtifacts filters artifact items to those whose repository is visible to caller u.
func FilterArtifacts(ctx context.Context, u request.UserInfo, repos repositorymodel.Operator, items []*registryv1.Artifact) []*registryv1.Artifact {
	if !NeedsVisibilityFilter(u) || len(items) == 0 {
		return items
	}
	allowed := allowedRepoSet(ctx, u, repos)
	out := make([]*registryv1.Artifact, 0, len(items))
	for _, it := range items {
		if it != nil && isRepoAllowed(u, allowed, it.Spec.Repository) {
			out = append(out, it)
		}
	}
	return out
}

// UnpaginatedOpts returns a copy of opts without limit/offset so visibility-filtered lists
// compute accurate TotalCount and Continue tokens after filtering.
func UnpaginatedOpts(opts db.ListOptions) db.ListOptions {
	cp := opts
	cp.Limit = 0
	cp.Offset = 0
	cp.SkipTotalCount = true
	return cp
}

// PaginateSlice slices a filtered item slice according to opts.Offset and opts.Limit
// and returns the page slice, accurate total count, and next continue token.
func PaginateSlice[T any](items []T, opts db.ListOptions) ([]T, int, string) {
	total := len(items)
	offset := max(opts.Offset, 0)
	if offset >= total {
		return []T{}, total, ""
	}
	end := total
	if opts.Limit > 0 && offset+opts.Limit < end {
		end = offset + opts.Limit
	}
	page := items[offset:end]
	cont := ""
	if end < total {
		cont = strconv.Itoa(end)
	}
	return page, total, cont
}

func allowedRepoSet(ctx context.Context, u request.UserInfo, repos repositorymodel.Operator) map[string]bool {
	if !u.IsAnonymous() || repos == nil {
		return nil
	}
	list, err := repos.List(ctx, db.ListOptions{SkipTotalCount: true})
	if err != nil || list == nil {
		return map[string]bool{}
	}
	pub := make(map[string]bool, len(list.Items))
	for _, r := range list.Items {
		if CanReadRepoObj(u, r) {
			pub[r.Metadata.Name] = true
		}
	}
	return pub
}

func isRepoAllowed(u request.UserInfo, allowed map[string]bool, repoName string) bool {
	if u.IsAnonymous() {
		return allowed[repoName]
	}
	return TokenAllowsRepo(u, repoName)
}

// SanitizeArtifact strips sensitive upstream query parameters from an artifact's Spec.SourceURL.
func SanitizeArtifact(a *registryv1.Artifact) *registryv1.Artifact {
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
