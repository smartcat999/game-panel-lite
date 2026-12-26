//go:build !lite

package tenant

import (
	"context"
	"time"

	corev1 "github.com/smartcat999/game-panel-cloud/pkg/apis/core/v1"
	gatewaydriver "github.com/smartcat999/game-panel-cloud/pkg/models/core/gateway/driver"
)

func hydrateRelayQuota(ctx context.Context, tenant *corev1.Tenant) {
	if tenant == nil {
		return
	}
	tenant.Status.Relay = gatewaydriver.BuildTenantRelayQuotaStatus(ctx, tenant, time.Now().UTC())
}
