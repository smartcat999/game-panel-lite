package setting

import (
	"context"
	"errors"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgxpool"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"

	corev1 "github.com/smartcat999/game-panel-cloud/pkg/apis/core/v1"
	"github.com/smartcat999/game-panel-cloud/pkg/infra/db"
	"github.com/smartcat999/game-panel-cloud/pkg/repo/pgutil"
)

// DB manages persistence for cluster-scoped PlatformSettingRecord rows.
type DB struct{ orm *gorm.DB }

func NewDB(pool *pgxpool.Pool) *DB {
	if pool == nil {
		return nil
	}
	return &DB{orm: db.OpenGORM(pool)}
}

// Get loads a single stored platform setting row by name.
func (s *DB) Get(ctx context.Context, name string) (*corev1.PlatformSettingRecord, error) {
	if s == nil || s.orm == nil {
		return nil, errors.New("db is nil")
	}
	var rec corev1.PlatformSettingRecord
	if err := s.orm.WithContext(ctx).Where("name = ?", name).Take(&rec).Error; err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return nil, db.ErrNotFound
		}
		return nil, err
	}
	return &rec, nil
}

// List returns all persisted platform setting rows ordered by name.
func (s *DB) List(ctx context.Context) ([]corev1.PlatformSettingRecord, error) {
	if s == nil || s.orm == nil {
		return nil, errors.New("db is nil")
	}
	var rows []corev1.PlatformSettingRecord
	if err := s.orm.WithContext(ctx).Order("name ASC").Find(&rows).Error; err != nil {
		return nil, err
	}
	return rows, nil
}

// Upsert creates or replaces a platform setting row atomically without FOR UPDATE locks.
func (s *DB) Upsert(ctx context.Context, name, dataJSON, encryptedSecret, updatedBy string) (*corev1.PlatformSettingRecord, error) {
	if s == nil || s.orm == nil {
		return nil, errors.New("db is nil")
	}
	now := time.Now().UTC()
	rec := corev1.PlatformSettingRecord{
		Name:            name,
		UID:             uuid.NewString(),
		DataJSON:        dataJSON,
		EncryptedSecret: encryptedSecret,
		UpdatedBy:       updatedBy,
		ResourceVersion: 1,
		CreatedAt:       now,
		UpdatedAt:       now,
		Labels:          pgutil.NonNilMap(nil),
		Annotations:     pgutil.NonNilMap(nil),
	}
	err := s.orm.WithContext(ctx).Clauses(clause.OnConflict{
		Columns: []clause.Column{{Name: "name"}},
		DoUpdates: clause.Assignments(map[string]any{
			"data_json":        dataJSON,
			"encrypted_secret": encryptedSecret,
			"updated_by":       updatedBy,
			"resource_version": gorm.Expr("platform_settings.resource_version + 1"),
			"updated_at":       now,
		}),
	}).Create(&rec).Error
	if err != nil {
		return nil, err
	}
	return s.Get(ctx, name)
}

// Delete removes a stored platform setting override so configuration falls back to env/defaults.
func (s *DB) Delete(ctx context.Context, name string) error {
	if s == nil || s.orm == nil {
		return errors.New("db is nil")
	}
	res := s.orm.WithContext(ctx).Where("name = ?", name).Delete(&corev1.PlatformSettingRecord{})
	if res.Error != nil {
		return res.Error
	}
	if res.RowsAffected == 0 {
		return db.ErrNotFound
	}
	return nil
}
