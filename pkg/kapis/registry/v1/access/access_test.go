package access

import (
	"context"
	"testing"

	iamv1 "github.com/smartcat999/game-panel-cloud/pkg/apis/iam/v1"
	metav1 "github.com/smartcat999/game-panel-cloud/pkg/apis/meta/v1"
	registryv1 "github.com/smartcat999/game-panel-cloud/pkg/apis/registry/v1"
	"github.com/smartcat999/game-panel-cloud/pkg/apiserver/request"
	"github.com/smartcat999/game-panel-cloud/pkg/config"
	"github.com/smartcat999/game-panel-cloud/pkg/infra/db"
	artifactmodel "github.com/smartcat999/game-panel-cloud/pkg/models/registry/artifact"
	repositorymodel "github.com/smartcat999/game-panel-cloud/pkg/models/registry/repository"
)

type stubRepoOp struct {
	repositorymodel.Operator
	repos map[string]*registryv1.Repository
}

func (s stubRepoOp) Get(_ context.Context, name string) (*registryv1.Repository, error) {
	r, ok := s.repos[name]
	if !ok {
		return nil, db.ErrNotFound
	}
	return r, nil
}

func (s stubRepoOp) List(_ context.Context, _ db.ListOptions) (*metav1.List[*registryv1.Repository], error) {
	items := make([]*registryv1.Repository, 0, len(s.repos))
	for _, r := range s.repos {
		items = append(items, r)
	}
	return &metav1.List[*registryv1.Repository]{Items: items}, nil
}

type stubArtifactOp struct {
	artifactmodel.Operator
	byDigest map[string][]*registryv1.Artifact
}

func (s stubArtifactOp) List(_ context.Context, opts db.ListOptions) (*metav1.List[*registryv1.Artifact], error) {
	digest := opts.FieldSelector["status.blobDigest"]
	return &metav1.List[*registryv1.Artifact]{Items: s.byDigest[digest]}, nil
}

func TestScopedTokenRepoAndBlobVisibility(t *testing.T) {
	ctx := context.Background()
	repos := stubRepoOp{repos: map[string]*registryv1.Repository{
		"palworld-server": {Metadata: metav1.ObjectMeta{Name: "palworld-server"}, Spec: registryv1.RepositorySpec{Mode: registryv1.RepositoryModeProxy}},
		"private-mods":    {Metadata: metav1.ObjectMeta{Name: "private-mods"}, Spec: registryv1.RepositorySpec{Mode: registryv1.RepositoryModeHosted, PublicRead: false}},
		"public-hosted":   {Metadata: metav1.ObjectMeta{Name: "public-hosted"}, Spec: registryv1.RepositorySpec{Mode: registryv1.RepositoryModeHosted, PublicRead: true}},
	}}
	digestPal := "sha256:1111111111111111111111111111111111111111111111111111111111111111"
	digestPriv := "sha256:2222222222222222222222222222222222222222222222222222222222222222"
	arts := stubArtifactOp{byDigest: map[string][]*registryv1.Artifact{
		digestPal:  {{Spec: registryv1.ArtifactSpec{Repository: "palworld-server"}}},
		digestPriv: {{Spec: registryv1.ArtifactSpec{Repository: "private-mods"}}},
	}}

	scopedTok := request.UserInfo{
		Kind:           iamv1.SubjectKindRegistryToken,
		Name:           "tok-pal",
		RegistryScopes: []string{string(registryv1.TokenScopePull), string(registryv1.TokenScopePush)},
		RegistryRepos:  []string{"palworld-*"},
	}
	anon := request.UserInfo{Kind: request.KindSystem, Name: request.AnonymousUser, Groups: []string{request.GroupUnauthenticated}}

	if !CanWriteRepo(scopedTok, "palworld-server") || CanWriteRepo(scopedTok, "private-mods") {
		t.Fatalf("scoped token write check mismatch")
	}
	if !CanReadBlob(ctx, scopedTok, arts, repos, digestPal) || CanReadBlob(ctx, scopedTok, arts, repos, digestPriv) {
		t.Fatalf("scoped token blob visibility mismatch")
	}
	if !CanReadBlob(ctx, anon, arts, repos, digestPal) || CanReadBlob(ctx, anon, arts, repos, digestPriv) {
		t.Fatalf("anonymous blob visibility mismatch")
	}
	allRepos := []*registryv1.Repository{repos.repos["palworld-server"], repos.repos["private-mods"], repos.repos["public-hosted"]}
	if got := FilterRepositories(scopedTok, allRepos); len(got) != 1 || got[0].Metadata.Name != "palworld-server" {
		t.Fatalf("expected 1 repo for scoped token, got %d", len(got))
	}
	if got := FilterRepositories(anon, allRepos); len(got) != 2 {
		t.Fatalf("expected 2 public repos for anonymous caller, got %d", len(got))
	}
}

func TestCallerAllowsPullThroughAndPaginateSlice(t *testing.T) {
	orig := config.Get()
	t.Cleanup(func() { config.Set(orig) })
	cp := *orig
	cp.Registry.AnonymousAccess = registryv1.AnonymousAccessCacheOnly
	cp.Registry.AuthenticatedPullThrough = registryv1.PullThroughPolicyCacheOnly
	config.Set(&cp)

	anon := request.UserInfo{Kind: request.KindSystem, Name: request.AnonymousUser, Groups: []string{request.GroupUnauthenticated}}
	if CallerAllowsPullThrough(anon) {
		t.Fatalf("expected anonymous pull-through denied under cacheOnly")
	}
	if got := EffectiveAnonymousPolicy(registryv1.AnonymousAccessCatalogOnly); got != registryv1.AnonymousAccessCatalogOnly {
		t.Fatalf("expected EffectiveAnonymousPolicy(catalogOnly)=catalogOnly, got %q", got)
	}
	cp.Registry.AnonymousAccess = registryv1.AnonymousAccessCatalogOnly
	config.Set(&cp)
	if CallerAllowsPullThrough(anon) {
		t.Fatalf("expected anonymous pull-through denied under catalogOnly")
	}
	allow := true
	tokAllow := request.UserInfo{Kind: request.KindRegistryToken, Name: "tok-allow", RegistryPullThrough: &allow}
	tokInherit := request.UserInfo{Kind: request.KindRegistryToken, Name: "tok-inherit"}
	if !CallerAllowsPullThrough(tokAllow) || CallerAllowsPullThrough(tokInherit) {
		t.Fatalf("token pull-through override/inherit mismatch")
	}

	page, total, cont := PaginateSlice([]string{"a", "b", "c", "d", "e"}, db.ListOptions{Offset: 1, Limit: 2})
	if len(page) != 2 || page[0] != "b" || total != 5 || cont != "3" {
		t.Fatalf("unexpected page=%v total=%d cont=%q", page, total, cont)
	}
}
