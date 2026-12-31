// Package tunnel registers all built-in game tunnel transport providers and exposes a single facade.
package tunnel

import (
	"context"

	"github.com/smartcat999/game-panel-cloud/pkg/cloudbridge/tunnel/driver"
	_ "github.com/smartcat999/game-panel-cloud/pkg/cloudbridge/tunnel/providers/relay"
)

const (
	DefaultDriver       = "relay"
	CloseGoingAway      = driver.CloseGoingAway
	CloseSuperseded     = driver.CloseSuperseded
	CloseQuotaExhausted = driver.CloseQuotaExhausted
	CloseRevoked        = driver.CloseRevoked
)

type (
	Spec          = driver.Spec
	Session       = driver.Session
	CloseReasoner = driver.CloseReasoner
)

// IsPermanentCloseCode reports whether automatic tunnel reconnect should stop.
func IsPermanentCloseCode(code int) bool { return driver.IsPermanentCloseCode(code) }

// Open establishes an outbound game tunnel using the named registered driver (defaults to "relay").
func Open(ctx context.Context, driverName string, spec Spec) (Session, error) {
	if driverName == "" {
		driverName = DefaultDriver
	}
	d, err := driver.Get(driverName)
	if err != nil {
		return nil, err
	}
	return d.Open(ctx, spec)
}
