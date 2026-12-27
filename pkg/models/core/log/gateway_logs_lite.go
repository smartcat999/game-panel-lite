//go:build lite

package log

import (
	"context"

	corev1 "github.com/smartcat999/game-panel-cloud/pkg/apis/core/v1"
)

func loadFilteredGatewayLogs(_ context.Context, _ normalizedQuery) []*corev1.LogEntry {
	return nil
}

func mergeGatewayLogs(vlItems []*corev1.LogEntry, vlTotal int, _ []*corev1.LogEntry, nq normalizedQuery) ([]*corev1.LogEntry, int) {
	return vlItems, max(vlTotal, nq.offset+len(vlItems))
}
