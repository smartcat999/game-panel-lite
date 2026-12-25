package savearchive

import (
	"context"
	"sort"
	"strings"

	corev1 "github.com/smartcat999/game-panel-cloud/pkg/apis/core/v1"
	iamv1 "github.com/smartcat999/game-panel-cloud/pkg/apis/iam/v1"
	metav1 "github.com/smartcat999/game-panel-cloud/pkg/apis/meta/v1"
	"github.com/smartcat999/game-panel-cloud/pkg/infra/db"
	"github.com/smartcat999/game-panel-cloud/pkg/models/iam/access"
	tenantroledb "github.com/smartcat999/game-panel-cloud/pkg/repo/iam/tenantrole"
)

func (o *operator) ListAccessible(ctx context.Context, caller iamv1.UserInfo, opts db.ListOptions) (*metav1.List[*corev1.SaveArchive], error) {
	tenants, displayMap, err := o.resolveAccessibleTenants(ctx, caller)
	if err != nil {
		return nil, err
	}
	list, err := o.db.ListByTenants(ctx, tenants, opts)
	if err != nil {
		return nil, err
	}
	for _, item := range list.Items {
		if item != nil {
			item.TenantDisplayName = displayMap[item.Metadata.Tenant]
		}
	}
	return list, nil
}

func (o *operator) CanAccessTenant(ctx context.Context, caller iamv1.UserInfo, tenant string) bool {
	target := strings.TrimSpace(tenant)
	if target == "" {
		return false
	}
	if caller.Kind == iamv1.SubjectKindSystem || (caller.Kind == iamv1.SubjectKindEdgeNode && caller.Tenant == target) {
		return true
	}
	tenants, _, err := o.resolveAccessibleTenants(ctx, caller)
	if err != nil {
		return false
	}
	for _, t := range tenants {
		if t == target {
			return true
		}
	}
	return false
}

func (o *operator) ListWritableWorkspaces(ctx context.Context, caller iamv1.UserInfo) (*corev1.SaveWorkspaceList, error) {
	items, err := o.resolveWritableWorkspaces(ctx, caller)
	if err != nil {
		return nil, err
	}
	return &corev1.SaveWorkspaceList{
		TypeMeta: metav1.TypeMeta{APIVersion: corev1.GroupVersion, Kind: "SaveWorkspaceList"},
		Items:    items,
	}, nil
}

func (o *operator) CanWriteTenant(ctx context.Context, caller iamv1.UserInfo, tenant string) bool {
	target := strings.TrimSpace(tenant)
	if target == "" {
		return false
	}
	if caller.Kind == iamv1.SubjectKindSystem || (caller.Kind == iamv1.SubjectKindEdgeNode && caller.Tenant == target) {
		return true
	}
	items, err := o.resolveWritableWorkspaces(ctx, caller)
	if err != nil {
		return false
	}
	for _, ws := range items {
		if ws.Name == target {
			return true
		}
	}
	return false
}

func (o *operator) resolveWritableWorkspaces(ctx context.Context, caller iamv1.UserInfo) ([]corev1.SaveWorkspace, error) {
	effective := effectiveUserForSaves(caller)
	if effective.IsAnonymous() {
		return []corev1.SaveWorkspace{}, nil
	}
	if effective.Kind == iamv1.SubjectKindSystem || o.isGlobalTenantViewer(ctx, effective) {
		return o.listAllSaveWorkspaces(ctx)
	}
	byName := make(map[string]corev1.SaveWorkspace)
	if caller.Kind == iamv1.SubjectKindEdgeNode && caller.Tenant != "" {
		o.addWorkspaceByName(ctx, caller.Tenant, byName)
	}
	o.collectOwnedWorkspaces(ctx, effective.Name, byName)
	o.collectWritableMemberWorkspaces(ctx, effective, byName)
	return sortSaveWorkspaces(byName, caller.Tenant), nil
}

