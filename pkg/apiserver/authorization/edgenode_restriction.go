package authorization

import (
	corev1 "github.com/smartcat999/game-panel-cloud/pkg/apis/core/v1"
	iamv1 "github.com/smartcat999/game-panel-cloud/pkg/apis/iam/v1"
	registryv1 "github.com/smartcat999/game-panel-cloud/pkg/apis/registry/v1"
)

// edgeNodeRestriction enforces least-privilege isolation for SubjectKindEdgeNode credentials:
//   - iam.gamepanel.io: owner user profile users/{ownerUser} (get/patch), friendships (list/watch/delete),
//     and friendrequests (list/watch/create/patch) only when bound to an approving OwnerUser;
//   - registry.gamepanel.io: read-only packages (list/get/icon), artifacts (list/get), and blobs (get) when OwnerUser is set;
//   - core.gamepanel.io: read-only apps catalog, lobbyrooms (list/watch/get/join, plus update/delete when OwnerUser is set),
//     saves (cluster accessible list/workspaces + tenant & authorized cross-workspace CRUD/complete/download when OwnerUser is set),
//     tenant-scoped relayleases (device ownership enforced by handler),
//     tenant-scoped instances read + instances/files backup transfer (actions restricted in handler) when OwnerUser is set,
//     and self edgenodes/{name}/{status,tunnel}.
//
// Every other API group, tenant, or resource is hard-denied.
func edgeNodeRestriction(a AttributesRecord) (Decision, string) {
	if a.User.Tenant == "" || a.User.Name == "" || a.User.UID == "" {
		return DecisionDeny, "EdgeNodeRestriction: incomplete edge node identity claims"
	}
	if a.APIGroup == iamv1.GroupName {
		return edgeNodeIAMRestriction(a)
	}
	if a.APIGroup == registryv1.GroupName {
		return edgeNodeRegistryRestriction(a)
	}
	if a.APIGroup != corev1.GroupName {
		return DecisionDeny, "EdgeNodeRestriction: edge nodes may only access core.gamepanel.io, read-only registry.gamepanel.io, or whitelisted iam social resources"
	}
	if dec, reason, handled := edgeNodeTenantQuotaRestriction(a); handled {
		return dec, reason
	}
	if dec, reason, handled := edgeNodeLobbyRestriction(a); handled {
		return dec, reason
	}
	if dec, reason, handled := edgeNodeAppRestriction(a); handled {
		return dec, reason
	}
	if dec, reason, handled := edgeNodeCrossTenantSaveRestriction(a); handled {
		return dec, reason
	}
	if a.Tenant != a.User.Tenant {
		return DecisionDeny, "EdgeNodeRestriction: edge nodes may only access resources in their own bound tenant"
	}
	if a.Resource == corev1.ResourceRelayLeases && a.Subresource == "" {
		return DecisionAllow, "EdgeNodeRestriction: allowed tenant relaylease operation (owner enforced by handler)"
	}
	if a.Resource == corev1.ResourceTenantRedeem && a.Subresource == "" && a.Verb == iamv1.VerbCreate {
		if a.User.OwnerUser == "" {
			return DecisionDeny, "EdgeNodeRestriction: edge credential missing approving owner user"
		}
		return DecisionAllow, "EdgeNodeRestriction: allowed self-tenant redeem code activation"
	}
	if dec, reason, handled := edgeNodeInstanceBackupRestriction(a); handled {
		return dec, reason
	}
	if dec, reason, handled := edgeNodeSaveArchiveRestriction(a); handled {
		return dec, reason
	}
	if a.Resource != corev1.ResourceEdgeNodes || a.Name != a.User.Name {
		return DecisionDeny, "EdgeNodeRestriction: edge node may only access its own bound edgenode"
	}
	if a.Subresource == "status" && (a.Verb == iamv1.VerbUpdate || a.Verb == iamv1.VerbPatch) {
		return DecisionAllow, "EdgeNodeRestriction: allowed self edgenode status heartbeat"
	}
	if a.Subresource == corev1.SubresourceTunnel && a.Verb == iamv1.VerbGet {
		return DecisionAllow, "EdgeNodeRestriction: allowed self edgenode reverse tunnel"
	}
	return DecisionDeny, "EdgeNodeRestriction: edge nodes cannot perform " + a.Verb + " on edgenodes/" + a.Subresource
}

func edgeNodeTenantQuotaRestriction(a AttributesRecord) (Decision, string, bool) {
	if a.Resource != corev1.ResourceTenants || a.Tenant != "" {
		return DecisionNoOpinion, "", false
	}
	if a.Subresource == "" && a.Verb == iamv1.VerbGet && a.Name == a.User.Tenant {
		if a.User.OwnerUser == "" {
			return DecisionDeny, "EdgeNodeRestriction: edge credential missing approving owner user", true
		}
		return DecisionAllow, "EdgeNodeRestriction: allowed self-tenant quota read", true
	}
	return DecisionDeny, "EdgeNodeRestriction: edge nodes may only read their own bound tenant", true
}

