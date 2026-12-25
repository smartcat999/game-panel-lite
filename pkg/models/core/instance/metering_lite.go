//go:build lite

package instance

import (
	"context"
	"time"

	corev1 "github.com/smartcat999/game-panel-cloud/pkg/apis/core/v1"
	"github.com/smartcat999/game-panel-cloud/pkg/infra/mq"
	"github.com/smartcat999/game-panel-cloud/pkg/repo"
	instancedb "github.com/smartcat999/game-panel-cloud/pkg/repo/core/instance"
)

type preparedObservationFact struct{}

func invalidateTenantMeteringCache(*repo.Registry, string) {}

func recordStaleObservationFacts(context.Context, *repo.Registry, *corev1.Instance, *corev1.Instance, time.Time, string) ([]mq.Event, error) {
	return nil, nil
}

func prepareObservationFacts(context.Context, *repo.Registry, *corev1.Instance, *corev1.Instance, time.Time, string) ([]preparedObservationFact, error) {
	return nil, nil
}

func toExecutionFactEntries([]preparedObservationFact) []instancedb.ExecutionFactEntry {
	return nil
}

func recordMeteringCloudEvents([]preparedObservationFact, *repo.Registry) {}

func factsToMQEvents([]preparedObservationFact) []mq.Event { return nil }

func factIDOf(preparedObservationFact) string { return "" }

func recordInstanceDeletedFact(context.Context, *repo.Registry, *corev1.Instance) error {
	return nil
}
