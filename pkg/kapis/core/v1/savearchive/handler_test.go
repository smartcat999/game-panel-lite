package savearchive

import (
	"net/http"
	"net/http/httptest"
	"testing"
)

func TestExtractClientHostFallbackOrder(t *testing.T) {
	req := httptest.NewRequest(http.MethodGet, "https://cloud.gamepanel.site/apis/core.gamepanel.io/v1/tenants/admin/saves/s1/download", nil)
	if got := extractClientHost(req); got != "cloud.gamepanel.site" {
		t.Fatalf("expected r.Host fallback cloud.gamepanel.site, got %q", got)
	}

	req.Header.Set("X-Forwarded-Host", "proxy.gamepanel.site, internal:8080")
	if got := extractClientHost(req); got != "proxy.gamepanel.site" {
		t.Fatalf("expected X-Forwarded-Host proxy.gamepanel.site, got %q", got)
	}

	req.Header.Set("Referer", "https://console.gamepanel.site/saves")
	if got := extractClientHost(req); got != "console.gamepanel.site" {
		t.Fatalf("expected Referer host console.gamepanel.site, got %q", got)
	}

	req.Header.Set("Origin", "https://origin.gamepanel.site")
	if got := extractClientHost(req); got != "origin.gamepanel.site" {
		t.Fatalf("expected Origin host origin.gamepanel.site, got %q", got)
	}
}
