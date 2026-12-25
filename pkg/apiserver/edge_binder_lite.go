//go:build lite

package apiserver

import (
	apiruntime "github.com/smartcat999/game-panel-cloud/pkg/apiserver/runtime"
	"github.com/smartcat999/game-panel-cloud/pkg/infra/cache"
	sessionmodel "github.com/smartcat999/game-panel-cloud/pkg/models/iam/session"
	"github.com/smartcat999/game-panel-cloud/pkg/repo"
)

func buildEdgeNodeBinder(*repo.Registry, cache.Interface, sessionmodel.Operator) apiruntime.EdgeNodeBinder {
	return nil
}
