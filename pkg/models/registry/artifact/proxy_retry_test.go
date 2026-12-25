package artifact

import (
	"testing"
	"time"

	metav1 "github.com/smartcat999/game-panel-cloud/pkg/apis/meta/v1"
	registryv1 "github.com/smartcat999/game-panel-cloud/pkg/apis/registry/v1"
)

func TestShouldAutoRetryProxy(t *testing.T) {
	now := time.Date(2026, 12, 25, 14, 20, 0, 0, time.UTC)
	failedAt := now.Add(-5 * time.Minute)
	newArt := func() *registryv1.Artifact {
		return &registryv1.Artifact{
			Metadata: metav1.ObjectMeta{
				Name:              "mc-paper.paper.26.3",
				CreationTimestamp: failedAt.Add(-time.Minute),
			},
			Status: registryv1.ArtifactStatus{
				Phase: registryv1.ArtifactPhaseFailed,
				Conditions: []metav1.Condition{
					{Type: metav1.ConditionTypeReady, Status: metav1.ConditionFalse, LastTransitionTime: failedAt},
				},
			},
		}
	}

	if !shouldAutoRetryProxy(newArt(), failedAt.Add(time.Minute), now) {
		t.Fatalf("expected retry when retryAfter is strictly after failure time")
	}
	if shouldAutoRetryProxy(newArt(), failedAt, now) {
		t.Fatalf("expected no retry when retryAfter equals failure time")
	}
	if shouldAutoRetryProxy(newArt(), failedAt.Add(-time.Second), now) {
		t.Fatalf("expected no retry when retryAfter is before failure time")
	}
	if shouldAutoRetryProxy(newArt(), now.Add(2*time.Minute), now) {
		t.Fatalf("expected no retry for far-future retryAfter")
	}

	alreadyRetried := newArt()
	alreadyRetried.Metadata.Annotations = map[string]string{
		registryv1.AnnotationRetryRequestedAt: failedAt.Add(2 * time.Minute).Format(time.RFC3339Nano),
	}
	if shouldAutoRetryProxy(alreadyRetried, failedAt.Add(2*time.Minute), now) {
		t.Fatalf("expected idempotent skip when same retryAfter was already processed")
	}
	if !shouldAutoRetryProxy(alreadyRetried, failedAt.Add(3*time.Minute), now) {
		t.Fatalf("expected retry when a newer retryAfter arrives")
	}

	readyArt := newArt()
	readyArt.Status.Phase = registryv1.ArtifactPhaseReady
	if shouldAutoRetryProxy(readyArt, failedAt.Add(time.Minute), now) {
		t.Fatalf("expected no retry for Ready artifact")
	}
}
