// Package savearchive persists tenant-scoped cloud save archives in PostgreSQL.
// It operates only on the save_archives table with zero cross-domain repository imports.
package savearchive

import (
	"context"
	"errors"
	"maps"
	"strings"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"
	"gorm.io/gorm"

	corev1 "github.com/smartcat999/game-panel-cloud/pkg/apis/core/v1"
	metav1 "github.com/smartcat999/game-panel-cloud/pkg/apis/meta/v1"
	"github.com/smartcat999/game-panel-cloud/pkg/infra/db"
	"github.com/smartcat999/game-panel-cloud/pkg/repo/pgutil"
)

var errNilDB = errors.New("savearchive db is nil")

// DB manages PostgreSQL persistence for tenant-scoped SaveArchives.
type DB struct{ orm *gorm.DB }

func NewDB(pool *pgxpool.Pool) *DB {
	if pool == nil {
		return nil
	}
	return &DB{orm: db.OpenGORM(pool)}
}

func (s *DB) ready() error {
	if s == nil || s.orm == nil {
		return errNilDB
	}
	return nil
}

func (s *DB) List(ctx context.Context, tenant string, opts db.ListOptions) (*metav1.List[*corev1.SaveArchive], error) {
	if tenant == "" {
		return s.listQuery(ctx, nil, opts)
	}
	return s.listQuery(ctx, []string{tenant}, opts)
}

func (s *DB) ListByTenants(ctx context.Context, tenants []string, opts db.ListOptions) (*metav1.List[*corev1.SaveArchive], error) {
	if len(tenants) == 0 {
		return &metav1.List[*corev1.SaveArchive]{
			TypeMeta: metav1.TypeMeta{APIVersion: corev1.GroupVersion, Kind: corev1.KindSaveArchiveList},
			Items:    []*corev1.SaveArchive{},
		}, nil
	}
	return s.listQuery(ctx, tenants, opts)
}

func (s *DB) listQuery(ctx context.Context, tenants []string, opts db.ListOptions) (*metav1.List[*corev1.SaveArchive], error) {
	if err := s.ready(); err != nil {
		return nil, err
	}
	q := s.orm.WithContext(ctx).Model(&corev1.SaveArchiveRecord{}).Omit("inspection")
	if len(tenants) == 1 {
		q = q.Where("tenant = ?", tenants[0])
	} else if len(tenants) > 1 {
		q = q.Where("tenant IN ?", tenants)
	}
	q = applyFieldFilters(q, opts.FieldSelector)
	recs, total, err := pgutil.Paginate[corev1.SaveArchiveRecord](q, "created_at DESC, name DESC", opts)
	if err != nil {
		return nil, err
	}
	items := make([]*corev1.SaveArchive, 0, len(recs))
	for _, r := range recs {
		items = append(items, fromRecord(r))
	}
	return &metav1.List[*corev1.SaveArchive]{
		TypeMeta: metav1.TypeMeta{APIVersion: corev1.GroupVersion, Kind: corev1.KindSaveArchiveList},
		Metadata: metav1.ListMeta{TotalCount: total, Continue: pgutil.NextContinue(opts.Offset, len(items), total)},
		Items:    items,
	}, nil
}

func applyFieldFilters(q *gorm.DB, selector map[string]string) *gorm.DB {
	for k, v := range selector {
		val := strings.TrimSpace(v)
		if val == "" {
			continue
		}
		switch k {
		case "appName":
			q = q.Where("app_name = ?", val)
		case "phase":
			q = q.Where("phase = ?", val)
		case "sourceKind":
			q = q.Where("source_kind = ?", val)
		}
	}
	return q
}

func (s *DB) Get(ctx context.Context, tenant, name string) (*corev1.SaveArchive, error) {
	if err := s.ready(); err != nil {
		return nil, err
	}
	var rec corev1.SaveArchiveRecord
	if err := s.orm.WithContext(ctx).Where("tenant = ? AND name = ?", tenant, name).First(&rec).Error; err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return nil, db.ErrNotFound
		}
		return nil, err
	}
	return fromRecord(rec), nil
}

func (s *DB) Create(ctx context.Context, in *corev1.SaveArchive) (*corev1.SaveArchive, error) {
	if err := s.ready(); err != nil {
		return nil, err
	}
	cp := *in
	if err := cp.Validate(); err != nil {
		return nil, err
	}
	now := time.Now().UTC()
	if cp.Metadata.UID == "" {
		cp.Metadata.UID = db.NewUID()
	}
	if cp.Metadata.CreationTimestamp.IsZero() {
		cp.Metadata.CreationTimestamp = now
	}
	rec := toRecord(&cp)
	if err := s.orm.WithContext(ctx).Create(&rec).Error; err != nil {
		return nil, pgutil.WriteError(err, cp.Metadata.Name)
	}
	return fromRecord(rec), nil
}

