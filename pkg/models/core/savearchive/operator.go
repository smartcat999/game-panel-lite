package savearchive

import (
	"context"
	"errors"
	"fmt"
	"net/http"
	"path"
	"strconv"
	"strings"
	"time"

	corev1 "github.com/smartcat999/game-panel-cloud/pkg/apis/core/v1"
	iamv1 "github.com/smartcat999/game-panel-cloud/pkg/apis/iam/v1"
	metav1 "github.com/smartcat999/game-panel-cloud/pkg/apis/meta/v1"
	"github.com/smartcat999/game-panel-cloud/pkg/config"
	"github.com/smartcat999/game-panel-cloud/pkg/infra/db"
	"github.com/smartcat999/game-panel-cloud/pkg/infra/mq"
	"github.com/smartcat999/game-panel-cloud/pkg/infra/s3"
	"github.com/smartcat999/game-panel-cloud/pkg/models"
	"github.com/smartcat999/game-panel-cloud/pkg/repo"
	appdb "github.com/smartcat999/game-panel-cloud/pkg/repo/core/app"
	instancedb "github.com/smartcat999/game-panel-cloud/pkg/repo/core/instance"
	quotadb "github.com/smartcat999/game-panel-cloud/pkg/repo/core/quota"
	savearchivedb "github.com/smartcat999/game-panel-cloud/pkg/repo/core/savearchive"
	tenantdb "github.com/smartcat999/game-panel-cloud/pkg/repo/core/tenant"
	tenantrolebindingdb "github.com/smartcat999/game-panel-cloud/pkg/repo/iam/tenantrolebinding"
)

const (
	defaultUploadTTL = 15 * time.Minute
	minUploadTTL     = 2 * time.Minute
)

// Operator manages tenant-scoped Cloud Save Vault archives backed by S3 and tenant backup quotas.
type Operator interface {
	List(ctx context.Context, tenant string, opts db.ListOptions) (*metav1.List[*corev1.SaveArchive], error)
	ListAccessible(ctx context.Context, caller iamv1.UserInfo, opts db.ListOptions) (*metav1.List[*corev1.SaveArchive], error)
	ListWritableWorkspaces(ctx context.Context, caller iamv1.UserInfo) (*corev1.SaveWorkspaceList, error)
	CanAccessTenant(ctx context.Context, caller iamv1.UserInfo, tenant string) bool
	CanWriteTenant(ctx context.Context, caller iamv1.UserInfo, tenant string) bool
	Get(ctx context.Context, tenant, name string) (*corev1.SaveArchive, error)
	Create(ctx context.Context, tenant string, in *corev1.SaveArchive, clientHost string) (*corev1.SaveArchive, error)
	Complete(ctx context.Context, tenant, name string) (*corev1.SaveArchive, error)
	Inspect(ctx context.Context, tenant, name string) (*corev1.SaveArchive, error)
	Download(ctx context.Context, tenant, name, clientHost string) (*corev1.SaveArchive, error)
	Delete(ctx context.Context, tenant, name string) error
}

type operator struct {
	reg        *repo.Registry
	db         *savearchivedb.DB
	tenantDB   *tenantdb.DB
	trbDB      *tenantrolebindingdb.DB
	quotaDB    *quotadb.DB
	instanceDB *instancedb.DB
	appDB      *appdb.DB
	mq         mq.Interface
	s3         s3.Interface
	httpClient *http.Client
	now        func() time.Time
}

func NewOperator(reg *repo.Registry, bus mq.Interface) Operator {
	return newOperator(reg, bus, nil)
}

func newOperator(reg *repo.Registry, bus mq.Interface, s3Cli s3.Interface) *operator {
	op := &operator{reg: reg, mq: bus, s3: s3Cli, httpClient: &http.Client{Timeout: 30 * time.Second}, now: func() time.Time { return time.Now().UTC() }}
	if reg != nil {
		op.db = savearchivedb.NewDB(reg.Pool())
		op.tenantDB = tenantdb.NewDB(reg.Pool())
		op.trbDB = tenantrolebindingdb.NewDB(reg.Pool())
		op.quotaDB = quotadb.NewDB(reg.Pool())
		op.instanceDB = instancedb.NewDB(reg.Pool())
		op.appDB = appdb.NewDB(reg.Pool())
	}
	return op
}

