//go:build lite

package node

import (
	"context"

	corev1 "github.com/smartcat999/game-panel-cloud/pkg/apis/core/v1"
	"github.com/smartcat999/game-panel-cloud/pkg/infra/mq"
	"github.com/smartcat999/game-panel-cloud/pkg/repo"
)

func wakeMatchingPrewarmJobs(context.Context, *repo.Registry, mq.Interface, *corev1.Node) {}