func (s *DB) MarkReady(ctx context.Context, tenant, name string, expectedRV, sizeBytes int64, sha256Sum string, completedAt time.Time) (*corev1.SaveArchive, error) {
	if err := s.ready(); err != nil {
		return nil, err
	}
	ts := completedAt.UTC()
	res := s.orm.WithContext(ctx).Model(&corev1.SaveArchiveRecord{}).
		Where("tenant = ? AND name = ? AND resource_version = ?", tenant, name, expectedRV).
		Updates(map[string]any{
			"phase":            corev1.SavePhaseReady,
			"size_bytes":       sizeBytes,
			"reserved_bytes":   sizeBytes,
			"sha256":           sha256Sum,
			"completed_at":     &ts,
			"resource_version": expectedRV + 1,
		})
	if res.Error != nil {
		return nil, res.Error
	}
	if res.RowsAffected == 0 {
		return nil, db.ErrConflict
	}
	return s.Get(ctx, tenant, name)
}

func (s *DB) UpdateInspection(ctx context.Context, tenant, name string, summary *corev1.SaveArchiveSummary, inspection *corev1.SaveArchiveInspection) (*corev1.SaveArchive, error) {
	if err := s.ready(); err != nil {
		return nil, err
	}
	res := s.orm.WithContext(ctx).Model(&corev1.SaveArchiveRecord{}).
		Where("tenant = ? AND name = ?", tenant, name).
		Updates(map[string]any{
			"summary":    summary,
			"inspection": inspection,
		})
	if res.Error != nil {
		return nil, res.Error
	}
	if res.RowsAffected == 0 {
		return nil, db.ErrNotFound
	}
	return s.Get(ctx, tenant, name)
}

func (s *DB) Delete(ctx context.Context, tenant, name string) error {
	if err := s.ready(); err != nil {
		return err
	}
	res := s.orm.WithContext(ctx).Where("tenant = ? AND name = ?", tenant, name).Delete(&corev1.SaveArchiveRecord{})
	if res.Error != nil {
		return res.Error
	}
	if res.RowsAffected == 0 {
		return db.ErrNotFound
	}
	return nil
}

func toRecord(in *corev1.SaveArchive) corev1.SaveArchiveRecord {
	return corev1.SaveArchiveRecord{
		Tenant:          in.Metadata.Tenant,
		Name:            in.Metadata.Name,
		UID:             in.Metadata.UID,
		DisplayName:     in.DisplayName,
		AppName:         in.AppName,
		AppDisplayName:  in.AppDisplayName,
		SourceKind:      in.SourceKind,
		SourceName:      in.SourceName,
		SourceNode:      in.SourceNode,
		FileName:        in.FileName,
		ObjectKey:       in.ObjectKey,
		SizeBytes:       in.SizeBytes,
		ReservedBytes:   in.ReservedBytes,
		SHA256:          in.SHA256,
		Phase:           in.Phase,
		AllocationID:    in.AllocationID,
		Notes:           in.Notes,
		CompletedAt:     in.CompletedAt,
		Summary:         in.Summary,
		Inspection:      in.Inspection,
		ResourceVersion: 1,
		CreatedAt:       in.Metadata.CreationTimestamp,
		Labels:          pgutil.NonNilMap(in.Metadata.Labels),
		Annotations:     pgutil.NonNilMap(in.Metadata.Annotations),
	}
}

func fromRecord(rec corev1.SaveArchiveRecord) *corev1.SaveArchive {
	return &corev1.SaveArchive{
		TypeMeta: metav1.TypeMeta{APIVersion: corev1.GroupVersion, Kind: corev1.KindSaveArchive},
		Metadata: metav1.ObjectMeta{
			Name:              rec.Name,
			Tenant:            rec.Tenant,
			UID:               rec.UID,
			ResourceVersion:   pgutil.FormatVersion(rec.ResourceVersion),
			CreationTimestamp: rec.CreatedAt,
			Labels:            maps.Clone(rec.Labels),
			Annotations:       maps.Clone(rec.Annotations),
		},
		DisplayName:    rec.DisplayName,
		AppName:        rec.AppName,
		AppDisplayName: rec.AppDisplayName,
		SourceKind:     rec.SourceKind,
		SourceName:     rec.SourceName,
		SourceNode:     rec.SourceNode,
		FileName:       rec.FileName,
		ObjectKey:      rec.ObjectKey,
		SizeBytes:      rec.SizeBytes,
		ReservedBytes:  rec.ReservedBytes,
		SHA256:         rec.SHA256,
		Phase:          rec.Phase,
		AllocationID:   rec.AllocationID,
		Notes:          rec.Notes,
		CompletedAt:    rec.CompletedAt,
		Summary:        rec.Summary,
		Inspection:     rec.Inspection,
	}
}