func (o *operator) s3Client() s3.Interface {
	if o.s3 != nil {
		return o.s3
	}
	if cfg := config.Get(); cfg != nil && cfg.S3.IsConfigured() {
		return s3.NewClient(&cfg.S3, o.httpClient)
	}
	return s3.Default()
}

func (o *operator) List(ctx context.Context, tenant string, opts db.ListOptions) (*metav1.List[*corev1.SaveArchive], error) {
	return o.db.List(ctx, tenant, opts)
}

func (o *operator) Get(ctx context.Context, tenant, name string) (*corev1.SaveArchive, error) {
	return o.db.Get(ctx, tenant, name)
}

func (o *operator) Create(ctx context.Context, tenant string, in *corev1.SaveArchive, clientHost string) (*corev1.SaveArchive, error) {
	if in == nil {
		return nil, fmt.Errorf("%w: save archive payload is required", models.ErrBadRequest)
	}
	cli := o.s3Client()
	if cli == nil || !cli.IsConfigured() {
		return nil, fmt.Errorf("%w: platform object storage (s3) is not configured", models.ErrBadRequest)
	}
	t, err := o.validateActiveTenant(ctx, tenant)
	if err != nil {
		return nil, err
	}
	if strings.TrimSpace(in.SourceInstanceName) != "" || strings.TrimSpace(in.SourceBackupPath) != "" {
		return o.promoteInstanceBackup(ctx, t, cli, in)
	}
	return o.initDirectUpload(ctx, t, cli, in, clientHost)
}

func (o *operator) initDirectUpload(ctx context.Context, t *corev1.Tenant, cli s3.Interface, in *corev1.SaveArchive, clientHost string) (*corev1.SaveArchive, error) {
	cp := prepareSaveForCreate(t.Metadata.Name, in, o.now())
	if cp.SizeBytes <= 0 {
		return nil, fmt.Errorf("%w: savearchive.sizeBytes must be greater than 0", models.ErrBadRequest)
	}
	if !hasSupportedArchiveExt(cp.FileName) {
		return nil, fmt.Errorf("%w: only .tar.gz, .tgz, and .zip archives are supported", models.ErrBadRequest)
	}
	if err := cp.Validate(); err != nil {
		return nil, fmt.Errorf("%w: %v", models.ErrBadRequest, err)
	}
	cp.AllocationID = saveAllocationID(cp.Metadata.UID)
	cp.ReservedBytes = cp.SizeBytes
	if ins := sanitizeClientInspection(in.Inspection, o.now()); ins != nil {
		cp.Inspection = ins
		cp.Summary = summaryFromInspection(ins)
	}
	created, err := o.db.Create(ctx, &cp)
	if err != nil {
		return nil, err
	}
	if err := o.reserveQuota(ctx, t, created.Metadata.UID, created.Metadata.Name, created.SizeBytes); err != nil {
		_ = o.db.Delete(ctx, created.Metadata.Tenant, created.Metadata.Name)
		return nil, err
	}
	return o.attachPresignedUpload(ctx, t.Metadata.UID, cli, created, clientHost)
}

func (o *operator) attachPresignedUpload(ctx context.Context, tenantUID string, cli s3.Interface, created *corev1.SaveArchive, clientHost string) (*corev1.SaveArchive, error) {
	ttl := resolvePresignTTL()
	uploadURL, exp, err := cli.PresignPut(ctx, created.ObjectKey, s3.PresignOptions{
		PublicHostOverride: resolvePublicHost(cli, clientHost),
		Expires:            ttl,
	})
	if err != nil {
		_ = o.releaseQuota(ctx, tenantUID, created, nil)
		_ = o.db.Delete(ctx, created.Metadata.Tenant, created.Metadata.Name)
		return nil, fmt.Errorf("%w: presign s3 upload url: %v", models.ErrBadGateway, err)
	}
	o.publishTenantReconcile(ctx, created.Metadata.Tenant)
	created.UploadURL = uploadURL
	created.ExpiresAt = &exp
	return created, nil
}

