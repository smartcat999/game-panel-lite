package apiserver

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/smartcat999/game-panel-cloud/pkg/config"
)

func TestCapabilitiesEndpointReflectsEditionAndLogs(t *testing.T) {
	orig := config.Get()
	t.Cleanup(func() { config.Set(orig) })

	liteCfg := *orig
	liteCfg.Edition = config.EditionLite
	liteCfg.Observability.VictoriaLogsURL = ""
	config.Set(&liteCfg)

	rec := httptest.NewRecorder()
	handleCapabilities(rec, httptest.NewRequest(http.MethodGet, CapabilitiesPath, nil))
	if rec.Code != http.StatusOK {
		t.Fatalf("expected 200, got %d", rec.Code)
	}
	var got Capabilities
	if err := json.Unmarshal(rec.Body.Bytes(), &got); err != nil {
		t.Fatalf("decode capabilities: %v", err)
	}
	if got.Edition != config.EditionLite || got.Features.Gateways || got.Features.Billing || got.Features.ObservabilityStack || got.Features.Alerts {
		t.Fatalf("unexpected lite capabilities: %+v", got)
	}
	if !got.Features.Registry || !got.Features.SaveArchives || !got.Features.CloudBinding {
		t.Fatalf("expected core lite features enabled: %+v", got.Features)
	}

	liteCfg.Observability.VictoriaLogsURL = "http://vlogs:9428"
	config.Set(&liteCfg)
	if !currentCapabilities().Features.ObservabilityStack {
		t.Fatalf("expected observabilityStack enabled when victoriaLogsURL is configured")
	}
}
