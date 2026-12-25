package cloudbinding

import (
	"context"
	"errors"
	"fmt"
	"reflect"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"

	corev1 "github.com/smartcat999/game-panel-cloud/pkg/apis/core/v1"
	metav1 "github.com/smartcat999/game-panel-cloud/pkg/apis/meta/v1"
	"github.com/smartcat999/game-panel-cloud/pkg/infra/db"
	"github.com/smartcat999/game-panel-cloud/pkg/repo/pgutil"
)

// DB manages persistence for cluster-scoped CloudBinding objects across cloud_bindings and cloud_binding_states.
type DB struct{ orm *gorm.DB }

func NewDB(pool *pgxpool.Pool) *DB {
	if pool == nil {
		return nil
	}
	return &DB{orm: db.OpenGORM(pool)}
}

func toRecords(in *corev1.CloudBinding, rv, sv int64) (corev1.CloudBindingRecord, corev1.CloudBindingStateRecord) {
	phase := in.Status.Phase
	if phase == "" {
		phase = corev1.CloudBindingPhasePending
	}
	rec := corev1.CloudBindingRecord{
		Name:               in.Metadata.Name,
		UID:                in.Metadata.UID,
		CloudURL:           in.Spec.CloudURL,
		DeviceName:         in.Spec.DeviceName,
		AllowRemoteControl: in.Spec.AllowRemoteControl,
		AllowRelay:         in.Spec.AllowRelay,
		AllowLobby:         in.Spec.AllowLobby,
		ResourceVersion:    rv,
		Generation:         in.Metadata.Generation,
		CreatedAt:          in.Metadata.CreationTimestamp,
		DeletedAt:          in.Metadata.DeletionTimestamp,
		Finalizers:         pgutil.NonNilStrings(in.Metadata.Finalizers),
		Labels:             pgutil.NonNilMap(in.Metadata.Labels),
		Annotations:        pgutil.NonNilMap(in.Metadata.Annotations),
	}
	st := corev1.CloudBindingStateRecord{
		BindingUID:              in.Metadata.UID,
		Version:                 sv,
		ObservedGeneration:      in.Status.ObservedGeneration,
		Phase:                   string(phase),
		EdgeNodeUID:             in.Status.EdgeNodeUID,
		EdgeNodeName:            in.Status.EdgeNodeName,
		Tenant:                  in.Status.Tenant,
		Username:                in.Status.Username,
		VerificationURI:         in.Status.VerificationURI,
		VerificationURIComplete: in.Status.VerificationURIComplete,
		UserCode:                in.Status.UserCode,
		ExpiresAt:               in.Status.ExpiresAt,
		LastHeartbeatAt:         in.Status.LastHeartbeatAt,
		Message:                 in.Status.Message,
		Conditions:              pgutil.NonNilConditions(in.Status.Conditions),
		UpdatedAt:               time.Now().UTC(),
	}
	return rec, st
}

