package authorization

import (
	corev1 "github.com/smartcat999/game-panel-cloud/pkg/apis/core/v1"
	iamv1 "github.com/smartcat999/game-panel-cloud/pkg/apis/iam/v1"
)

// gatewayRestriction enforces strict least-privilege isolation for SubjectKindGateway credentials:
// a per-gateway JWT may only call POST /apis/core.gamepanel.io/v1/gateways/{self}/relay-verify
// or POST /apis/core.gamepanel.io/v1/gateways/{self}/relay-metrics for itself.
// Every other REST API call is hard-denied.
func gatewayRestriction(a AttributesRecord) (Decision, string) {
	if a.User.Name == "" {
		return DecisionDeny, "GatewayRestriction: gateway identity missing name"
	}
	if a.APIGroup == corev1.GroupName &&
		a.Tenant == "" &&
		a.Resource == corev1.ResourceGateways &&
		a.Name == a.User.Name &&
		a.Verb == iamv1.VerbCreate &&
		(a.Subresource == corev1.SubresourceRelayVerify ||
			a.Subresource == corev1.SubresourceRelayMetrics ||
			a.Subresource == corev1.SubresourceP2PMetrics) {
		return DecisionAllow, "GatewayRestriction: allowed self gateway relay subresource"
	}
	return DecisionDeny, "GatewayRestriction: gateway credentials may only access relay subresources for their own gateway"
}
