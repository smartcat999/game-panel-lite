package savearchive

import (
	"context"
	"errors"
	"fmt"
	"path"
	"strconv"
	"strings"
	"time"

	corev1 "github.com/smartcat999/game-panel-cloud/pkg/apis/core/v1"
	"github.com/smartcat999/game-panel-cloud/pkg/config"
	"github.com/smartcat999/game-panel-cloud/pkg/infra/db"
	"github.com/smartcat999/game-panel-cloud/pkg/infra/mq"
	"github.com/smartcat999/game-panel-cloud/pkg/infra/s3"
	"github.com/smartcat999/game-panel-cloud/pkg/models"
	quotadb "github.com/smartcat999/game-panel-cloud/pkg/repo/core/quota"
	"github.com/smartcat999/game-panel-cloud/pkg/repo/pgutil"
)

func saveAllocationID(uid string) string { return "save:" + uid }

func saveOwner(tenantUID, saveUID, saveName string) pgutil.Owner {
	return pgutil.Owner{
		TenantUID:    tenantUID,
		InstanceUID:  "save:" + saveUID,
		InstanceName: "save:" + saveName,
	}
}

func (o *operator) validateActiveTenant(ctx context.Context, tenantName string) (*corev1.Tenant, error) {
	t, err := o.tenantDB.Get(ctx, tenantName)
	if err != nil {
		return nil, err
	}
	if t.Metadata.DeletionTimestamp != nil || t.Status.Phase == corev1.TenantPhaseSuspended || t.Status.Phase == corev1.TenantPhaseTerminating {
		return nil, fmt.Errorf("%w: tenant %q is not admitting save archives", models.ErrConflict, tenantName)
	}
	return t, nil
}

func (o *operator) reserveQuota(ctx context.Context, t *corev1.Tenant, saveUID, saveName string, bytes int64) error {
	limits, err := corev1.NormalizeLimits(t.Spec.Quota, t.Spec.UnlimitedQuota)
	if err != nil {
		return err
	}
	rv, err := strconv.ParseInt(t.Metadata.ResourceVersion, 10, 64)
	if err != nil || rv < 1 {
		rv = 1
	}
	if _, err := o.quotaDB.RequireAccountAt(ctx, t.Metadata.UID, rv, quotadb.QuotaPolicy{Limits: limits}); err != nil {
		if errors.Is(err, quotadb.ErrPolicySyncPending) {
			o.publishTenantReconcile(ctx, t.Metadata.Name)
			return fmt.Errorf("%w: workspace quota is syncing, please retry shortly", models.ErrConflict)
		}
		return err
	}
	owner := saveOwner(t.Metadata.UID, saveUID, saveName)
	allocID := saveAllocationID(saveUID)
	qty := corev1.Resources{BackupsCount: 1, BackupStorageBytes: bytes}
	if _, err := o.quotaDB.OpenAllocation(ctx, pgutil.AllocationIntent{
		AllocationID: allocID, Owner: owner, ResourceRevision: 1, Quantity: qty,
	}); err != nil {
		return mapQuotaError(err)
	}
	cmd := pgutil.Command{
		OperationID: "quota:Grant:save:" + saveUID, Domain: corev1.QuotaDomain,
		AccountID: t.Metadata.UID, AllocationID: allocID, Owner: owner,
		Kind: corev1.Grant, Quantity: qty, ExpectedVersion: 1, ResourceRevision: 1,
	}
	if _, err := o.quotaDB.RegisterCommand(ctx, cmd); err != nil {
		return mapQuotaError(err)
	}
	if _, err := o.quotaDB.TryGrant(ctx, cmd.OperationID); err != nil {
		return mapQuotaError(err)
	}
	return nil
}

