package authorization

import (
	"testing"

	corev1 "github.com/smartcat999/game-panel-cloud/pkg/apis/core/v1"
	iamv1 "github.com/smartcat999/game-panel-cloud/pkg/apis/iam/v1"
	"github.com/smartcat999/game-panel-cloud/pkg/apiserver/request"
)

type gatewayRestrictionCase struct {
	name string
	attr AttributesRecord
	want Decision
}

func gatewayRestrictionCases(gwUser request.UserInfo) []gatewayRestrictionCase {
	return []gatewayRestrictionCase{
		{
			name: "allow self relay-verify",
			attr: AttributesRecord{
				User: gwUser, APIGroup: corev1.GroupName, Resource: corev1.ResourceGateways,
				Name: "region-guangzhou", Subresource: corev1.SubresourceRelayVerify, Verb: iamv1.VerbCreate,
			},
			want: DecisionAllow,
		},
		{
			name: "allow self relay-metrics",
			attr: AttributesRecord{
				User: gwUser, APIGroup: corev1.GroupName, Resource: corev1.ResourceGateways,
				Name: "region-guangzhou", Subresource: corev1.SubresourceRelayMetrics, Verb: iamv1.VerbCreate,
			},
			want: DecisionAllow,
		},
		{
			name: "deny other gateway relay-metrics",
			attr: AttributesRecord{
				User: gwUser, APIGroup: corev1.GroupName, Resource: corev1.ResourceGateways,
				Name: "region-shanghai", Subresource: corev1.SubresourceRelayMetrics, Verb: iamv1.VerbCreate,
			},
			want: DecisionDeny,
		},
		{
			name: "deny other gateway relay-verify",
			attr: AttributesRecord{
				User: gwUser, APIGroup: corev1.GroupName, Resource: corev1.ResourceGateways,
				Name: "region-shanghai", Subresource: corev1.SubresourceRelayVerify, Verb: iamv1.VerbCreate,
			},
			want: DecisionDeny,
		},
		{
			name: "deny list gateways",
			attr: AttributesRecord{
				User: gwUser, APIGroup: corev1.GroupName, Resource: corev1.ResourceGateways, Verb: iamv1.VerbList,
			},
			want: DecisionDeny,
		},
		{
			name: "deny get self gateway",
			attr: AttributesRecord{
				User: gwUser, APIGroup: corev1.GroupName, Resource: corev1.ResourceGateways,
				Name: "region-guangzhou", Verb: iamv1.VerbGet,
			},
			want: DecisionDeny,
		},
		{
			name: "deny tenant resource",
			attr: AttributesRecord{
				User: gwUser, APIGroup: corev1.GroupName, Tenant: "admin",
				Resource: string(corev1.ResourceInstances), Verb: iamv1.VerbList,
			},
			want: DecisionDeny,
		},
	}
}

func TestGatewayRestriction(t *testing.T) {
	gwUser := request.UserInfo{
		Kind:   iamv1.SubjectKindGateway,
		Name:   "region-guangzhou",
		Groups: []string{request.GroupAuthenticated},
	}
	for _, tc := range gatewayRestrictionCases(gwUser) {
		t.Run(tc.name, func(t *testing.T) {
			if got, _ := gatewayRestriction(tc.attr); got != tc.want {
				t.Fatalf("gatewayRestriction() = %v, want %v", got, tc.want)
			}
		})
	}
}
