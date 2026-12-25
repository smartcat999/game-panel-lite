package token

import (
	"context"
	"errors"
	"fmt"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"

	metav1 "github.com/smartcat999/game-panel-cloud/pkg/apis/meta/v1"
	registryv1 "github.com/smartcat999/game-panel-cloud/pkg/apis/registry/v1"
	"github.com/smartcat999/game-panel-cloud/pkg/infra/db"
	"github.com/smartcat999/game-panel-cloud/pkg/repo/pgutil"
)

type DB struct{ orm *gorm.DB }

func NewDB(pool *pgxpool.Pool) *DB {
	if pool == nil {
		return nil
	}
	return &DB{orm: db.OpenGORM(pool)}
}

func toRecord(in *registryv1.Token, rv int64) registryv1.TokenRecord {
	scopes := make([]string, 0, len(in.Scopes))
	for _, s := range in.Scopes {
		scopes = append(scopes, string(s))
	}
	return registryv1.TokenRecord{
		Name:             in.Metadata.Name,
		UID:              in.Metadata.UID,
		DisplayName:      in.DisplayName,
		TokenPrefix:      in.TokenPrefix,
		TokenHash:        in.TokenHash,
		Scopes:           pgutil.NonNilStrings(scopes),
		Repositories:     pgutil.NonNilStrings(in.Repositories),
		AllowPullThrough: in.AllowPullThrough,
		Disabled:         in.Disabled,
		ExpiresAt:        in.ExpiresAt,
		LastUsedAt:       in.LastUsedAt,
		CreatedBy:        in.CreatedBy,
		ResourceVersion:  rv,
		Generation:       in.Metadata.Generation,
		CreatedAt:        in.Metadata.CreationTimestamp,
		DeletedAt:        in.Metadata.DeletionTimestamp,
		Finalizers:       pgutil.NonNilStrings(in.Metadata.Finalizers),
		Labels:           pgutil.NonNilMap(in.Metadata.Labels),
		Annotations:      pgutil.NonNilMap(in.Metadata.Annotations),
	}
}

func fromRecord(rec registryv1.TokenRecord) *registryv1.Token {
	scopes := make([]registryv1.TokenScope, 0, len(rec.Scopes))
	for _, s := range rec.Scopes {
		scopes = append(scopes, registryv1.TokenScope(s))
	}
	out := &registryv1.Token{
		TypeMeta: metav1.TypeMeta{APIVersion: registryv1.GroupVersion, Kind: registryv1.KindToken},
		Metadata: metav1.ObjectMeta{
			Name:              rec.Name,
			UID:               rec.UID,
			ResourceVersion:   pgutil.FormatVersion(rec.ResourceVersion),
			Generation:        rec.Generation,
			CreationTimestamp: rec.CreatedAt,
			DeletionTimestamp: rec.DeletedAt,
		},
		DisplayName:      rec.DisplayName,
		TokenPrefix:      rec.TokenPrefix,
		TokenHash:        rec.TokenHash,
		Scopes:           scopes,
		AllowPullThrough: rec.AllowPullThrough,
		Disabled:         rec.Disabled,
		ExpiresAt:        rec.ExpiresAt,
		LastUsedAt:       rec.LastUsedAt,
		CreatedBy:        rec.CreatedBy,
	}
	if len(rec.Repositories) > 0 {
		out.Repositories = append([]string(nil), rec.Repositories...)
	}
	if len(rec.Finalizers) > 0 {
		out.Metadata.Finalizers = append([]string(nil), rec.Finalizers...)
	}
	if len(rec.Labels) > 0 {
		out.Metadata.Labels = pgutil.NonNilMap(rec.Labels)
	}
	if len(rec.Annotations) > 0 {
		out.Metadata.Annotations = pgutil.NonNilMap(rec.Annotations)
	}
	return out
}

func (s *DB) Create(ctx context.Context, in *registryv1.Token) (*registryv1.Token, error) {
	if s == nil || s.orm == nil {
		return nil, errors.New("db is nil")
	}
	cp := *in
	cp.DefaultMeta()
	if err := cp.Validate(); err != nil {
		return nil, err
	}
	pgutil.InitCreateMeta(&cp.Metadata)
	rec := toRecord(&cp, 1)
	res := s.orm.WithContext(ctx).Clauses(clause.OnConflict{Columns: []clause.Column{{Name: "name"}}, DoNothing: true}).Create(&rec)
	if res.Error != nil {
		return nil, res.Error
	}
	if res.RowsAffected == 0 {
		return nil, db.ErrAlreadyExists
	}
	return fromRecord(rec), nil
}

func (s *DB) Get(ctx context.Context, name string) (*registryv1.Token, error) {
	if s == nil || s.orm == nil {
		return nil, errors.New("db is nil")
	}
	var rec registryv1.TokenRecord
	if err := s.orm.WithContext(ctx).Where("name = ?", name).Take(&rec).Error; err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return nil, db.ErrNotFound
		}
		return nil, err
	}
	return fromRecord(rec), nil
}

func (s *DB) GetByHash(ctx context.Context, hash string) (*registryv1.Token, error) {
	if s == nil || s.orm == nil {
		return nil, errors.New("db is nil")
	}
	var rec registryv1.TokenRecord
	if err := s.orm.WithContext(ctx).Where("token_hash = ?", hash).Take(&rec).Error; err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return nil, db.ErrNotFound
		}
		return nil, err
	}
	return fromRecord(rec), nil
}

