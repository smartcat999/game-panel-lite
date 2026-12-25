package apiserver

import (
	"net/http"
	"strings"

	apiruntime "github.com/smartcat999/game-panel-cloud/pkg/apiserver/runtime"
	"github.com/smartcat999/game-panel-cloud/pkg/config"
)

const CapabilitiesPath = "/apis/meta/v1/capabilities"

// FeatureFlags advertises which platform capabilities are active so a single web frontend
// adapts cleanly between Cloud and Lite editions without diverging UI code.
type FeatureFlags struct {
	MultiTenant        bool `json:"multiTenant"`
	Billing            bool `json:"billing"`
	Gateways           bool `json:"gateways"`
	Prewarm            bool `json:"prewarm"`
	EdgeNodes          bool `json:"edgeNodes"`
	Lobby              bool `json:"lobby"`
	ObservabilityStack bool `json:"observabilityStack"`
	Registry           bool `json:"registry"`
	SaveArchives       bool `json:"saveArchives"`
	Alerts             bool `json:"alerts"`
	CloudBinding       bool `json:"cloudBinding"`
	ReleaseCheck       bool `json:"releaseCheck"`
	EmailAuth          bool `json:"emailAuth"`
	SelfRegister       bool `json:"selfRegister"`
}

// Capabilities is the read-only payload served at GET /apis/meta/v1/capabilities.
type Capabilities struct {
	Edition      string       `json:"edition"`
	RegistryMode string       `json:"registryMode,omitempty"`
	Features     FeatureFlags `json:"features"`
}

func currentCapabilities() Capabilities {
	cfg := config.Get()
	isLite := builtForLite || strings.EqualFold(strings.TrimSpace(cfg.Edition), config.EditionLite)
	edition := config.EditionCloud
	if isLite {
		edition = config.EditionLite
	}
	hasExternalLogs := strings.TrimSpace(cfg.Observability.VictoriaLogsURL) != ""
	regMode := strings.TrimSpace(cfg.Registry.Mode)
	if regMode == "" {
		regMode = config.RegistryModeEmbedded
	}
	return Capabilities{
		Edition:      edition,
		RegistryMode: regMode,
		Features: FeatureFlags{
			MultiTenant:        !isLite,
			Billing:            !isLite,
			Gateways:           !isLite,
			Prewarm:            !isLite,
			EdgeNodes:          !isLite,
			Lobby:              !isLite,
			ObservabilityStack: !isLite || hasExternalLogs,
			Registry:           true,
			SaveArchives:       true,
			Alerts:             !isLite,
			CloudBinding:       isLite,
			ReleaseCheck:       isLite,
			EmailAuth:          cfg.Mail.IsConfigured(),
			SelfRegister:       !isLite && cfg.Mail.AllowSelfRegister,
		},
	}
}

func handleCapabilities(w http.ResponseWriter, _ *http.Request) {
	apiruntime.WriteJSON(w, http.StatusOK, currentCapabilities())
}