func fromRecords(rec corev1.CloudBindingRecord, st corev1.CloudBindingStateRecord, hasState bool) *corev1.CloudBinding {
	out := &corev1.CloudBinding{
		TypeMeta: metav1.TypeMeta{APIVersion: corev1.GroupVersion, Kind: corev1.KindCloudBinding},
		Metadata: metav1.ObjectMeta{
			Name:              rec.Name,
			UID:               rec.UID,
			ResourceVersion:   pgutil.FormatVersion(rec.ResourceVersion),
			Generation:        rec.Generation,
			CreationTimestamp: rec.CreatedAt,
			DeletionTimestamp: rec.DeletedAt,
		},
		Spec: corev1.CloudBindingSpec{
			CloudURL:           rec.CloudURL,
			DeviceName:         rec.DeviceName,
			AllowRemoteControl: rec.AllowRemoteControl,
			AllowRelay:         rec.AllowRelay,
			AllowLobby:         rec.AllowLobby,
		},
		Status: corev1.CloudBindingStatus{Phase: corev1.CloudBindingPhasePending},
	}
	if hasState {
		out.Metadata.StatusVersion = pgutil.FormatVersion(st.Version)
		out.Status = corev1.CloudBindingStatus{
			ObservedGeneration:      st.ObservedGeneration,
			Phase:                   corev1.CloudBindingPhase(st.Phase),
			EdgeNodeUID:             st.EdgeNodeUID,
			EdgeNodeName:            st.EdgeNodeName,
			Tenant:                  st.Tenant,
			Username:                st.Username,
			VerificationURI:         st.VerificationURI,
			VerificationURIComplete: st.VerificationURIComplete,
			UserCode:                st.UserCode,
			ExpiresAt:               st.ExpiresAt,
			LastHeartbeatAt:         st.LastHeartbeatAt,
			Message:                 st.Message,
			Conditions:              append([]metav1.Condition(nil), st.Conditions...),
		}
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

func (s *DB) Create(ctx context.Context, in *corev1.CloudBinding) (*corev1.CloudBinding, error) {
	if s == nil || s.orm == nil {
		return nil, errors.New("db is nil")
	}
	cp := *in
	cp.DefaultMeta()
	if err := cp.Validate(); err != nil {
		return nil, err
	}
	pgutil.InitCreateMeta(&cp.Metadata)
	cp.Metadata.StatusVersion = "1"
	rec, st := toRecords(&cp, 1, 1)
	tx := s.orm.WithContext(ctx).Begin()
	if tx.Error != nil {
		return nil, tx.Error
	}
	defer tx.Rollback()
	res := tx.Clauses(clause.OnConflict{Columns: []clause.Column{{Name: "name"}}, DoNothing: true}).Create(&rec)
	if res.Error != nil {
		return nil, res.Error
	}
	if res.RowsAffected == 0 {
		return nil, db.ErrAlreadyExists
	}
	if err := tx.Create(&st).Error; err != nil {
		return nil, err
	}
	if err := tx.Commit().Error; err != nil {
		return nil, err
	}
	return fromRecords(rec, st, true), nil
}

func (s *DB) Get(ctx context.Context, name string) (*corev1.CloudBinding, error) {
	if s == nil || s.orm == nil {
		return nil, errors.New("db is nil")
	}
	var rec corev1.CloudBindingRecord
	if err := s.orm.WithContext(ctx).Where("name = ?", name).Take(&rec).Error; err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return nil, db.ErrNotFound
		}
		return nil, err
	}
	var st corev1.CloudBindingStateRecord
	err := s.orm.WithContext(ctx).Where("binding_uid = ?", rec.UID).Take(&st).Error
	if err != nil && !errors.Is(err, gorm.ErrRecordNotFound) {
		return nil, err
	}
	return fromRecords(rec, st, err == nil), nil
}

func (s *DB) List(ctx context.Context, opts db.ListOptions) (*metav1.List[*corev1.CloudBinding], error) {
	if s == nil || s.orm == nil {
		return nil, errors.New("db is nil")
	}
	tx := s.orm.WithContext(ctx).Model(&corev1.CloudBindingRecord{})
	for _, field := range pgutil.SortedFieldKeys(opts.FieldSelector) {
		val := opts.FieldSelector[field]
		switch field {
		case "metadata.name":
			tx = tx.Where("cloud_bindings.name = ?", val)
		case "status.phase":
			tx = tx.Joins("JOIN cloud_binding_states ON cloud_binding_states.binding_uid = cloud_bindings.uid").
				Where("cloud_binding_states.phase = ?", val)
		default:
			return nil, fmt.Errorf("unsupported cloudbinding fieldSelector %q", field)
		}
	}
	tx = db.ApplyLabelSelectorCol(tx, "cloud_bindings.labels", opts.LabelSelector)
	rows, total, err := pgutil.Paginate[corev1.CloudBindingRecord](tx, "cloud_bindings.created_at DESC, cloud_bindings.name ASC", opts)
	if err != nil {
		return nil, err
	}
	return s.hydrateList(ctx, rows, opts.Offset, total, opts.LabelSelector)
}