func (o *operator) settleQuotaDecrease(ctx context.Context, tenantUID string, save *corev1.SaveArchive, actualBytes int64) error {
	if save.AllocationID == "" || actualBytes < 0 || actualBytes >= save.ReservedBytes {
		return nil
	}
	h, err := o.quotaDB.GetAllocation(ctx, save.AllocationID)
	if err != nil {
		return err
	}
	if h.Allocation.State != corev1.AllocationActive || h.Allocation.Current.BackupStorageBytes <= actualBytes {
		return nil
	}
	owner := saveOwner(tenantUID, save.Metadata.UID, save.Metadata.Name)
	plan := pgutil.ResourceChange{
		ChangeID:     "quota:settle:save:" + save.Metadata.UID,
		AllocationID: save.AllocationID,
		Owner:        owner,
		Binding:      pgutil.Binding{NodeUID: "save-vault", AttemptID: save.AllocationID, PlacementEpoch: 1},
		FromRevision: 1,
		ToRevision:   2,
		Old:          corev1.Resources{BackupsCount: 1, BackupStorageBytes: save.ReservedBytes},
		Target:       corev1.Resources{BackupsCount: 1, BackupStorageBytes: actualBytes},
	}
	change, err := o.quotaDB.RegisterChange(ctx, plan)
	if err != nil {
		return mapQuotaError(err)
	}
	cmd := pgutil.Command{
		OperationID:      "quota:SettleDecrease:save:" + save.Metadata.UID,
		Domain:           corev1.QuotaDomain,
		AccountID:        tenantUID,
		AllocationID:     save.AllocationID,
		Owner:            owner,
		Kind:             corev1.SettleDecrease,
		Quantity:         corev1.Resources{BackupStorageBytes: save.ReservedBytes - actualBytes},
		ExpectedVersion:  change.SourceVersion,
		ResourceRevision: 2,
		ChangePlanID:     plan.ChangeID,
	}
	if _, err := o.quotaDB.RegisterCommand(ctx, cmd); err != nil {
		return mapQuotaError(err)
	}
	if _, err := o.quotaDB.SettleDecrease(ctx, cmd.OperationID); err != nil {
		return mapQuotaError(err)
	}
	return nil
}

func (o *operator) releaseQuota(ctx context.Context, tenantUID string, save *corev1.SaveArchive, cleanupObj func() error) error {
	if save.AllocationID != "" {
		owner := saveOwner(tenantUID, save.Metadata.UID, save.Metadata.Name)
		reqCmd := pgutil.Command{
			OperationID: "quota:RequestClose:save:" + save.Metadata.UID, Domain: corev1.QuotaDomain,
			AccountID: tenantUID, AllocationID: save.AllocationID, Owner: owner,
			Kind: corev1.RequestClose, CloseIntentID: "delete:" + save.Metadata.UID,
		}
		if _, err := o.quotaDB.RequestClose(ctx, reqCmd); err != nil && !errors.Is(err, quotadb.ErrNotFound) {
			return mapQuotaError(err)
		}
	}
	if cleanupObj != nil {
		if err := cleanupObj(); err != nil {
			return err
		}
	}
	if save.AllocationID != "" {
		owner := saveOwner(tenantUID, save.Metadata.UID, save.Metadata.Name)
		finCmd := pgutil.Command{
			OperationID: "quota:FinalizeClose:save:" + save.Metadata.UID, Domain: corev1.QuotaDomain,
			AccountID: tenantUID, AllocationID: save.AllocationID, Owner: owner,
			Kind: corev1.FinalizeClose, CloseIntentID: "delete:" + save.Metadata.UID,
		}
		if _, err := o.quotaDB.FinalizeClose(ctx, finCmd); err != nil && !errors.Is(err, quotadb.ErrNotFound) {
			return mapQuotaError(err)
		}
	}
	return nil
}

func (o *operator) lookupCompletedInstanceBackup(ctx context.Context, tenant, instName, backupPath string) (*corev1.Instance, corev1.InstanceBackupRecord, error) {
	inst, err := o.instanceDB.Get(ctx, tenant, instName)
	if err != nil {
		return nil, corev1.InstanceBackupRecord{}, err
	}
	for _, b := range inst.Status.Backups {
		if strings.TrimLeft(strings.TrimSpace(b.Path), "/") == backupPath {
			if b.Phase != "" && b.Phase != corev1.BackupPhaseCompleted {
				return nil, corev1.InstanceBackupRecord{}, fmt.Errorf("%w: instance backup is not completed (phase %s)", models.ErrConflict, b.Phase)
			}
			if b.SizeBytes <= 0 {
				return nil, corev1.InstanceBackupRecord{}, fmt.Errorf("%w: instance backup has invalid size", models.ErrConflict)
			}
			return inst, b, nil
		}
	}
	return nil, corev1.InstanceBackupRecord{}, fmt.Errorf("%w: backup %q not found on instance %s/%s", models.ErrNotFound, backupPath, tenant, instName)
}

