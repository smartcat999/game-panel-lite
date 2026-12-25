package authorization

import (
	"context"
	"strings"

	corev1 "github.com/smartcat999/game-panel-cloud/pkg/apis/core/v1"
	iamv1 "github.com/smartcat999/game-panel-cloud/pkg/apis/iam/v1"
	registryv1 "github.com/smartcat999/game-panel-cloud/pkg/apis/registry/v1"
	"github.com/smartcat999/game-panel-cloud/pkg/apiserver/request"
	"github.com/smartcat999/game-panel-cloud/pkg/config"
)

// PathAuthorizer authorizes non-resource URLs (/healthz, /readyz) and session lifecycle endpoints
// (modeled after KubeSphere pkg/apiserver/authorization/path). All resource/subresource permissions
// (including self-access on /apis/iam.gamepanel.io/v1/users/{name}) are evaluated by RBACAuthorizer.
type PathAuthorizer struct {
	nonResourcePublicPaths map[string]bool
}

func NewPathAuthorizer() *PathAuthorizer {
	return &PathAuthorizer{
		nonResourcePublicPaths: map[string]bool{
			"/healthz":    true,
			"/livez":      true,
			"/readyz":     true,
			"/metrics":    true,
			"/openapi/v3": true,
		},
	}
}

func (p *PathAuthorizer) Authorize(_ context.Context, a AttributesRecord) (Decision, string, error) {
	if !a.IsResourceRequest {
		if p.nonResourcePublicPaths[a.Path] {
			return DecisionAllow, "public non-resource path", nil
		}
		return DecisionNoOpinion, "", nil
	}

	for _, fn := range []func(AttributesRecord) (Decision, string){authorizePublicResource, authorizeAnonymousRegistry, authorizeDeviceAuth, authorizeSocialAndLobby} {
		if decision, reason := fn(a); decision != DecisionNoOpinion {
			return decision, reason, nil
		}
	}

	// Authenticated non-registry-token principals may read platform release metadata (GET /apis/core.gamepanel.io/v1/releases/{name}).
	if !a.User.IsAnonymous() && a.User.Kind != iamv1.SubjectKindRegistryToken &&
		a.APIGroup == corev1.GroupName && a.Resource == corev1.ResourceReleases &&
		a.Subresource == "" && a.Verb == iamv1.VerbGet {
		return DecisionAllow, "authenticated release metadata read", nil
	}

	// Authenticated users can always list, inspect, or revoke their own active sessions.
	if !a.User.IsAnonymous() && a.User.Kind == iamv1.SubjectKindUser &&
		a.APIGroup == iamv1.GroupName && a.Resource == iamv1.ResourceSessions && a.Subresource == "" {
		if a.Name == "" && (a.Verb == iamv1.VerbList || a.Verb == iamv1.VerbDelete) {
			return DecisionAllow, "authenticated self-session collection access", nil
		}
		if a.Name != "" && (a.Verb == iamv1.VerbGet || a.Verb == iamv1.VerbDelete) && isOwnSessionName(a.User, a.Name) {
			return DecisionAllow, "authenticated self-session access", nil
		}
	}

	return DecisionNoOpinion, "", nil
}

func authorizePublicResource(a AttributesRecord) (Decision, string) {
	// Read-only platform edition/capabilities discovery used by the web console before and after login.
	if a.Path == "/apis/meta/v1/capabilities" && (a.Verb == iamv1.VerbList || a.Verb == iamv1.VerbGet) {
		return DecisionAllow, "public platform capabilities read"
	}
	// Token issuance (POST /apis/iam.gamepanel.io/v1/sessions) is open to unauthenticated callers.
	if a.APIGroup == iamv1.GroupName && a.Resource == iamv1.ResourceSessions && a.Verb == iamv1.VerbCreate {
		return DecisionAllow, "public session creation"
	}
	// Public email verification code issuance and verified password reset.
	if a.APIGroup == iamv1.GroupName && a.Subresource == "" && a.Verb == iamv1.VerbCreate &&
		(a.Resource == iamv1.ResourceVerificationCodes || a.Resource == iamv1.ResourcePasswordResets) {
		return DecisionAllow, "public email verification or password reset"
	}
	// Public self-registration (POST /apis/iam.gamepanel.io/v1/users) on Cloud when enabled.
	if a.User.IsAnonymous() && a.APIGroup == iamv1.GroupName && a.Resource == iamv1.ResourceUsers &&
		a.Subresource == "" && a.Verb == iamv1.VerbCreate && isCloudSelfRegisterOpen() {
		return DecisionAllow, "public cloud self-registration"
	}
	// Public read-only access to the application marketplace catalog (handler filters to published apps for anonymous callers).
	if a.User.IsAnonymous() && a.APIGroup == corev1.GroupName && a.Resource == corev1.ResourceApps && a.Subresource == "" &&
		(a.Verb == iamv1.VerbList || a.Verb == iamv1.VerbGet) {
		return DecisionAllow, "public app marketplace read"
	}
	// HMAC-SHA256 signed registry package icon proxy (GET /apis/registry.gamepanel.io/v1/packages/{name}/icon?u=...&sig=...).
	if a.APIGroup == registryv1.GroupName && a.Resource == registryv1.ResourcePackages && a.Subresource == registryv1.SubresourceIcon &&
		a.Verb == iamv1.VerbGet {
		return DecisionAllow, "signed registry package icon read"
	}
	// Signed file ticket requests (GET/PUT/DELETE/POST .../instances/{name}/files?ticket=...): the ticket
	// is the credential and is verified against the hosting node token by the handler before proxying.
	if a.HasFileTicket && a.APIGroup == corev1.GroupName && a.Resource == string(corev1.ResourceInstances) && a.Subresource == corev1.SubresourceFiles && a.Name != "" &&
		(a.Verb == iamv1.VerbGet || a.Verb == iamv1.VerbUpdate || a.Verb == iamv1.VerbDelete || a.Verb == iamv1.VerbCreate) {
		return DecisionAllow, "signed instance file ticket"
	}
	// Public workspace invitation inspection and redemption (GET/POST /apis/core.gamepanel.io/v1/tenants/{tenant}/invites/{token});
	// the HMAC-SHA256 signed token in {name} is verified by the handler.
	if a.APIGroup == corev1.GroupName && a.Resource == corev1.ResourceInvites && a.Name != "" &&
		(a.Verb == iamv1.VerbGet || a.Verb == iamv1.VerbCreate) {
		return DecisionAllow, "public workspace invite token verification"
	}
	return DecisionNoOpinion, ""
}

