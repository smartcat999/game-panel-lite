package authorization

import (
	"context"
	"testing"

	corev1 "github.com/smartcat999/game-panel-cloud/pkg/apis/core/v1"
	iamv1 "github.com/smartcat999/game-panel-cloud/pkg/apis/iam/v1"
	registryv1 "github.com/smartcat999/game-panel-cloud/pkg/apis/registry/v1"
	"github.com/smartcat999/game-panel-cloud/pkg/apiserver/request"
	"github.com/smartcat999/game-panel-cloud/pkg/config"
)

func TestAuthorizeAnonymousRegistryPolicy(t *testing.T) {
	orig := config.Get()
	t.Cleanup(func() { config.Set(orig) })

	anon := request.UserInfo{Kind: request.KindSystem, Name: request.AnonymousUser, Groups: []string{request.GroupUnauthenticated}}
	infoReq := AttributesRecord{User: anon, IsResourceRequest: true, APIGroup: registryv1.GroupName, Resource: registryv1.ResourceInfo, Verb: iamv1.VerbList}
	pkgReq := AttributesRecord{User: anon, IsResourceRequest: true, APIGroup: registryv1.GroupName, Resource: registryv1.ResourcePackages, Verb: iamv1.VerbList}
	blobReq := AttributesRecord{User: anon, IsResourceRequest: true, APIGroup: registryv1.GroupName, Resource: registryv1.ResourceBlobs, Name: "sha256:abcd", Verb: iamv1.VerbGet}
	artReq := AttributesRecord{User: anon, IsResourceRequest: true, APIGroup: registryv1.GroupName, Resource: registryv1.ResourceArtifacts, Name: "palworld-server.palworld.latest", Verb: iamv1.VerbGet}
	delReq := AttributesRecord{User: anon, IsResourceRequest: true, APIGroup: registryv1.GroupName, Resource: registryv1.ResourceArtifacts, Name: "palworld-server.palworld.latest", Verb: iamv1.VerbDelete}

	setPolicy := func(p string) {
		cp := *orig
		cp.Registry.AnonymousAccess = p
		config.Set(&cp)
	}

	setPolicy(registryv1.AnonymousAccessDisabled)
	if dec, _ := authorizeAnonymousRegistry(infoReq); dec != DecisionAllow {
		t.Fatalf("expected /info allowed even when disabled, got %v", dec)
	}
	if dec, _ := authorizeAnonymousRegistry(artReq); dec != DecisionNoOpinion {
		t.Fatalf("expected artifact denied when anonymousAccess=disabled, got %v", dec)
	}

	setPolicy(registryv1.AnonymousAccessCatalogOnly)
	if dec, _ := authorizeAnonymousRegistry(pkgReq); dec != DecisionAllow {
		t.Fatalf("expected packages read allowed under catalogOnly, got %v", dec)
	}
	if dec, _ := authorizeAnonymousRegistry(artReq); dec != DecisionNoOpinion {
		t.Fatalf("expected artifact denied under catalogOnly, got %v", dec)
	}
	if dec, _ := authorizeAnonymousRegistry(blobReq); dec != DecisionNoOpinion {
		t.Fatalf("expected blob denied under catalogOnly, got %v", dec)
	}

	for _, policy := range []string{registryv1.AnonymousAccessCacheOnly, registryv1.AnonymousAccessPullThrough} {
		setPolicy(policy)
		if dec, _ := authorizeAnonymousRegistry(artReq); dec != DecisionAllow {
			t.Fatalf("expected artifact read allowed under %s, got %v", policy, dec)
		}
		if dec, _ := authorizeAnonymousRegistry(delReq); dec != DecisionNoOpinion {
			t.Fatalf("expected artifact delete rejected under %s, got %v", policy, dec)
		}
	}
}

func TestRegistryTokenRestriction(t *testing.T) {
	pullTok := request.UserInfo{
		Kind: iamv1.SubjectKindRegistryToken, Name: "lite-home",
		RegistryScopes: []string{string(registryv1.TokenScopePull)},
		RegistryRepos:  []string{"palworld-*", "dst-workshop"},
	}
	pushTok := request.UserInfo{
		Kind: iamv1.SubjectKindRegistryToken, Name: "ci-push",
		RegistryScopes: []string{string(registryv1.TokenScopePush)},
	}
	cases := []struct {
		name string
		rec  AttributesRecord
		want Decision
	}{
		{"deny core api group", AttributesRecord{User: pullTok, APIGroup: corev1.GroupName, Resource: "instances", Verb: iamv1.VerbList}, DecisionDeny},
		{"allow pull within repo wildcard", AttributesRecord{User: pullTok, APIGroup: registryv1.GroupName, Resource: registryv1.ResourceArtifacts, Name: "palworld-server.palworld.latest", Verb: iamv1.VerbGet}, DecisionAllow},
		{"deny pull outside repo allowlist", AttributesRecord{User: pullTok, APIGroup: registryv1.GroupName, Resource: registryv1.ResourceArtifacts, Name: "minecraft-paper.paper.1.21", Verb: iamv1.VerbGet}, DecisionDeny},
		{"deny pull token deleting artifact", AttributesRecord{User: pullTok, APIGroup: registryv1.GroupName, Resource: registryv1.ResourceArtifacts, Name: "palworld-server.palworld.latest", Verb: iamv1.VerbDelete}, DecisionDeny},
		{"deny pull token reading artifact logs", AttributesRecord{User: pullTok, APIGroup: registryv1.GroupName, Resource: registryv1.ResourceArtifacts, Subresource: registryv1.SubresourceLog, Name: "palworld-server.palworld.latest", Verb: iamv1.VerbGet}, DecisionDeny},
		{"allow push token creating artifact", AttributesRecord{User: pushTok, APIGroup: registryv1.GroupName, Resource: registryv1.ResourceArtifacts, Verb: iamv1.VerbCreate}, DecisionAllow},
		{"deny push token managing tokens", AttributesRecord{User: pushTok, APIGroup: registryv1.GroupName, Resource: registryv1.ResourceTokens, Verb: iamv1.VerbList}, DecisionDeny},
		{"deny scoped push token listing blobs", AttributesRecord{User: request.UserInfo{Kind: iamv1.SubjectKindRegistryToken, RegistryScopes: []string{string(registryv1.TokenScopePush)}, RegistryRepos: []string{"palworld-*"}}, APIGroup: registryv1.GroupName, Resource: registryv1.ResourceBlobs, Verb: iamv1.VerbList}, DecisionDeny},
		{"deny scoped push token deleting blobs", AttributesRecord{User: request.UserInfo{Kind: iamv1.SubjectKindRegistryToken, RegistryScopes: []string{string(registryv1.TokenScopePush)}, RegistryRepos: []string{"palworld-*"}}, APIGroup: registryv1.GroupName, Resource: registryv1.ResourceBlobs, Name: "sha256:abcd", Verb: iamv1.VerbDelete}, DecisionDeny},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			if got, reason := registryTokenRestriction(tc.rec); got != tc.want {
				t.Fatalf("got %v (%s), want %v", got, reason, tc.want)
			}
		})
	}

	pathAuthz := NewPathAuthorizer()
	dec, _, err := pathAuthz.Authorize(context.Background(), AttributesRecord{
		User: pullTok, IsResourceRequest: true, APIGroup: corev1.GroupName,
		Resource: corev1.ResourceReleases, Name: "latest", Verb: iamv1.VerbGet,
	})
	if err != nil || dec == DecisionAllow {
		t.Fatalf("expected PathAuthorizer not to allow RegistryToken on core releases, got dec=%v err=%v", dec, err)
	}
}