func edgeNodeInstanceBackupRestriction(a AttributesRecord) (Decision, string, bool) {
	if a.Resource != string(corev1.ResourceInstances) {
		return DecisionNoOpinion, "", false
	}
	if a.User.OwnerUser == "" {
		return DecisionDeny, "EdgeNodeRestriction: edge credential missing approving owner user", true
	}
	if a.Subresource == "" && (a.Verb == iamv1.VerbList || a.Verb == iamv1.VerbGet) {
		return DecisionAllow, "EdgeNodeRestriction: allowed tenant cloud instance read for backup sync", true
	}
	if a.Subresource == "files" && a.Verb == iamv1.VerbCreate && a.Name != "" {
		return DecisionAllow, "EdgeNodeRestriction: allowed backup transfer action (restricted by handler)", true
	}
	return DecisionDeny, "EdgeNodeRestriction: disallowed instance operation for edge node", true
}

func edgeNodeCrossTenantSaveRestriction(a AttributesRecord) (Decision, string, bool) {
	if a.Resource != corev1.ResourceSaves {
		return DecisionNoOpinion, "", false
	}
	if a.Tenant == "" && ((a.Subresource == "" && a.Verb == iamv1.VerbList) || (a.Subresource == "" && a.Name == corev1.SubresourceWorkspaces && a.Verb == iamv1.VerbGet)) {
		if a.User.OwnerUser == "" {
			return DecisionDeny, "EdgeNodeRestriction: edge credential missing approving owner user", true
		}
		return DecisionAllow, "EdgeNodeRestriction: allowed accessible saves/workspaces query (filtered by owner user)", true
	}
	if a.Tenant != "" && a.Tenant != a.User.Tenant {
		isCrossAllowed := (a.Subresource == "" && (a.Verb == iamv1.VerbCreate || (a.Name != "" && (a.Verb == iamv1.VerbGet || a.Verb == iamv1.VerbDelete)))) ||
			(a.Name != "" && a.Subresource == corev1.SubresourceDownload && a.Verb == iamv1.VerbGet) ||
			(a.Name != "" && a.Subresource == corev1.SubresourceComplete && a.Verb == iamv1.VerbCreate)
		if isCrossAllowed {
			if a.User.OwnerUser == "" {
				return DecisionDeny, "EdgeNodeRestriction: edge credential missing approving owner user", true
			}
			return DecisionAllow, "EdgeNodeRestriction: allowed cross-workspace save operation (membership/role enforced by handler)", true
		}
	}
	return DecisionNoOpinion, "", false
}

func edgeNodeSaveArchiveRestriction(a AttributesRecord) (Decision, string, bool) {
	if a.Resource != corev1.ResourceSaves {
		return DecisionNoOpinion, "", false
	}
	if a.User.OwnerUser == "" {
		return DecisionDeny, "EdgeNodeRestriction: edge credential missing approving owner user", true
	}
	if a.Subresource == "" && (a.Verb == iamv1.VerbList || a.Verb == iamv1.VerbGet || a.Verb == iamv1.VerbCreate || a.Verb == iamv1.VerbDelete) {
		return DecisionAllow, "EdgeNodeRestriction: allowed tenant cloud save archive operation", true
	}
	if a.Subresource == corev1.SubresourceComplete && a.Verb == iamv1.VerbCreate && a.Name != "" {
		return DecisionAllow, "EdgeNodeRestriction: allowed cloud save archive upload completion", true
	}
	if a.Subresource == corev1.SubresourceDownload && a.Verb == iamv1.VerbGet && a.Name != "" {
		return DecisionAllow, "EdgeNodeRestriction: allowed cloud save archive download", true
	}
	return DecisionDeny, "EdgeNodeRestriction: disallowed save archive operation for edge node", true
}

