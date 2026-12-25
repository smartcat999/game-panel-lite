//go:build lite

package tenant

import (
	"context"

	corev1 "github.com/smartcat999/game-panel-cloud/pkg/apis/core/v1"
	"github.com/smartcat999/game-panel-cloud/pkg/infra/mq"
	"github.com/smartcat999/game-panel-cloud/pkg/repo"
	tenantdb "github.com/smartcat999/game-panel-cloud/pkg/repo/core/tenant"
)

func flushTenantBillingOutbox(context.Context, *repo.Registry, mq.Interface, *corev1.Tenant) error {
	return nil
}

func reconcileSubscriptionStatus(ctx context.Context, reg *repo.Registry, bus mq.Interface, tenantDB *tenantdb.DB, name string, expectedUsage corev1.ResourceList, instances []*corev1.Instance) error {
	cur, err := tenantDB.Get(ctx, name)
	if err != nil {
		return err
	}
	return reconcileManualStatus(ctx, reg, bus, tenantDB, cur, expectedUsage, instances)
}
