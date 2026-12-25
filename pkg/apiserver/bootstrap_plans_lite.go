//go:build lite

package apiserver

import (
	"context"

	"github.com/smartcat999/game-panel-cloud/pkg/repo"
)

func seedBuiltInResourcePlans(context.Context, *repo.Registry) error {
	return nil
}