func (s *DB) List(ctx context.Context, opts db.ListOptions) (*metav1.List[*registryv1.Token], error) {
	if s == nil || s.orm == nil {
		return nil, errors.New("db is nil")
	}
	tx := s.orm.WithContext(ctx).Model(&registryv1.TokenRecord{})
	for _, field := range pgutil.SortedFieldKeys(opts.FieldSelector) {
		val := opts.FieldSelector[field]
		switch field {
		case "metadata.name":
			tx = tx.Where("name = ?", val)
		case "disabled":
			tx = tx.Where("disabled = ?", val == "true")
		default:
			return nil, fmt.Errorf("unsupported token fieldSelector %q", field)
		}
	}
	tx = db.ApplyLabelSelector(tx, opts.LabelSelector)
	rows, total, err := pgutil.Paginate[registryv1.TokenRecord](tx, "created_at DESC, name ASC", opts)
	if err != nil {
		return nil, err
	}
	items := make([]*registryv1.Token, 0, len(rows))
	for _, row := range rows {
		items = append(items, fromRecord(row))
	}
	return &metav1.List[*registryv1.Token]{
		TypeMeta: metav1.TypeMeta{APIVersion: registryv1.GroupVersion, Kind: "TokenList"},
		Metadata: metav1.ListMeta{Continue: pgutil.NextContinue(opts.Offset, len(items), total), TotalCount: total},
		Items:    items,
	}, nil
}

func (s *DB) Update(ctx context.Context, in *registryv1.Token) (*registryv1.Token, error) {
	if s == nil || s.orm == nil {
		return nil, errors.New("db is nil")
	}
	existing, err := s.Get(ctx, in.Metadata.Name)
	if err != nil {
		return nil, err
	}
	if (in.Metadata.UID != "" && in.Metadata.UID != existing.Metadata.UID) ||
		(in.Metadata.ResourceVersion != "" && in.Metadata.ResourceVersion != existing.Metadata.ResourceVersion) {
		return nil, db.ErrConflict
	}
	cp := *in
	cp.DefaultMeta()
	if err := cp.Validate(); err != nil {
		return nil, err
	}
	cp.Metadata.UID = existing.Metadata.UID
	cp.Metadata.CreationTimestamp = existing.Metadata.CreationTimestamp
	cp.Metadata.Generation = existing.Metadata.Generation + 1
	cp.TokenPrefix = existing.TokenPrefix
	cp.TokenHash = existing.TokenHash
	cp.CreatedBy = existing.CreatedBy
	cp.LastUsedAt = existing.LastUsedAt
	oldRV, _ := pgutil.ParseVersion(existing.Metadata.ResourceVersion)
	return s.commitUpdate(ctx, &cp, oldRV, oldRV+1)
}

func (s *DB) commitUpdate(ctx context.Context, cp *registryv1.Token, oldRV, newRV int64) (*registryv1.Token, error) {
	rec := toRecord(cp, newRV)
	scopesJSON, err := pgutil.MarshalJSONCol(rec.Scopes)
	if err != nil {
		return nil, fmt.Errorf("marshal token scopes: %w", err)
	}
	reposJSON, err := pgutil.MarshalJSONCol(rec.Repositories)
	if err != nil {
		return nil, fmt.Errorf("marshal token repositories: %w", err)
	}
	lblJSON, err := pgutil.MarshalJSONCol(rec.Labels)
	if err != nil {
		return nil, fmt.Errorf("marshal token labels: %w", err)
	}
	annJSON, err := pgutil.MarshalJSONCol(rec.Annotations)
	if err != nil {
		return nil, fmt.Errorf("marshal token annotations: %w", err)
	}
	tx := s.orm.WithContext(ctx).Model(&registryv1.TokenRecord{}).
		Where("name = ? AND uid = ? AND resource_version = ?", rec.Name, rec.UID, oldRV)
	res := tx.Updates(map[string]any{
		"display_name": rec.DisplayName, "scopes": scopesJSON, "repositories": reposJSON,
		"allow_pull_through": rec.AllowPullThrough, "disabled": rec.Disabled,
		"expires_at": rec.ExpiresAt, "resource_version": newRV, "generation": rec.Generation,
		"labels": lblJSON, "annotations": annJSON,
	})
	if res.Error != nil {
		return nil, res.Error
	}
	if res.RowsAffected == 0 {
		return nil, db.ErrConflict
	}
	return s.Get(ctx, rec.Name)
}

func (s *DB) TouchLastUsed(ctx context.Context, name string, ts time.Time) error {
	if s == nil || s.orm == nil || name == "" {
		return nil
	}
	return s.orm.WithContext(ctx).Model(&registryv1.TokenRecord{}).
		Where("name = ?", name).
		UpdateColumn("last_used_at", ts).Error
}

func (s *DB) Delete(ctx context.Context, name string) error {
	if s == nil || s.orm == nil {
		return errors.New("db is nil")
	}
	return pgutil.DeleteByCondition(ctx, s.orm, "registry_tokens", "name = ?", []any{name}, "")
}