func (o *operator) listAllSaveWorkspaces(ctx context.Context) ([]corev1.SaveWorkspace, error) {
	list, err := o.tenantDB.List(ctx, db.ListOptions{})
	if err != nil {
		return nil, err
	}
	byName := make(map[string]corev1.SaveWorkspace, len(list.Items))
	for _, t := range list.Items {
		if t != nil && t.Metadata.Name != "" && t.Metadata.DeletionTimestamp == nil {
			byName[t.Metadata.Name] = toSaveWorkspace(t)
		}
	}
	return sortSaveWorkspaces(byName, ""), nil
}

func (o *operator) collectOwnedWorkspaces(ctx context.Context, owner string, out map[string]corev1.SaveWorkspace) {
	owned, err := o.tenantDB.List(ctx, db.ListOptions{FieldSelector: map[string]string{"spec.owner": owner}})
	if err != nil || owned == nil {
		return
	}
	for _, t := range owned.Items {
		if t != nil && t.Metadata.Name != "" && t.Metadata.DeletionTimestamp == nil {
			out[t.Metadata.Name] = toSaveWorkspace(t)
		}
	}
}

func (o *operator) collectWritableMemberWorkspaces(ctx context.Context, u iamv1.UserInfo, out map[string]corev1.SaveWorkspace) {
	if o.trbDB == nil || o.reg == nil {
		return
	}
	trbs, err := o.trbDB.List(ctx, db.ListOptions{FieldSelector: map[string]string{"subject": access.SubjectFilter(u)}})
	if err != nil || trbs == nil {
		return
	}
	roleDB := tenantroledb.NewDB(o.reg.Pool())
	for _, b := range trbs.Items {
		if b == nil || b.Metadata.Tenant == "" || !access.SubjectMatches(b.Subjects, u) {
			continue
		}
		if _, exists := out[b.Metadata.Tenant]; exists {
			continue
		}
		if roleAllowsSaveWrite(ctx, roleDB, b.Metadata.Tenant, b.RoleRef.Name) {
			o.addWorkspaceByName(ctx, b.Metadata.Tenant, out)
		}
	}
}

func roleAllowsSaveWrite(ctx context.Context, roleDB *tenantroledb.DB, tenant, roleName string) bool {
	if roleName == "tenant-admin" || roleName == "instance-operator" {
		return true
	}
	if roleDB == nil || roleName == "" {
		return false
	}
	role, err := roleDB.Get(ctx, tenant, roleName)
	if err != nil || role == nil {
		return false
	}
	for _, rule := range role.Rules {
		if ruleMatchesAny(rule.APIGroups, corev1.GroupName) &&
			ruleMatchesAny(rule.Resources, corev1.ResourceSaves) &&
			ruleMatchesAny(rule.Verbs, iamv1.VerbCreate) {
			return true
		}
	}
	return false
}

func ruleMatchesAny(list []string, want string) bool {
	for _, item := range list {
		if item == "*" || item == want {
			return true
		}
	}
	return false
}

func (o *operator) addWorkspaceByName(ctx context.Context, tenant string, out map[string]corev1.SaveWorkspace) {
	if t, err := o.tenantDB.Get(ctx, tenant); err == nil && t != nil && t.Metadata.DeletionTimestamp == nil {
		out[t.Metadata.Name] = toSaveWorkspace(t)
	}
}

func toSaveWorkspace(t *corev1.Tenant) corev1.SaveWorkspace {
	return corev1.SaveWorkspace{
		Name:        t.Metadata.Name,
		DisplayName: cleanTenantDisplayName(t),
		Type:        t.Spec.Type,
	}
}

func sortSaveWorkspaces(m map[string]corev1.SaveWorkspace, primary string) []corev1.SaveWorkspace {
	items := make([]corev1.SaveWorkspace, 0, len(m))
	for _, ws := range m {
		items = append(items, ws)
	}
	sort.Slice(items, func(i, j int) bool {
		if primary != "" && (items[i].Name == primary) != (items[j].Name == primary) {
			return items[i].Name == primary
		}
		if items[i].Type != items[j].Type {
			return items[i].Type == corev1.TenantTypePersonal
		}
		return items[i].Name < items[j].Name
	})
	return items
}