func (o *operator) promoteInstanceBackup(ctx context.Context, t *corev1.Tenant, cli s3.Interface, in *corev1.SaveArchive) (*corev1.SaveArchive, error) {
	instName := strings.TrimSpace(in.SourceInstanceName)
	backupPath := strings.TrimLeft(strings.TrimSpace(in.SourceBackupPath), "/")
	if instName == "" || backupPath == "" {
		return nil, fmt.Errorf("%w: sourceInstanceName and sourceBackupPath are both required", models.ErrBadRequest)
	}
	inst, src, err := o.lookupCompletedInstanceBackup(ctx, t.Metadata.Name, instName, backupPath)
	if err != nil {
		return nil, err
	}
	cp := preparePromotedSave(t.Metadata.Name, inst, src, in, o.now())
	if ins := convertInstanceBackupInspection(o.lookupApp(ctx, cp.AppName), src.Inspection); ins != nil {
		cp.Inspection = ins
		cp.Summary = summaryFromInspection(ins)
	}
	if err := cp.Validate(); err != nil {
		return nil, fmt.Errorf("%w: %v", models.ErrBadRequest, err)
	}
	cp.AllocationID = saveAllocationID(cp.Metadata.UID)
	cp.ReservedBytes = cp.SizeBytes
	created, err := o.db.Create(ctx, &cp)
	if err != nil {
		return nil, err
	}
	if err := o.reserveQuota(ctx, t, created.Metadata.UID, created.Metadata.Name, created.SizeBytes); err != nil {
		_ = o.db.Delete(ctx, created.Metadata.Tenant, created.Metadata.Name)
		return nil, err
	}
	if err := cli.Copy(ctx, backupPath, created.ObjectKey); err != nil {
		_ = o.releaseQuota(ctx, t.Metadata.UID, created, nil)
		_ = o.db.Delete(ctx, created.Metadata.Tenant, created.Metadata.Name)
		return nil, fmt.Errorf("%w: copy backup to save vault: %v", models.ErrBadGateway, err)
	}
	ready, err := o.db.MarkReady(ctx, created.Metadata.Tenant, created.Metadata.Name, 1, created.SizeBytes, created.SHA256, o.now())
	if err != nil {
		_ = o.releaseQuota(ctx, t.Metadata.UID, created, func() error { return deleteObjectIgnoringMissing(ctx, cli, created.ObjectKey) })
		_ = o.db.Delete(ctx, created.Metadata.Tenant, created.Metadata.Name)
		return nil, err
	}
	o.publishTenantReconcile(ctx, t.Metadata.Name)
	return ready, nil
}

func (o *operator) Complete(ctx context.Context, tenant, name string) (*corev1.SaveArchive, error) {
	cli := o.s3Client()
	if cli == nil || !cli.IsConfigured() {
		return nil, fmt.Errorf("%w: platform object storage (s3) is not configured", models.ErrBadRequest)
	}
	existing, err := o.db.Get(ctx, tenant, name)
	if err != nil {
		return nil, err
	}
	if existing.Phase == corev1.SavePhaseReady {
		return existing, nil
	}
	if existing.Phase != corev1.SavePhaseUploading {
		return nil, fmt.Errorf("%w: save archive cannot be completed from phase %s", models.ErrConflict, existing.Phase)
	}
	stat, err := cli.Stat(ctx, existing.ObjectKey)
	if err != nil {
		if errors.Is(err, s3.ErrNotFound) {
			return nil, fmt.Errorf("%w: uploaded save file not found in object storage", models.ErrBadRequest)
		}
		return nil, fmt.Errorf("%w: stat save archive: %v", models.ErrBadGateway, err)
	}
	return o.finalizeCompletedSave(ctx, cli, existing, stat)
}