func (s *DB) hydrateList(ctx context.Context, rows []corev1.CloudBindingRecord, offset, total int, sel *metav1.LabelSelector) (*metav1.List[*corev1.CloudBinding], error) {
	stMap := make(map[string]corev1.CloudBindingStateRecord, len(rows))
	if len(rows) > 0 {
		uids := make([]string, len(rows))
		for i, r := range rows {
			uids[i] = r.UID
		}
		var states []corev1.CloudBindingStateRecord
		if err := s.orm.WithContext(ctx).Where("binding_uid IN ?", uids).Find(&states).Error; err != nil {
			return nil, err
		}
		for _, st := range states {
			stMap[st.BindingUID] = st
		}
	}
	items := make([]*corev1.CloudBinding, 0, len(rows))
	for _, row := range rows {
		item := fromRecords(row, stMap[row.UID], stMap[row.UID].BindingUID != "")
		if sel != nil && !sel.Matches(item.Metadata.Labels) {
			continue
		}
		items = append(items, item)
	}
	return &metav1.List[*corev1.CloudBinding]{
		TypeMeta: metav1.TypeMeta{APIVersion: corev1.GroupVersion, Kind: corev1.KindCloudBindingList},
		Metadata: metav1.ListMeta{Continue: pgutil.NextContinue(offset, len(items), total), TotalCount: total},
		Items:    items,
	}, nil
}

func (s *DB) Update(ctx context.Context, in *corev1.CloudBinding) (*corev1.CloudBinding, error) {
	if s == nil || s.orm == nil {
		return nil, errors.New("db is nil")
	}
	cp := *in
	cp.DefaultMeta()
	if err := cp.Validate(); err != nil {
		return nil, err
	}
	existing, err := s.Get(ctx, cp.Metadata.Name)
	if err != nil {
		return nil, err
	}
	if (cp.Metadata.UID != "" && cp.Metadata.UID != existing.Metadata.UID) ||
		(cp.Metadata.ResourceVersion != "" && cp.Metadata.ResourceVersion != existing.Metadata.ResourceVersion) {
		return nil, db.ErrConflict
	}
	oldRV, _ := pgutil.ParseVersion(existing.Metadata.ResourceVersion)
	cp.Metadata.UID = existing.Metadata.UID
	cp.Metadata.CreationTimestamp = existing.Metadata.CreationTimestamp
	cp.Metadata.Generation = existing.Metadata.Generation
	if !reflect.DeepEqual(existing.Spec, cp.Spec) {
		cp.Metadata.Generation++
	}
	return s.commitSpecUpdate(ctx, &cp, oldRV, oldRV+1)
}

func (s *DB) commitSpecUpdate(ctx context.Context, cp *corev1.CloudBinding, oldRV, newRV int64) (*corev1.CloudBinding, error) {
	rec, _ := toRecords(cp, newRV, 1)
	finJSON, _ := pgutil.MarshalJSONCol(rec.Finalizers)
	lblJSON, _ := pgutil.MarshalJSONCol(rec.Labels)
	annJSON, _ := pgutil.MarshalJSONCol(rec.Annotations)
	res := s.orm.WithContext(ctx).Model(&corev1.CloudBindingRecord{}).
		Where("name = ? AND uid = ? AND resource_version = ?", rec.Name, rec.UID, oldRV).
		Updates(map[string]any{
			"cloud_url": rec.CloudURL, "device_name": rec.DeviceName,
			"allow_remote_control": rec.AllowRemoteControl, "allow_relay": rec.AllowRelay,
			"allow_lobby": rec.AllowLobby, "resource_version": newRV,
			"generation": rec.Generation, "deleted_at": rec.DeletedAt,
			"finalizers": finJSON, "labels": lblJSON, "annotations": annJSON,
		})
	if res.Error != nil {
		return nil, res.Error
	}
	if res.RowsAffected == 0 {
		return nil, db.ErrConflict
	}
	return s.Get(ctx, rec.Name)
}

