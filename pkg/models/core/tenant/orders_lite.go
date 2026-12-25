//go:build lite

package tenant

import (
	"context"
	"fmt"

	corev1 "github.com/smartcat999/game-panel-cloud/pkg/apis/core/v1"
	metav1 "github.com/smartcat999/game-panel-cloud/pkg/apis/meta/v1"
	"github.com/smartcat999/game-panel-cloud/pkg/infra/db"
	"github.com/smartcat999/game-panel-cloud/pkg/models"
)

var errBillingUnavailableInLite = fmt.Errorf("%w: subscription billing is not enabled in lite edition", models.ErrForbidden)

func (o *operator) Redeem(context.Context, string, corev1.RedeemRequest) (*corev1.RedeemResponse, error) {
	return nil, errBillingUnavailableInLite
}

func (o *operator) ListOrders(context.Context, string, db.ListOptions) (*metav1.List[corev1.QuotaOrder], error) {
	return nil, errBillingUnavailableInLite
}

func (o *operator) CreateOrder(context.Context, string, corev1.CreateQuotaOrderRequest) (*corev1.QuotaOrder, error) {
	return nil, errBillingUnavailableInLite
}

func (o *operator) CancelOrder(context.Context, string, string, corev1.PatchQuotaOrderRequest) (*corev1.QuotaOrder, error) {
	return nil, errBillingUnavailableInLite
}

func (o *operator) ReclaimExpired(context.Context, string) (*corev1.ReclaimTenantResponse, error) {
	return nil, errBillingUnavailableInLite
}
