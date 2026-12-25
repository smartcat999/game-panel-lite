//go:build lite

package node

import (
	"context"
	"fmt"

	"github.com/smartcat999/game-panel-cloud/pkg/models"
	"github.com/smartcat999/game-panel-cloud/pkg/repo"
)

func validateNodeGateway(_ context.Context, _ *repo.Registry, gatewayName string) error {
	if gatewayName != "" {
		return fmt.Errorf("%w: gateway binding is not supported in lite edition", models.ErrBadRequest)
	}
	return nil
}