func (s *DB) UpdateStatus(ctx context.Context, in *corev1.CloudBinding) (*corev1.CloudBinding, error) {
	if s == nil || s.orm == nil {
		return nil, errors.New("db is nil")
	}
	existing, err := s.Get(ctx, in.Metadata.Name)
	if err != nil {
		return nil, err
	}
	oldSV, _ := pgutil.ParseVersion(existing.Metadata.StatusVersion)
	if in.Metadata.StatusVersion != "" && in.Metadata.StatusVersion != existing.Metadata.StatusVersion {
		return nil, db.ErrConflict
	}
	_, st := toRecords(in, 1, oldSV+1)
	condJSON, _ := pgutil.MarshalJSONCol(st.Conditions)
	res := s.orm.WithContext(ctx).Model(&corev1.CloudBindingStateRecord{}).
		Where("binding_uid = ? AND version = ?", existing.Metadata.UID, oldSV).
		Updates(map[string]any{
			"version": oldSV + 1, "observed_generation": st.ObservedGeneration,
			"phase": st.Phase, "edge_node_uid": st.EdgeNodeUID,
			"edge_node_name": st.EdgeNodeName, "tenant": st.Tenant,
			"username": st.Username, "verification_uri": st.VerificationURI,
			"verification_uri_complete": st.VerificationURIComplete, "user_code": st.UserCode,
			"expires_at": st.ExpiresAt, "last_heartbeat_at": st.LastHeartbeatAt,
			"message": st.Message, "conditions": condJSON, "updated_at": st.UpdatedAt,
		})
	if res.Error != nil {
		return nil, res.Error
	}
	if res.RowsAffected == 0 {
		return nil, db.ErrConflict
	}
	return s.Get(ctx, existing.Metadata.Name)
}

func (s *DB) Delete(ctx context.Context, name string) error {
	if s == nil || s.orm == nil {
		return errors.New("db is nil")
	}
	existing, err := s.Get(ctx, name)
	if err != nil {
		return err
	}
	tx := s.orm.WithContext(ctx).Begin()
	if tx.Error != nil {
		return tx.Error
	}
	defer tx.Rollback()
	if err := tx.Where("binding_uid = ?", existing.Metadata.UID).Delete(&corev1.CloudBindingStateRecord{}).Error; err != nil {
		return err
	}
	if err := tx.Where("name = ? AND uid = ?", name, existing.Metadata.UID).Delete(&corev1.CloudBindingRecord{}).Error; err != nil {
		return err
	}
	return tx.Commit().Error
}

// Credentials holds sensitive Cloud bridge secrets persisted encrypted in cloud_binding_states
// and intentionally omitted from public CloudBinding API responses.
type Credentials struct {
	EdgeToken  string
	DeviceCode string
}

// SaveCredentials encrypts and stores the edge token and temporary device code for a binding UID.
func (s *DB) SaveCredentials(ctx context.Context, bindingUID, secret string, creds Credentials) error {
	if s == nil || s.orm == nil {
		return errors.New("db is nil")
	}
	tokenEnc, err := SealSecret(secret, creds.EdgeToken)
	if err != nil {
		return err
	}
	codeEnc, err := SealSecret(secret, creds.DeviceCode)
	if err != nil {
		return err
	}
	res := s.orm.WithContext(ctx).Model(&corev1.CloudBindingStateRecord{}).
		Where("binding_uid = ?", bindingUID).
		Updates(map[string]any{
			"edge_token_enc":  tokenEnc,
			"device_code_enc": codeEnc,
			"updated_at":      time.Now().UTC(),
		})
	if res.Error != nil {
		return res.Error
	}
	if res.RowsAffected == 0 {
		return db.ErrNotFound
	}
	return nil
}

// LoadCredentials fetches and decrypts stored credentials for a binding UID.
func (s *DB) LoadCredentials(ctx context.Context, bindingUID, secret string) (Credentials, error) {
	if s == nil || s.orm == nil {
		return Credentials{}, errors.New("db is nil")
	}
	var st corev1.CloudBindingStateRecord
	if err := s.orm.WithContext(ctx).
		Select("edge_token_enc", "device_code_enc").
		Where("binding_uid = ?", bindingUID).
		Take(&st).Error; err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return Credentials{}, db.ErrNotFound
		}
		return Credentials{}, err
	}
	token, err := OpenSecret(secret, st.EdgeTokenEnc)
	if err != nil {
		return Credentials{}, err
	}
	code, err := OpenSecret(secret, st.DeviceCodeEnc)
	if err != nil {
		return Credentials{}, err
	}
	return Credentials{EdgeToken: token, DeviceCode: code}, nil
}
