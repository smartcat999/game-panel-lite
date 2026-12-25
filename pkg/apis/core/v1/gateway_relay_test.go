package v1

import (
	"testing"

	metav1 "github.com/smartcat999/game-panel-cloud/pkg/apis/meta/v1"
)

func TestGatewayRelayDefaultsAndValidation(t *testing.T) {
	gw := &Gateway{
		Metadata:  metav1.ObjectMeta{Name: "region-guangzhou"},
		Provider:  GatewayProviderEnvoy,
		Address:   "106.55.4.182",
		PortRange: &GatewayPortRange{Min: 20000, Max: 30000},
		Relay:     &GatewayRelayConfig{Enabled: true},
	}
	gw.DefaultMeta()
	if gw.Relay.Endpoint != "ws://106.55.4.182:18443/relay/v1/connect" {
		t.Fatalf("unexpected default relay endpoint: %q", gw.Relay.Endpoint)
	}
	if gw.Relay.PortRange == nil || gw.Relay.PortRange.Min != 30001 || gw.Relay.PortRange.Max != 39999 {
		t.Fatalf("expected non-overlapping default relay portRange 30001-39999, got %+v", gw.Relay.PortRange)
	}
	if err := gw.Validate(); err != nil {
		t.Fatalf("expected valid gateway with relay enabled, got %v", err)
	}

	overlap := &Gateway{
		Metadata:  metav1.ObjectMeta{Name: "region-guangzhou"},
		Provider:  GatewayProviderEnvoy,
		Address:   "106.55.4.182",
		PortRange: &GatewayPortRange{Min: 20000, Max: 30000},
		Relay: &GatewayRelayConfig{
			Enabled:   true,
			Endpoint:  "ws://106.55.4.182:18443/relay/v1/connect",
			PortRange: &GatewayPortRange{Min: 29999, Max: 35000},
		},
	}
	overlap.DefaultMeta()
	if err := overlap.Validate(); err == nil {
		t.Fatal("expected overlapping relay portRange to be rejected")
	}

	badScheme := &Gateway{
		Metadata:  metav1.ObjectMeta{Name: "region-guangzhou"},
		Provider:  GatewayProviderEnvoy,
		Address:   "106.55.4.182",
		PortRange: &GatewayPortRange{Min: 20000, Max: 30000},
		Relay: &GatewayRelayConfig{
			Enabled:   true,
			Endpoint:  "http://106.55.4.182:18443/relay/v1/connect",
			PortRange: &GatewayPortRange{Min: 30001, Max: 35000},
		},
	}
	badScheme.DefaultMeta()
	if err := badScheme.Validate(); err == nil {
		t.Fatal("expected http:// relay endpoint to be rejected")
	}
}