func prepareSaveForCreate(tenant string, in *corev1.SaveArchive, now time.Time) corev1.SaveArchive {
	cp := *in
	cp.Metadata.Tenant = tenant
	cp.Metadata.UID = db.NewUID()
	if strings.TrimSpace(cp.Metadata.Name) == "" {
		cp.Metadata.Name = "save-" + cp.Metadata.UID[:12]
	}
	cp.DefaultMeta()
	if cp.FileName == "" {
		cp.FileName = cp.Metadata.Name + ".tar.gz"
	}
	if cp.DisplayName == "" {
		cp.DisplayName = strings.TrimSuffix(strings.TrimSuffix(cp.FileName, ".tar.gz"), ".zip")
	}
	cp.Phase = corev1.SavePhaseUploading
	cp.ObjectKey = fmt.Sprintf("tenants/%s/saves/%s/%s", tenant, cp.Metadata.UID, path.Base(cp.FileName))
	cp.Metadata.CreationTimestamp = now
	cp.UploadURL, cp.DownloadURL, cp.ExpiresAt = "", "", nil
	return cp
}

func preparePromotedSave(tenant string, inst *corev1.Instance, src corev1.InstanceBackupRecord, in *corev1.SaveArchive, now time.Time) corev1.SaveArchive {
	cp := prepareSaveForCreate(tenant, in, now)
	if cp.AppName == "" {
		cp.AppName = strings.TrimSpace(inst.Metadata.Labels[corev1.LabelInstanceApp])
	}
	cp.SourceKind = corev1.SaveSourceCloudInstance
	cp.SourceName = inst.Metadata.Name
	cp.SourceNode = inst.Spec.NodeName
	cp.FileName = path.Base(strings.TrimLeft(strings.TrimSpace(src.Path), "/"))
	if strings.TrimSpace(in.DisplayName) == "" {
		cp.DisplayName = inst.Metadata.Name + " · " + now.Format("01-02 15:04")
	}
	cp.ObjectKey = fmt.Sprintf("tenants/%s/saves/%s/%s", tenant, cp.Metadata.UID, cp.FileName)
	cp.SizeBytes = src.SizeBytes
	cp.SHA256 = src.SHA256
	cp.Phase = corev1.SavePhaseUploading
	return cp
}

func (o *operator) publishTenantReconcile(ctx context.Context, tenant string) {
	if o.mq == nil || tenant == "" {
		return
	}
	ev := mq.NewEvent(mq.EventReconcile, corev1.GroupVersion, "Tenant", "", tenant, 0, "")
	ev.Topic = mq.TopicTenant
	_ = o.mq.Publish(ctx, mq.TopicTenant, ev)
}

func mapQuotaError(err error) error {
	if errors.Is(err, corev1.AdmissionDenied) {
		return fmt.Errorf("%w: workspace backup quota exceeded: %v", models.ErrConflict, err)
	}
	if errors.Is(err, corev1.Closed) || errors.Is(err, corev1.IdentityConflict) || errors.Is(err, corev1.RevisionChanged) {
		return fmt.Errorf("%w: %v", models.ErrConflict, err)
	}
	return err
}

func deleteObjectIgnoringMissing(ctx context.Context, cli s3.Interface, key string) error {
	if err := cli.Delete(ctx, key); err != nil && !errors.Is(err, s3.ErrNotFound) {
		return fmt.Errorf("%w: delete save object: %v", models.ErrBadGateway, err)
	}
	return nil
}

func hasSupportedArchiveExt(name string) bool {
	lower := strings.ToLower(strings.TrimSpace(name))
	return strings.HasSuffix(lower, ".tar.gz") || strings.HasSuffix(lower, ".tgz") || strings.HasSuffix(lower, ".zip")
}

func resolvePresignTTL() time.Duration {
	if cfg := config.Get(); cfg != nil && cfg.S3.PresignTTL >= minUploadTTL {
		return cfg.S3.PresignTTL
	}
	return defaultUploadTTL
}

func resolvePublicHost(cli s3.Interface, clientHost string) string {
	if strings.TrimSpace(cli.Binding().PublicEndpoint) == "" {
		return ""
	}
	return strings.TrimSpace(clientHost)
}
