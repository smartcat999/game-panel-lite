package upstream

import (
	"net/http"
	"net/http/httptest"
	"testing"

	iamv1 "github.com/smartcat999/game-panel-cloud/pkg/apis/iam/v1"
	registryv1 "github.com/smartcat999/game-panel-cloud/pkg/apis/registry/v1"
	"github.com/smartcat999/game-panel-cloud/pkg/apiserver/request"
)

func TestSanitizeUpstreamForCallerAllowsOnlyRegistryWorker(t *testing.T) {
	up := &registryv1.Upstream{APIKey: "engineer:secret-tok"}

	workerReq := httptest.NewRequest(http.MethodGet, "/apis/registry.gamepanel.io/v1/upstreams/factorio", nil)
	workerReq = workerReq.WithContext(request.WithUser(workerReq.Context(), request.UserInfo{
		Kind: request.KindSystem,
		Name: registryv1.PrincipalRegistryWorker,
	}))
	if got := sanitizeUpstreamForCaller(workerReq, up); got.APIKey != "engineer:secret-tok" {
		t.Fatalf("expected registry-worker to receive APIKey, got %q", got.APIKey)
	}

	adminReq := httptest.NewRequest(http.MethodGet, "/apis/registry.gamepanel.io/v1/upstreams/factorio", nil)
	adminReq = adminReq.WithContext(request.WithUser(adminReq.Context(), request.UserInfo{
		Kind: iamv1.SubjectKindUser,
		Name: "admin",
	}))
	if got := sanitizeUpstreamForCaller(adminReq, up); got.APIKey != "" {
		t.Fatalf("expected human user APIKey to be scrubbed, got %q", got.APIKey)
	}
}
