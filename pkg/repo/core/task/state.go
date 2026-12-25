package task

import (
	"context"
	"errors"
	"reflect"
	"time"

	corev1 "github.com/smartcat999/game-panel-cloud/pkg/apis/core/v1"
	"github.com/smartcat999/game-panel-cloud/pkg/infra/db"
	"github.com/smartcat999/game-panel-cloud/pkg/repo/pgutil"
)

func (s *DB) Update(ctx context.Context, in *corev1.Task) (*corev1.Task, error) {
	return s.updateSpec(ctx, in, false)
}

func (s *DB) UpdateObject(ctx context.Context, in *corev1.Task) (*corev1.Task, error) {
	return s.updateSpec(ctx, in, true)
}

func (s *DB) updateSpec(ctx context.Context, in *corev1.Task, requireCAS bool) (*corev1.Task, error) {
	if s == nil || s.orm == nil {
		return nil, errors.New("db is nil")
	}
	if requireCAS && (in.Metadata.UID == "" || in.Metadata.ResourceVersion == "") {
		return nil, db.ErrConflict
	}
	cp := *in
	cp.DefaultMeta()
	if err := cp.Validate(); err != nil {
		return nil, err
	}
	existing, err := s.Get(ctx, cp.Metadata.Tenant, cp.Metadata.Name)
	if err != nil {
		return nil, err
	}
	if (cp.Metadata.UID != "" && cp.Metadata.UID != existing.Metadata.UID) ||
		(cp.Metadata.ResourceVersion != "" && cp.Metadata.ResourceVersion != existing.Metadata.ResourceVersion) {
		return nil, db.ErrConflict
	}
	oldRV, _ := pgutil.ParseVersion(existing.Metadata.ResourceVersion)
	newRV := oldRV + 1
	cp.Metadata.UID = existing.Metadata.UID
	cp.Metadata.CreationTimestamp = existing.Metadata.CreationTimestamp
	cp.Metadata.Generation = existing.Metadata.Generation
	if !reflect.DeepEqual(existing.Spec, cp.Spec) {
		cp.Metadata.Generation++
	}
	return s.commitSpecUpdate(ctx, &cp, oldRV, newRV)
}

func (s *DB) commitSpecUpdate(ctx context.Context, cp *corev1.Task, oldRV, newRV int64) (*corev1.Task, error) {
	rec, _ := toRecords(cp, newRV, 1)
	finJSON, _ := pgutil.MarshalJSONCol(rec.Finalizers)
	lblJSON, _ := pgutil.MarshalJSONCol(rec.Labels)
	annJSON, _ := pgutil.MarshalJSONCol(rec.Annotations)
	tx := s.orm.WithContext(ctx).Model(&corev1.TaskRecord{}).
		Where("tenant = ? AND name = ? AND uid = ? AND resource_version = ?", rec.Tenant, rec.Name, rec.UID, oldRV)
	res := tx.Updates(map[string]any{
		"state": rec.State, "cancel_reason": rec.CancelReason,
		"resource_version": newRV, "generation": rec.Generation, "deleted_at": rec.DeletedAt,
		"finalizers": finJSON, "labels": lblJSON, "annotations": annJSON,
	})
	if res.Error != nil {
		return nil, res.Error
	}
	if res.RowsAffected == 0 {
		return nil, db.ErrConflict
	}
	return s.Get(ctx, rec.Tenant, rec.Name)
}

// UpdateStatus updates only core_task_states without touching resource_version.
func (s *DB) UpdateStatus(ctx context.Context, in *corev1.Task) (*corev1.Task, error) {
	if s == nil || s.orm == nil {
		return nil, errors.New("db is nil")
	}
	existing, err := s.Get(ctx, in.Metadata.Tenant, in.Metadata.Name)
	if err != nil {
		return nil, err
	}
	if (in.Metadata.UID != "" && in.Metadata.UID != existing.Metadata.UID) ||
		(in.Metadata.StatusVersion != "" && in.Metadata.StatusVersion != existing.Metadata.StatusVersion) {
		return nil, db.ErrConflict
	}
	oldSV, _ := pgutil.ParseVersion(existing.Metadata.StatusVersion)
	return s.commitStatusUpdate(ctx, existing.Metadata.Tenant, existing.Metadata.Name, existing.Metadata.UID, in, oldSV, oldSV+1)
}

func (s *DB) commitStatusUpdate(ctx context.Context, tenant, name, uid string, in *corev1.Task, oldSV, newSV int64) (*corev1.Task, error) {
	phase := in.Status.Phase
	if phase == "" {
		phase = corev1.TaskPhasePending
	}
	condsJSON, _ := pgutil.MarshalJSONCol(pgutil.NonNilConditions(in.Status.Conditions))
	tx := s.orm.WithContext(ctx).Model(&corev1.TaskStateRecord{}).
		Where("task_uid = ? AND version = ?", uid, oldSV)
	res := tx.Updates(map[string]any{
		"version": newSV, "observed_generation": in.Status.ObservedGeneration,
		"phase": string(phase), "stage": in.Status.Stage, "progress": in.Status.Progress,
		"processed_bytes": in.Status.ProcessedBytes, "total_bytes": in.Status.TotalBytes,
		"speed_bytes_per_sec": in.Status.SpeedBytesPerSec, "worker_id": in.Status.WorkerID,
		"lease_until": in.Status.LeaseUntil, "started_at": in.Status.StartedAt,
		"cancel_requested_at": in.Status.CancelRequestedAt, "finished_at": in.Status.FinishedAt,
		"error_code": in.Status.ErrorCode, "message": in.Status.Message, "error_detail": in.Status.ErrorDetail,
		"conditions": condsJSON, "updated_at": time.Now().UTC(),
	})
	if res.Error != nil {
		return nil, res.Error
	}
	if res.RowsAffected == 0 {
		return nil, db.ErrConflict
	}
	return s.Get(ctx, tenant, name)
}
