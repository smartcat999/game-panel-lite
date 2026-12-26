//go:build lite

package tenant

import (
	"context"

	corev1 "github.com/smartcat999/game-panel-cloud/pkg/apis/core/v1"
)

func hydrateRelayQuota(_ context.Context, _ *corev1.Tenant) {}
