//go:build lite

package authorization

import "context"

func (r *RBACAuthorizer) loadCloudCoreLabels(context.Context, AttributesRecord) map[string]string {
	return nil
}