func (o *operator) resolveAccessibleTenants(ctx context.Context, caller iamv1.UserInfo) ([]string, map[string]string, error) {
	effective := effectiveUserForSaves(caller)
	if effective.IsAnonymous() {
		return nil, map[string]string{}, nil
	}
	if effective.Kind == iamv1.SubjectKindSystem || o.isGlobalTenantViewer(ctx, effective) {
		return o.listAllTenantNames(ctx)
	}
	visible := make(map[string]string)
	if caller.Kind == iamv1.SubjectKindEdgeNode && caller.Tenant != "" {
		visible[caller.Tenant] = o.lookupTenantDisplayName(ctx, caller.Tenant)
	}
	o.collectOwnedTenants(ctx, effective.Name, visible)
	o.collectMemberTenants(ctx, effective, visible)
	names := make([]string, 0, len(visible))
	for name := range visible {
		names = append(names, name)
	}
	sort.Strings(names)
	return names, visible, nil
}

func effectiveUserForSaves(caller iamv1.UserInfo) iamv1.UserInfo {
	if caller.Kind == iamv1.SubjectKindEdgeNode {
		owner := strings.TrimSpace(caller.OwnerUser)
		if owner == "" {
			return iamv1.UserInfo{}
		}
		return iamv1.UserInfo{Kind: iamv1.SubjectKindUser, Name: owner}
	}
	return caller
}

func (o *operator) isGlobalTenantViewer(ctx context.Context, u iamv1.UserInfo) bool {
	if o.reg == nil || o.reg.Pool() == nil {
		return false
	}
	allowed, err := access.AllowsGlobal(ctx, o.reg, u, corev1.GroupName, corev1.ResourceTenants, iamv1.VerbGet, "*", nil)
	return err == nil && allowed
}

func (o *operator) listAllTenantNames(ctx context.Context) ([]string, map[string]string, error) {
	list, err := o.tenantDB.List(ctx, db.ListOptions{})
	if err != nil {
		return nil, nil, err
	}
	names := make([]string, 0, len(list.Items))
	displayMap := make(map[string]string, len(list.Items))
	for _, t := range list.Items {
		if t != nil && t.Metadata.Name != "" {
			names = append(names, t.Metadata.Name)
			displayMap[t.Metadata.Name] = cleanTenantDisplayName(t)
		}
	}
	return names, displayMap, nil
}

func (o *operator) collectOwnedTenants(ctx context.Context, owner string, visible map[string]string) {
	owned, err := o.tenantDB.List(ctx, db.ListOptions{FieldSelector: map[string]string{"spec.owner": owner}})
	if err != nil || owned == nil {
		return
	}
	for _, t := range owned.Items {
		if t != nil && t.Metadata.Name != "" {
			visible[t.Metadata.Name] = cleanTenantDisplayName(t)
		}
	}
}

func (o *operator) collectMemberTenants(ctx context.Context, u iamv1.UserInfo, visible map[string]string) {
	if o.trbDB == nil {
		return
	}
	trbs, err := o.trbDB.List(ctx, db.ListOptions{FieldSelector: map[string]string{"subject": access.SubjectFilter(u)}})
	if err != nil || trbs == nil {
		return
	}
	for _, b := range trbs.Items {
		if b != nil && b.Metadata.Tenant != "" && access.SubjectMatches(b.Subjects, u) {
			if _, exists := visible[b.Metadata.Tenant]; !exists {
				visible[b.Metadata.Tenant] = o.lookupTenantDisplayName(ctx, b.Metadata.Tenant)
			}
		}
	}
}

func (o *operator) lookupTenantDisplayName(ctx context.Context, tenant string) string {
	if t, err := o.tenantDB.Get(ctx, tenant); err == nil && t != nil {
		return cleanTenantDisplayName(t)
	}
	return tenant
}

func cleanTenantDisplayName(t *corev1.Tenant) string {
	name := strings.TrimSpace(t.Spec.DisplayName)
	if name == "" {
		return t.Metadata.Name
	}
	return name
}
