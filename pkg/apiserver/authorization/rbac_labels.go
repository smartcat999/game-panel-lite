package authorization

import (
	"context"

	corev1 "github.com/smartcat999/game-panel-cloud/pkg/apis/core/v1"
	iamv1 "github.com/smartcat999/game-panel-cloud/pkg/apis/iam/v1"
	registryv1 "github.com/smartcat999/game-panel-cloud/pkg/apis/registry/v1"
	appdb "github.com/smartcat999/game-panel-cloud/pkg/repo/core/app"
	instancedb "github.com/smartcat999/game-panel-cloud/pkg/repo/core/instance"
	nodedb "github.com/smartcat999/game-panel-cloud/pkg/repo/core/node"
	runtimeclassdb "github.com/smartcat999/game-panel-cloud/pkg/repo/core/runtimeclass"
	tenantdb "github.com/smartcat999/game-panel-cloud/pkg/repo/core/tenant"
	globalroledb "github.com/smartcat999/game-panel-cloud/pkg/repo/iam/globalrole"
	globalrolebindingdb "github.com/smartcat999/game-panel-cloud/pkg/repo/iam/globalrolebinding"
	tenantroledb "github.com/smartcat999/game-panel-cloud/pkg/repo/iam/tenantrole"
	tenantrolebindingdb "github.com/smartcat999/game-panel-cloud/pkg/repo/iam/tenantrolebinding"
	userdb "github.com/smartcat999/game-panel-cloud/pkg/repo/iam/user"
	artifactdb "github.com/smartcat999/game-panel-cloud/pkg/repo/registry/artifact"
	blobdb "github.com/smartcat999/game-panel-cloud/pkg/repo/registry/blob"
	blobuploaddb "github.com/smartcat999/game-panel-cloud/pkg/repo/registry/blobupload"
	pkgdb "github.com/smartcat999/game-panel-cloud/pkg/repo/registry/pkg"
	policydb "github.com/smartcat999/game-panel-cloud/pkg/repo/registry/policy"
	repositorydb "github.com/smartcat999/game-panel-cloud/pkg/repo/registry/repository"
	upstreamdb "github.com/smartcat999/game-panel-cloud/pkg/repo/registry/upstream"
)

func nonNilLabels(labels map[string]string) map[string]string {
	if labels == nil {
		return map[string]string{}
	}
	return labels
}

func (r *RBACAuthorizer) loadTargetLabels(ctx context.Context, a AttributesRecord) map[string]string {
	if r == nil || r.reg == nil || r.reg.Pool() == nil || a.Name == "" || a.Name == "*" {
		return nil
	}
	switch a.APIGroup {
	case iamv1.GroupName:
		return r.loadIAMLabels(ctx, a)
	case corev1.GroupName:
		return r.loadCoreLabels(ctx, a)
	case registryv1.GroupName:
		return r.loadRegistryLabels(ctx, a)
	default:
		return nil
	}
}

func (r *RBACAuthorizer) loadIAMLabels(ctx context.Context, a AttributesRecord) map[string]string {
	pool := r.reg.Pool()
	switch a.Resource {
	case iamv1.ResourceUsers:
		if o, err := userdb.NewDB(pool).Get(ctx, a.Name); err == nil && o != nil {
			return nonNilLabels(o.Metadata.Labels)
		}
	case iamv1.ResourceGlobalRoles:
		if o, err := globalroledb.NewDB(pool).Get(ctx, a.Name); err == nil && o != nil {
			return nonNilLabels(o.Metadata.Labels)
		}
	case iamv1.ResourceGlobalRoleBindings:
		if o, err := globalrolebindingdb.NewDB(pool).Get(ctx, a.Name); err == nil && o != nil {
			return nonNilLabels(o.Metadata.Labels)
		}
	case iamv1.ResourceTenantRoles:
		if a.Tenant != "" {
			if o, err := tenantroledb.NewDB(pool).Get(ctx, a.Tenant, a.Name); err == nil && o != nil {
				return nonNilLabels(o.Metadata.Labels)
			}
		}
	case iamv1.ResourceTenantRoleBindings:
		if a.Tenant != "" {
			if o, err := tenantrolebindingdb.NewDB(pool).Get(ctx, a.Tenant, a.Name); err == nil && o != nil {
				return nonNilLabels(o.Metadata.Labels)
			}
		}
	}
	return nil
}

func (r *RBACAuthorizer) loadCoreLabels(ctx context.Context, a AttributesRecord) map[string]string {
	pool := r.reg.Pool()
	switch a.Resource {
	case corev1.ResourceTenants:
		if o, err := tenantdb.NewDB(pool).Get(ctx, a.Name); err == nil && o != nil {
			return nonNilLabels(o.Metadata.Labels)
		}
	case corev1.ResourceRuntimeClasses:
		if o, err := runtimeclassdb.NewDB(pool).Get(ctx, a.Name); err == nil && o != nil {
			return nonNilLabels(o.Metadata.Labels)
		}
	case corev1.ResourceApps:
		if o, err := appdb.NewDB(pool).Get(ctx, a.Name); err == nil && o != nil {
			return nonNilLabels(o.Metadata.Labels)
		}
	case corev1.ResourceNodes:
		if o, err := nodedb.NewDB(pool).Get(ctx, a.Name); err == nil && o != nil {
			return nonNilLabels(o.Metadata.Labels)
		}
	case corev1.ResourcePrewarmJobs, corev1.ResourceGateways, corev1.ResourceExposures:
		return r.loadCloudCoreLabels(ctx, a)
	case string(corev1.ResourceInstances):
		if a.Tenant != "" {
			if o, err := instancedb.NewDB(pool).Get(ctx, a.Tenant, a.Name); err == nil && o != nil {
				return nonNilLabels(o.Metadata.Labels)
			}
		}
	}
	return nil
}

func (r *RBACAuthorizer) loadRegistryLabels(ctx context.Context, a AttributesRecord) map[string]string {
	pool := r.reg.Pool()
	switch a.Resource {
	case registryv1.ResourceUpstreams:
		if o, err := upstreamdb.NewDB(pool).Get(ctx, a.Name); err == nil && o != nil {
			return nonNilLabels(o.Metadata.Labels)
		}
	case registryv1.ResourceRepositories:
		if o, err := repositorydb.NewDB(pool).Get(ctx, a.Name); err == nil && o != nil {
			return nonNilLabels(o.Metadata.Labels)
		}
	case registryv1.ResourcePackages:
		if o, err := pkgdb.NewDB(pool).Get(ctx, a.Name); err == nil && o != nil {
			return nonNilLabels(o.Metadata.Labels)
		}
	case registryv1.ResourceArtifacts:
		if o, err := artifactdb.NewDB(pool).Get(ctx, a.Name); err == nil && o != nil {
			return nonNilLabels(o.Metadata.Labels)
		}
	case registryv1.ResourceBlobs:
		if o, err := blobdb.NewDB(pool).Get(ctx, a.Name); err == nil && o != nil {
			return nonNilLabels(o.Metadata.Labels)
		}
	case registryv1.ResourceBlobUploads:
		if o, err := blobuploaddb.NewDB(pool).Get(ctx, a.Name); err == nil && o != nil {
			return nonNilLabels(o.Metadata.Labels)
		}
	case registryv1.ResourceReplicationPolicies:
		if o, err := policydb.NewDB(pool).Get(ctx, a.Name); err == nil && o != nil {
			return nonNilLabels(o.Metadata.Labels)
		}
	}
	return nil
}
