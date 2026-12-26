package authorization

import (
	"testing"

	corev1 "github.com/smartcat999/game-panel-cloud/pkg/apis/core/v1"
	iamv1 "github.com/smartcat999/game-panel-cloud/pkg/apis/iam/v1"
	registryv1 "github.com/smartcat999/game-panel-cloud/pkg/apis/registry/v1"
	"github.com/smartcat999/game-panel-cloud/pkg/apiserver/request"
)

type edgeRestrictionCase struct {
	name string
	rec  AttributesRecord
	want Decision
}

func edgeAllowedCases(edgeUser request.UserInfo) []edgeRestrictionCase {
	cases := []edgeRestrictionCase{
		{
			name: "allow self status update",
			rec: AttributesRecord{
				User: edgeUser, APIGroup: corev1.GroupName, Tenant: "alice",
				Resource: corev1.ResourceEdgeNodes, Name: "my-pc", Subresource: "status", Verb: iamv1.VerbUpdate,
			},
			want: DecisionAllow,
		},
		{
			name: "allow self reverse tunnel",
			rec: AttributesRecord{
				User: edgeUser, APIGroup: corev1.GroupName, Tenant: "alice",
				Resource: corev1.ResourceEdgeNodes, Name: "my-pc", Subresource: corev1.SubresourceTunnel, Verb: iamv1.VerbGet,
			},
			want: DecisionAllow,
		},
		{
			name: "allow own tenant cloud instances list for backup sync",
			rec: AttributesRecord{
				User: edgeUser, APIGroup: corev1.GroupName, Tenant: "alice",
				Resource: string(corev1.ResourceInstances), Verb: iamv1.VerbList,
			},
			want: DecisionAllow,
		},
		{
			name: "allow own tenant cloud instance backup files action",
			rec: AttributesRecord{
				User: edgeUser, APIGroup: corev1.GroupName, Tenant: "alice",
				Resource: string(corev1.ResourceInstances), Name: "mc-1", Subresource: "files", Verb: iamv1.VerbCreate,
			},
			want: DecisionAllow,
		},
	}
	return append(cases, edgeAllowedIAMCases(edgeUser)...)
}

func edgeAllowedIAMCases(edgeUser request.UserInfo) []edgeRestrictionCase {
	return []edgeRestrictionCase{
		{
			name: "allow iam friendships list",
			rec: AttributesRecord{
				User: edgeUser, APIGroup: iamv1.GroupName, Resource: iamv1.ResourceFriendships, Verb: iamv1.VerbList,
			},
			want: DecisionAllow,
		},
		{
			name: "allow iam friendrequests create",
			rec: AttributesRecord{
				User: edgeUser, APIGroup: iamv1.GroupName, Resource: iamv1.ResourceFriendRequests, Verb: iamv1.VerbCreate,
			},
			want: DecisionAllow,
		},
		{
			name: "allow owner user profile get",
			rec: AttributesRecord{
				User: edgeUser, APIGroup: iamv1.GroupName, Resource: iamv1.ResourceUsers, Name: "alice", Verb: iamv1.VerbGet,
			},
			want: DecisionAllow,
		},
		{
			name: "allow owner user profile patch",
			rec: AttributesRecord{
				User: edgeUser, APIGroup: iamv1.GroupName, Resource: iamv1.ResourceUsers, Name: "alice", Verb: iamv1.VerbPatch,
			},
			want: DecisionAllow,
		},
		{
			name: "allow cluster app catalog read",
			rec: AttributesRecord{
				User: edgeUser, APIGroup: corev1.GroupName, Resource: corev1.ResourceApps, Name: "dont-starve-together", Verb: iamv1.VerbGet,
			},
			want: DecisionAllow,
		},
	}
}

