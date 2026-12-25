package controller

import (
	"context"

	"github.com/smartcat999/game-panel-cloud/pkg/config"
	"github.com/smartcat999/game-panel-cloud/pkg/infra/cache"
	"github.com/smartcat999/game-panel-cloud/pkg/infra/mq"
	settingmodel "github.com/smartcat999/game-panel-cloud/pkg/models/core/setting"
	"github.com/smartcat999/game-panel-cloud/pkg/repo"
)

// Setup installs the runtime dependencies every controller host needs and returns a Manager whose
// resync leadership is elected through cacheStore. It is shared by cmd/controller-manager,
// apiserver's embedded controller mode, and cmd/gamepanel-lite.
func Setup(ctx context.Context, reg *repo.Registry, cacheStore cache.Interface, bus mq.Interface, cfg *config.Config) (*Manager, error) {
	if cfg == nil {
		cfg = config.Get()
	}
	if reg != nil && reg.Pool() != nil {
		go settingmodel.WatchAndSync(ctx, reg, bus, &cfg.Auth)
	}
	if err := setupGatewayRuntime(ctx, reg, cacheStore, cfg); err != nil {
		return nil, err
	}
	return NewManager(reg, &cfg.Controller, bus, WithLeaseStore(cacheStore)), nil
}