func authorizeSocialAndLobby(a AttributesRecord) (Decision, string) {
	if a.User.IsAnonymous() || a.User.Kind != iamv1.SubjectKindUser {
		return DecisionNoOpinion, ""
	}
	if a.APIGroup == corev1.GroupName && a.Resource == corev1.ResourceLobbyRooms {
		if a.Subresource == "" && (a.Verb == iamv1.VerbList || a.Verb == iamv1.VerbWatch || a.Verb == iamv1.VerbGet || a.Verb == iamv1.VerbUpdate || a.Verb == iamv1.VerbDelete) {
			return DecisionAllow, "authenticated user lobbyroom access"
		}
		if a.Subresource == corev1.SubresourceJoin && a.Verb == iamv1.VerbCreate && a.Name != "" {
			return DecisionAllow, "authenticated user lobbyroom join"
		}
	}
	if a.APIGroup == iamv1.GroupName && a.Subresource == "" {
		if a.Resource == iamv1.ResourceFriendships && (a.Verb == iamv1.VerbList || a.Verb == iamv1.VerbWatch || (a.Verb == iamv1.VerbDelete && a.Name != "")) {
			return DecisionAllow, "authenticated user friendship access"
		}
		if a.Resource == iamv1.ResourceFriendRequests && (a.Verb == iamv1.VerbList || a.Verb == iamv1.VerbWatch || a.Verb == iamv1.VerbCreate || (a.Verb == iamv1.VerbPatch && a.Name != "")) {
			return DecisionAllow, "authenticated user friendrequest access"
		}
	}
	return DecisionNoOpinion, ""
}

func authorizeDeviceAuth(a AttributesRecord) (Decision, string) {
	if a.APIGroup != iamv1.GroupName || a.Resource != iamv1.ResourceDeviceAuthorizations || a.Subresource != "" {
		return DecisionNoOpinion, ""
	}
	if a.Verb == iamv1.VerbCreate || (a.Verb == iamv1.VerbGet && a.Name != "") {
		return DecisionAllow, "public device authorization flow"
	}
	if a.Verb == iamv1.VerbPatch && a.Name != "" && !a.User.IsAnonymous() && a.User.Kind == iamv1.SubjectKindUser {
		return DecisionAllow, "authenticated user device authorization confirmation"
	}
	return DecisionNoOpinion, ""
}

func isCloudSelfRegisterOpen() bool {
	cfg := config.Get()
	if cfg == nil {
		return false
	}
	if strings.EqualFold(strings.TrimSpace(cfg.Edition), config.EditionLite) {
		return false
	}
	return cfg.Mail.AllowSelfRegister
}

func isOwnSessionName(u request.UserInfo, name string) bool {
	if u.SessionID != "" && name == u.SessionID {
		return true
	}
	return u.Name != "" && hasUserSessionIDFormat(u.Name, name)
}

func hasUserSessionIDFormat(username, name string) bool {
	prefix := username + "-"
	if !strings.HasPrefix(name, prefix) {
		return false
	}
	hexPart := strings.TrimPrefix(name, prefix)
	if len(hexPart) != 16 {
		return false
	}
	for i := range len(hexPart) {
		c := hexPart[i]
		if (c < '0' || c > '9') && (c < 'a' || c > 'f') {
			return false
		}
	}
	return true
}
