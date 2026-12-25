//go:build lite

package tenant

import apiruntime "github.com/smartcat999/game-panel-cloud/pkg/apiserver/runtime"

func addTenantBillingRoutes(*apiruntime.WebService, *handler) {}
