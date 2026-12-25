//go:build lite

package controller

import (
	"context"

	"github.com/smartcat999/game-panel-cloud/pkg/config"
	"github.com/smartcat999/game-panel-cloud/pkg/infra/cache"
	"github.com/smartcat999/game-panel-cloud/pkg/repo"
)

func setupGatewayRuntime(context.Context, *repo.Registry, cache.Interface, *config.Config) error {
	return nil
}