func (o *operator) finalizeCompletedSave(ctx context.Context, cli s3.Interface, existing *corev1.SaveArchive, stat *s3.ObjectStat) (*corev1.SaveArchive, error) {
	t, err := o.tenantDB.Get(ctx, existing.Metadata.Tenant)
	if err != nil {
		return nil, err
	}
	if stat.SizeBytes <= 0 || stat.SizeBytes > existing.ReservedBytes {
		_ = o.releaseQuota(ctx, t.Metadata.UID, existing, func() error { return deleteObjectIgnoringMissing(ctx, cli, existing.ObjectKey) })
		_ = o.db.Delete(ctx, existing.Metadata.Tenant, existing.Metadata.Name)
		return nil, fmt.Errorf("%w: uploaded size (%d bytes) exceeds reserved limit (%d bytes)", models.ErrBadRequest, stat.SizeBytes, existing.ReservedBytes)
	}
	if err := o.settleQuotaDecrease(ctx, t.Metadata.UID, existing, stat.SizeBytes); err != nil {
		return nil, err
	}
	rv, err := strconv.ParseInt(existing.Metadata.ResourceVersion, 10, 64)
	if err != nil {
		return nil, fmt.Errorf("%w: invalid resource version", models.ErrConflict)
	}
	updated, err := o.db.MarkReady(ctx, existing.Metadata.Tenant, existing.Metadata.Name, rv, stat.SizeBytes, stat.SHA256, o.now())
	if err != nil {
		return nil, err
	}
	o.publishTenantReconcile(ctx, existing.Metadata.Tenant)
	return updated, nil
}

func (o *operator) Download(ctx context.Context, tenant, name, clientHost string) (*corev1.SaveArchive, error) {
	cli := o.s3Client()
	if cli == nil || !cli.IsConfigured() {
		return nil, fmt.Errorf("%w: platform object storage (s3) is not configured", models.ErrBadRequest)
	}
	existing, err := o.db.Get(ctx, tenant, name)
	if err != nil {
		return nil, err
	}
	if existing.Phase != corev1.SavePhaseReady || strings.TrimSpace(existing.ObjectKey) == "" {
		return nil, fmt.Errorf("%w: save archive is not ready for download (phase %s)", models.ErrConflict, existing.Phase)
	}
	attachName := existing.FileName
	if attachName == "" {
		attachName = path.Base(existing.ObjectKey)
	}
	downloadURL, exp, err := cli.PresignGet(ctx, existing.ObjectKey, s3.PresignOptions{
		PublicHostOverride:         resolvePublicHost(cli, clientHost),
		ResponseContentDisposition: "attachment; filename=" + strconv.Quote(attachName),
	})
	if err != nil {
		return nil, fmt.Errorf("%w: presign s3 download url: %v", models.ErrBadGateway, err)
	}
	existing.DownloadURL = downloadURL
	existing.ExpiresAt = &exp
	return existing, nil
}

func (o *operator) Delete(ctx context.Context, tenant, name string) error {
	existing, err := o.db.Get(ctx, tenant, name)
	if err != nil {
		return err
	}
	t, err := o.tenantDB.Get(ctx, tenant)
	if err != nil {
		return err
	}
	cli := o.s3Client()
	cleanupObj := func() error {
		if cli == nil || !cli.IsConfigured() || strings.TrimSpace(existing.ObjectKey) == "" {
			return nil
		}
		return deleteObjectIgnoringMissing(ctx, cli, existing.ObjectKey)
	}
	if err := o.releaseQuota(ctx, t.Metadata.UID, existing, cleanupObj); err != nil {
		return err
	}
	if err := o.db.Delete(ctx, tenant, name); err != nil && !errors.Is(err, db.ErrNotFound) {
		return err
	}
	o.publishTenantReconcile(ctx, tenant)
	return nil
}