func edgeAllowedRegistryCases(edgeUser request.UserInfo) []edgeRestrictionCase {
	return []edgeRestrictionCase{
		{
			name: "allow registry info read",
			rec: AttributesRecord{
				User: edgeUser, APIGroup: registryv1.GroupName, Resource: registryv1.ResourceInfo, Verb: iamv1.VerbList,
			},
			want: DecisionAllow,
		},
		{
			name: "allow registry repository read",
			rec: AttributesRecord{
				User: edgeUser, APIGroup: registryv1.GroupName, Resource: registryv1.ResourceRepositories, Verb: iamv1.VerbList,
			},
			want: DecisionAllow,
		},
		{
			name: "allow registry package search",
			rec: AttributesRecord{
				User: edgeUser, APIGroup: registryv1.GroupName, Resource: registryv1.ResourcePackages, Verb: iamv1.VerbList,
			},
			want: DecisionAllow,
		},
		{
			name: "allow registry artifact pull-through get",
			rec: AttributesRecord{
				User: edgeUser, APIGroup: registryv1.GroupName, Resource: registryv1.ResourceArtifacts, Name: "repo.pkg.1", Verb: iamv1.VerbGet,
			},
			want: DecisionAllow,
		},
		{
			name: "allow registry blob download get",
			rec: AttributesRecord{
				User: edgeUser, APIGroup: registryv1.GroupName, Resource: registryv1.ResourceBlobs, Name: "sha256:abc", Verb: iamv1.VerbGet,
			},
			want: DecisionAllow,
		},
	}
}

func edgeDeniedCases(edgeUser request.UserInfo) []edgeRestrictionCase {
	cases := []edgeRestrictionCase{
		{
			name: "deny other tenant edgenode",
			rec: AttributesRecord{
				User: edgeUser, APIGroup: corev1.GroupName, Tenant: "bob",
				Resource: corev1.ResourceEdgeNodes, Name: "my-pc", Subresource: "status", Verb: iamv1.VerbUpdate,
			},
			want: DecisionDeny,
		},
		{
			name: "deny sibling edgenode",
			rec: AttributesRecord{
				User: edgeUser, APIGroup: corev1.GroupName, Tenant: "alice",
				Resource: corev1.ResourceEdgeNodes, Name: "other-pc", Subresource: "status", Verb: iamv1.VerbUpdate,
			},
			want: DecisionDeny,
		},
		{
			name: "deny cloud instance delete",
			rec: AttributesRecord{
				User: edgeUser, APIGroup: corev1.GroupName, Tenant: "alice",
				Resource: "instances", Name: "mc-1", Verb: iamv1.VerbDelete,
			},
			want: DecisionDeny,
		},
		{
			name: "deny cloud instance exec",
			rec: AttributesRecord{
				User: edgeUser, APIGroup: corev1.GroupName, Tenant: "alice",
				Resource: "instances", Name: "mc-1", Subresource: "exec", Verb: iamv1.VerbCreate,
			},
			want: DecisionDeny,
		},
		{
			name: "deny other tenant cloud instances list",
			rec: AttributesRecord{
				User: edgeUser, APIGroup: corev1.GroupName, Tenant: "bob",
				Resource: "instances", Verb: iamv1.VerbList,
			},
			want: DecisionDeny,
		},
		{
			name: "deny remote state trigger by edge itself",
			rec: AttributesRecord{
				User: edgeUser, APIGroup: corev1.GroupName, Tenant: "alice",
				Resource: corev1.ResourceEdgeNodes, Name: "my-pc", Subresource: corev1.SubresourceState, Verb: iamv1.VerbUpdate,
			},
			want: DecisionDeny,
		},
	}
	return append(cases, edgeDeniedIAMCases(edgeUser)...)
}

