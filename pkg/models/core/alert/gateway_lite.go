//go:build lite

package alert

import (
	"context"
	"time"

	corev1 "github.com/smartcat999/game-panel-cloud/pkg/apis/core/v1"
)

func (o *operator) evaluatePlatformGatewayRules(context.Context, []corev1.AlertRule, time.Time, func(*corev1.Alert)) {
}
