package authorization

import (
	"testing"

	corev1 "github.com/smartcat999/game-panel-cloud/pkg/apis/core/v1"
	iamv1 "github.com/smartcat999/game-panel-cloud/pkg/apis/iam/v1"
)

func TestNodeTaskRestriction(t *testing.T) {
	nodeUser := iamv1.UserInfo{Kind: iamv1.SubjectKindNode, Name: "node-a"}
	cases := []struct {
		name  string
		attr  AttributesRecord
		allow bool
	}{
		{"create cluster prewarm task", AttributesRecord{User: nodeUser, APIGroup: corev1.GroupName, Resource: corev1.ResourceTasks, Verb: iamv1.VerbCreate}, true},
		{"get cluster prewarm task", AttributesRecord{User: nodeUser, APIGroup: corev1.GroupName, Resource: corev1.ResourceTasks, Name: "pw-job-node-a", Verb: iamv1.VerbGet}, true},
		{"update cluster task status", AttributesRecord{User: nodeUser, APIGroup: corev1.GroupName, Resource: corev1.ResourceTasks, Name: "pw-job-node-a", Subresource: "status", Verb: iamv1.VerbUpdate}, true},
		{"append cluster task log", AttributesRecord{User: nodeUser, APIGroup: corev1.GroupName, Resource: corev1.ResourceTasks, Name: "pw-job-node-a", Subresource: "log", Verb: iamv1.VerbCreate}, true},
		{"deny tenant task access", AttributesRecord{User: nodeUser, APIGroup: corev1.GroupName, Tenant: "admin", Resource: corev1.ResourceTasks, Name: "bak-1", Verb: iamv1.VerbGet}, false},
		{"deny task cancel by node", AttributesRecord{User: nodeUser, APIGroup: corev1.GroupName, Resource: corev1.ResourceTasks, Name: "pw-job-node-a", Subresource: "state", Verb: iamv1.VerbUpdate}, false},
		{"deny task delete by node", AttributesRecord{User: nodeUser, APIGroup: corev1.GroupName, Resource: corev1.ResourceTasks, Name: "pw-job-node-a", Verb: iamv1.VerbDelete}, false},
	}
	for _, tc := range cases {
		reason := nodeRestriction(tc.attr, nil)
		if (reason == "") != tc.allow {
			t.Fatalf("%s: allow=%v got reason=%q", tc.name, tc.allow, reason)
		}
	}
}