func edgeDeniedIAMCases(edgeUser request.UserInfo) []edgeRestrictionCase {
	return []edgeRestrictionCase{
		{
			name: "deny other iam user get",
			rec: AttributesRecord{
				User: edgeUser, APIGroup: iamv1.GroupName, Resource: iamv1.ResourceUsers, Name: "bob", Verb: iamv1.VerbGet,
			},
			want: DecisionDeny,
		},
		{
			name: "deny owner user delete",
			rec: AttributesRecord{
				User: edgeUser, APIGroup: iamv1.GroupName, Resource: iamv1.ResourceUsers, Name: "alice", Verb: iamv1.VerbDelete,
			},
			want: DecisionDeny,
		},
		{
			name: "deny iam users list",
			rec: AttributesRecord{
				User: edgeUser, APIGroup: iamv1.GroupName, Resource: iamv1.ResourceUsers, Verb: iamv1.VerbList,
			},
			want: DecisionDeny,
		},
		{
			name: "deny friendships without ownerUser",
			rec: AttributesRecord{
				User:     request.UserInfo{Kind: iamv1.SubjectKindEdgeNode, Name: "my-pc", Tenant: "org-team", UID: "uid-123"},
				APIGroup: iamv1.GroupName, Resource: iamv1.ResourceFriendships, Verb: iamv1.VerbList,
			},
			want: DecisionDeny,
		},
		{
			name: "deny registry artifact delete",
			rec: AttributesRecord{
				User: edgeUser, APIGroup: registryv1.GroupName, Resource: registryv1.ResourceArtifacts, Name: "repo.pkg.1", Verb: iamv1.VerbDelete,
			},
			want: DecisionDeny,
		},
		{
			name: "deny registry repository write",
			rec: AttributesRecord{
				User: edgeUser, APIGroup: registryv1.GroupName, Resource: registryv1.ResourceRepositories, Name: "palworld-server", Verb: iamv1.VerbUpdate,
			},
			want: DecisionDeny,
		},
		{
			name: "deny app mutation",
			rec: AttributesRecord{
				User: edgeUser, APIGroup: corev1.GroupName, Resource: corev1.ResourceApps, Name: "dont-starve-together", Verb: iamv1.VerbUpdate,
			},
			want: DecisionDeny,
		},
	}
}

func TestEdgeNodeRestriction(t *testing.T) {
	edgeUser := request.UserInfo{
		Kind:      iamv1.SubjectKindEdgeNode,
		Name:      "my-pc",
		Tenant:    "alice",
		UID:       "uid-123",
		OwnerUser: "alice",
	}
	cases := append(edgeAllowedCases(edgeUser), edgeAllowedRegistryCases(edgeUser)...)
	cases = append(cases, edgeDeniedCases(edgeUser)...)
	cases = append(cases, edgeSaveArchiveCases(edgeUser)...)
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			got, _ := edgeNodeRestriction(tc.rec)
			if got != tc.want {
				t.Fatalf("got %v, want %v", got, tc.want)
			}
		})
	}
}

func edgeSaveArchiveCases(edgeUser request.UserInfo) []edgeRestrictionCase {
	base := []edgeRestrictionCase{
		{
			name: "allow tenant saves list",
			rec:  AttributesRecord{User: edgeUser, APIGroup: corev1.GroupName, Tenant: "alice", Resource: corev1.ResourceSaves, Verb: iamv1.VerbList},
			want: DecisionAllow,
		},
		{
			name: "allow tenant saves create",
			rec:  AttributesRecord{User: edgeUser, APIGroup: corev1.GroupName, Tenant: "alice", Resource: corev1.ResourceSaves, Verb: iamv1.VerbCreate},
			want: DecisionAllow,
		},
		{
			name: "allow tenant saves complete",
			rec:  AttributesRecord{User: edgeUser, APIGroup: corev1.GroupName, Tenant: "alice", Resource: corev1.ResourceSaves, Name: "s1", Subresource: corev1.SubresourceComplete, Verb: iamv1.VerbCreate},
			want: DecisionAllow,
		},
		{
			name: "allow tenant saves download",
			rec:  AttributesRecord{User: edgeUser, APIGroup: corev1.GroupName, Tenant: "alice", Resource: corev1.ResourceSaves, Name: "s1", Subresource: corev1.SubresourceDownload, Verb: iamv1.VerbGet},
			want: DecisionAllow,
		},
		{
			name: "allow tenant saves delete",
			rec:  AttributesRecord{User: edgeUser, APIGroup: corev1.GroupName, Tenant: "alice", Resource: corev1.ResourceSaves, Name: "s1", Verb: iamv1.VerbDelete},
			want: DecisionAllow,
		},
	}
	return append(base, edgeSaveArchiveCrossTenantCases(edgeUser)...)
}