func edgeNodeIAMRestriction(a AttributesRecord) (Decision, string) {
	if a.User.OwnerUser == "" {
		return DecisionDeny, "EdgeNodeRestriction: edge credential missing approving owner user"
	}
	if a.Subresource == "" && a.Resource == iamv1.ResourceUsers && a.Name == a.User.OwnerUser &&
		(a.Verb == iamv1.VerbGet || a.Verb == iamv1.VerbPatch) {
		return DecisionAllow, "EdgeNodeRestriction: allowed owner user profile access"
	}
	if a.Subresource == "" && a.Resource == iamv1.ResourceFriendships &&
		(a.Verb == iamv1.VerbList || a.Verb == iamv1.VerbWatch || a.Verb == iamv1.VerbDelete) {
		return DecisionAllow, "EdgeNodeRestriction: allowed friendship access for approving owner user"
	}
	if a.Subresource == "" && a.Resource == iamv1.ResourceFriendRequests &&
		(a.Verb == iamv1.VerbList || a.Verb == iamv1.VerbWatch || a.Verb == iamv1.VerbCreate || a.Verb == iamv1.VerbPatch) {
		return DecisionAllow, "EdgeNodeRestriction: allowed friendrequest access for approving owner user"
	}
	return DecisionDeny, "EdgeNodeRestriction: edge nodes may only access owner profile or friendships/friendrequests in iam.gamepanel.io"
}

func edgeNodeLobbyRestriction(a AttributesRecord) (Decision, string, bool) {
	if a.Resource != corev1.ResourceLobbyRooms {
		return DecisionNoOpinion, "", false
	}
	if a.Subresource == "" && (a.Verb == iamv1.VerbList || a.Verb == iamv1.VerbWatch || a.Verb == iamv1.VerbGet) {
		return DecisionAllow, "EdgeNodeRestriction: allowed lobbyroom read", true
	}
	if a.Subresource == "" && (a.Verb == iamv1.VerbUpdate || a.Verb == iamv1.VerbDelete) {
		if a.User.OwnerUser == "" {
			return DecisionDeny, "EdgeNodeRestriction: edge credential missing approving owner user", true
		}
		return DecisionAllow, "EdgeNodeRestriction: allowed lobbyroom write for approving owner user", true
	}
	if a.Subresource == corev1.SubresourceJoin && a.Verb == iamv1.VerbCreate && a.Name != "" {
		return DecisionAllow, "EdgeNodeRestriction: allowed lobbyroom join", true
	}
	return DecisionDeny, "EdgeNodeRestriction: disallowed lobbyroom operation", true
}

func edgeNodeAppRestriction(a AttributesRecord) (Decision, string, bool) {
	if a.Resource != corev1.ResourceApps {
		return DecisionNoOpinion, "", false
	}
	if a.User.OwnerUser == "" {
		return DecisionDeny, "EdgeNodeRestriction: edge credential missing approving owner user", true
	}
	if a.Tenant == "" && a.Subresource == "" && (a.Verb == iamv1.VerbList || a.Verb == iamv1.VerbGet) {
		return DecisionAllow, "EdgeNodeRestriction: allowed read-only app catalog access", true
	}
	return DecisionDeny, "EdgeNodeRestriction: disallowed app operation for edge node", true
}

func edgeNodeRegistryRestriction(a AttributesRecord) (Decision, string) {
	if a.User.OwnerUser == "" {
		return DecisionDeny, "EdgeNodeRestriction: edge credential missing approving owner user"
	}
	if a.Tenant != "" {
		return DecisionDeny, "EdgeNodeRestriction: registry resources are cluster-scoped"
	}
	switch a.Resource {
	case registryv1.ResourceInfo:
		if a.Subresource == "" && (a.Verb == iamv1.VerbGet || a.Verb == iamv1.VerbList) {
			return DecisionAllow, "EdgeNodeRestriction: allowed read-only registry info"
		}
	case registryv1.ResourceRepositories:
		if a.Subresource == "" && (a.Verb == iamv1.VerbList || a.Verb == iamv1.VerbGet) {
			return DecisionAllow, "EdgeNodeRestriction: allowed read-only registry repository list/get"
		}
	case registryv1.ResourcePackages:
		if a.Subresource == "" && (a.Verb == iamv1.VerbList || a.Verb == iamv1.VerbGet) {
			return DecisionAllow, "EdgeNodeRestriction: allowed read-only registry package search/get"
		}
		if a.Subresource == registryv1.SubresourceIcon && a.Verb == iamv1.VerbGet {
			return DecisionAllow, "EdgeNodeRestriction: allowed read-only registry package icon"
		}
	case registryv1.ResourceArtifacts:
		if a.Subresource == "" && (a.Verb == iamv1.VerbList || a.Verb == iamv1.VerbGet) {
			return DecisionAllow, "EdgeNodeRestriction: allowed read-only registry artifact pull-through"
		}
		if a.Subresource == registryv1.SubresourceStatus && a.Verb == iamv1.VerbGet {
			return DecisionAllow, "EdgeNodeRestriction: allowed read-only registry artifact status"
		}
	case registryv1.ResourceBlobs:
		if a.Subresource == "" && a.Verb == iamv1.VerbGet {
			return DecisionAllow, "EdgeNodeRestriction: allowed read-only registry blob download"
		}
	}
	return DecisionDeny, "EdgeNodeRestriction: disallowed registry operation for edge node"
}