func edgeSaveArchiveCrossTenantCases(edgeUser request.UserInfo) []edgeRestrictionCase {
	return []edgeRestrictionCase{
		{
			name: "allow accessible saves list across workspaces",
			rec:  AttributesRecord{User: edgeUser, APIGroup: corev1.GroupName, Tenant: "", Resource: corev1.ResourceSaves, Verb: iamv1.VerbList},
			want: DecisionAllow,
		},
		{
			name: "allow cross-tenant save download for member check in handler",
			rec:  AttributesRecord{User: edgeUser, APIGroup: corev1.GroupName, Tenant: "bob", Resource: corev1.ResourceSaves, Name: "s1", Subresource: corev1.SubresourceDownload, Verb: iamv1.VerbGet},
			want: DecisionAllow,
		},
		{
			name: "allow save workspaces query",
			rec:  AttributesRecord{User: edgeUser, APIGroup: corev1.GroupName, Tenant: "", Resource: corev1.ResourceSaves, Name: corev1.SubresourceWorkspaces, Verb: iamv1.VerbGet},
			want: DecisionAllow,
		},
		{
			name: "allow cross-tenant save create for role check in handler",
			rec:  AttributesRecord{User: edgeUser, APIGroup: corev1.GroupName, Tenant: "bob", Resource: corev1.ResourceSaves, Verb: iamv1.VerbCreate},
			want: DecisionAllow,
		},
		{
			name: "deny other tenant saves list",
			rec:  AttributesRecord{User: edgeUser, APIGroup: corev1.GroupName, Tenant: "bob", Resource: corev1.ResourceSaves, Verb: iamv1.VerbList},
			want: DecisionDeny,
		},
		{
			name: "deny saves without ownerUser",
			rec: AttributesRecord{
				User:     request.UserInfo{Kind: iamv1.SubjectKindEdgeNode, Name: "my-pc", Tenant: "alice", UID: "uid-123"},
				APIGroup: corev1.GroupName, Tenant: "alice", Resource: corev1.ResourceSaves, Verb: iamv1.VerbList,
			},
			want: DecisionDeny,
		},
		{
			name: "allow self tenant quota get",
			rec:  AttributesRecord{User: edgeUser, APIGroup: corev1.GroupName, Resource: corev1.ResourceTenants, Name: "alice", Verb: iamv1.VerbGet},
			want: DecisionAllow,
		},
		{
			name: "deny other tenant quota get",
			rec:  AttributesRecord{User: edgeUser, APIGroup: corev1.GroupName, Resource: corev1.ResourceTenants, Name: "bob", Verb: iamv1.VerbGet},
			want: DecisionDeny,
		},
		{
			name: "allow self tenant redeem create",
			rec:  AttributesRecord{User: edgeUser, APIGroup: corev1.GroupName, Tenant: "alice", Resource: corev1.ResourceTenantRedeem, Verb: iamv1.VerbCreate},
			want: DecisionAllow,
		},
		{
			name: "deny other tenant redeem create",
			rec:  AttributesRecord{User: edgeUser, APIGroup: corev1.GroupName, Tenant: "bob", Resource: corev1.ResourceTenantRedeem, Verb: iamv1.VerbCreate},
			want: DecisionDeny,
		},
	}
}
