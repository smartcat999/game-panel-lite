package task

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

func toRecords(in *registryv1.Task, rv, sv int64) (registryv1.TaskRecord, registryv1.TaskStateRecord) {
	phase := in.Status.Phase
	if phase == "" {
		phase = registryv1.TaskPhasePending
	}
	rec := registryv1.TaskRecord{
		Name: in.Metadata.Name, UID: in.Metadata.UID,
		Kind: string(in.Spec.Kind), State: string(in.Spec.State), CancelReason: in.Spec.CancelReason,
		TargetKind: in.Spec.TargetRef.Kind, TargetName: in.Spec.TargetRef.Name,
		TargetRepository: in.Spec.TargetRef.Repository, TargetPackage: in.Spec.TargetRef.Package,
		TargetVersion: in.Spec.TargetRef.Version, RetryOf: in.Spec.RetryOf,
		ResourceVersion: rv, Generation: in.Metadata.Generation,
		CreatedAt: in.Metadata.CreationTimestamp, DeletedAt: in.Metadata.DeletionTimestamp,
		Finalizers: pgutil.NonNilStrings(in.Metadata.Finalizers),
		Labels:     pgutil.NonNilMap(in.Metadata.Labels), Annotations: pgutil.NonNilMap(in.Metadata.Annotations),
	}
	st := registryv1.TaskStateRecord{
		TaskUID: in.Metadata.UID, Version: sv, ObservedGeneration: in.Status.ObservedGeneration,
		Phase: string(phase), Stage: string(in.Status.Stage), Progress: in.Status.Progress,
		ProcessedBytes: in.Status.ProcessedBytes, TotalBytes: in.Status.TotalBytes,
		SpeedBytesPerSec: in.Status.SpeedBytesPerSec, WorkerID: in.Status.WorkerID,
		LeaseUntil: in.Status.LeaseUntil, StartedAt: in.Status.StartedAt,
		CancelRequestedAt: in.Status.CancelRequestedAt, FinishedAt: in.Status.FinishedAt,
		ErrorCode: in.Status.ErrorCode, Message: in.Status.Message, ErrorDetail: in.Status.ErrorDetail,
		Conditions: pgutil.NonNilConditions(in.Status.Conditions), UpdatedAt: time.Now().UTC(),
	}
	return rec, st
}

func fromRecords(rec registryv1.TaskRecord, st registryv1.TaskStateRecord, hasState bool) *registryv1.Task {
	out := &registryv1.Task{
		TypeMeta: metav1.TypeMeta{APIVersion: registryv1.GroupVersion, Kind: registryv1.KindTask},
		Metadata: metav1.ObjectMeta{
			Name: rec.Name, UID: rec.UID, ResourceVersion: pgutil.FormatVersion(rec.ResourceVersion),
			Generation: rec.Generation, CreationTimestamp: rec.CreatedAt, DeletionTimestamp: rec.DeletedAt,
		},
		Spec: registryv1.TaskSpec{
			Kind: registryv1.TaskKind(rec.Kind), State: registryv1.TaskDesiredState(rec.State),
			CancelReason: rec.CancelReason, RetryOf: rec.RetryOf,
			TargetRef: registryv1.TaskTargetRef{
				Kind: rec.TargetKind, Name: rec.TargetName,
				Repository: rec.TargetRepository, Package: rec.TargetPackage, Version: rec.TargetVersion,
			},
		},
		Status: registryv1.TaskStatus{Phase: registryv1.TaskPhasePending},
	}
	hydrateTaskMeta(out, rec, st, hasState)
	return out
}

func hydrateTaskMeta(out *registryv1.Task, rec registryv1.TaskRecord, st registryv1.TaskStateRecord, hasState bool) {
	if hasState {
		out.Metadata.StatusVersion = pgutil.FormatVersion(st.Version)
		out.Status = registryv1.TaskStatus{
			ObservedGeneration: st.ObservedGeneration, Phase: registryv1.TaskPhase(st.Phase),
			Stage: registryv1.ArtifactSyncStage(st.Stage), Progress: st.Progress,
			ProcessedBytes: st.ProcessedBytes, TotalBytes: st.TotalBytes, SpeedBytesPerSec: st.SpeedBytesPerSec,
			WorkerID: st.WorkerID, LeaseUntil: st.LeaseUntil, StartedAt: st.StartedAt,
			CancelRequestedAt: st.CancelRequestedAt, FinishedAt: st.FinishedAt,
			ErrorCode: st.ErrorCode, Message: st.Message, ErrorDetail: st.ErrorDetail,
			Conditions: append([]metav1.Condition(nil), st.Conditions...),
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
}

func (s *DB) Create(ctx context.Context, in *registryv1.Task) (*registryv1.Task, error) {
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

func (s *DB) Get(ctx context.Context, name string) (*registryv1.Task, error) {
	if s == nil || s.orm == nil {
		return nil, errors.New("db is nil")
	}
	var rec registryv1.TaskRecord
	if err := s.orm.WithContext(ctx).Where("name = ?", name).Take(&rec).Error; err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return nil, db.ErrNotFound
		}
		return nil, err
	}
	var st registryv1.TaskStateRecord
	err := s.orm.WithContext(ctx).Where("task_uid = ?", rec.UID).Take(&st).Error
	if err != nil && !errors.Is(err, gorm.ErrRecordNotFound) {
		return nil, err
	}
	return fromRecords(rec, st, err == nil), nil
}

func (s *DB) List(ctx context.Context, opts db.ListOptions) (*metav1.List[*registryv1.Task], error) {
	if s == nil || s.orm == nil {
		return nil, errors.New("db is nil")
	}
	tx, err := applyTaskSelectors(s.orm.WithContext(ctx).Model(&registryv1.TaskRecord{}), opts)
	if err != nil {
		return nil, err
	}
	rows, total, err := pgutil.Paginate[registryv1.TaskRecord](tx, "registry_tasks.created_at DESC, registry_tasks.name DESC", opts)
	if err != nil {
		return nil, err
	}
	return s.hydrateList(ctx, rows, opts.Offset, total)
}

func applyTaskSelectors(tx *gorm.DB, opts db.ListOptions) (*gorm.DB, error) {
	joinedState := false
	joinState := func() {
		if !joinedState {
			tx = tx.Joins("JOIN registry_task_states ON registry_task_states.task_uid = registry_tasks.uid")
			joinedState = true
		}
	}
	for _, field := range pgutil.SortedFieldKeys(opts.FieldSelector) {
		val := opts.FieldSelector[field]
		switch field {
		case "metadata.name":
			tx = tx.Where("registry_tasks.name = ?", val)
		case "metadata.name.in":
			tx = db.ApplyNameInWhere(tx, "registry_tasks.name", val)
		case "spec.kind", "kind":
			tx = tx.Where("registry_tasks.kind = ?", val)
		case "spec.state", "state":
			tx = tx.Where("registry_tasks.state = ?", val)
		case "spec.targetRef.name", "targetName":
			tx = tx.Where("registry_tasks.target_name = ?", val)
		case "spec.targetRef.repository", "repository":
			tx = tx.Where("registry_tasks.target_repository = ?", val)
		case "status.phase", "phase":
			joinState()
			tx = tx.Where("registry_task_states.phase = ?", val)
		case "status.workerID", "workerID":
			joinState()
			tx = tx.Where("registry_task_states.worker_id = ?", val)
		default:
			return nil, fmt.Errorf("unsupported task fieldSelector %q", field)
		}
	}
	return db.ApplyLabelSelectorCol(tx, "registry_tasks.labels", opts.LabelSelector), nil
}

func (s *DB) hydrateList(ctx context.Context, rows []registryv1.TaskRecord, offset, total int) (*metav1.List[*registryv1.Task], error) {
	stateMap := make(map[string]registryv1.TaskStateRecord, len(rows))
	if len(rows) > 0 {
		uids := make([]string, len(rows))
		for i, r := range rows {
			uids[i] = r.UID
		}
		var states []registryv1.TaskStateRecord
		if err := s.orm.WithContext(ctx).Where("task_uid IN ?", uids).Find(&states).Error; err != nil {
			return nil, err
		}
		for _, st := range states {
			stateMap[st.TaskUID] = st
		}
	}
	items := make([]*registryv1.Task, 0, len(rows))
	for _, row := range rows {
		st, ok := stateMap[row.UID]
		items = append(items, fromRecords(row, st, ok))
	}
	return &metav1.List[*registryv1.Task]{
		TypeMeta: metav1.TypeMeta{APIVersion: registryv1.GroupVersion, Kind: "TaskList"},
		Metadata: metav1.ListMeta{Continue: pgutil.NextContinue(offset, len(items), total), TotalCount: total},
		Items:    items,
	}, nil
}

func (s *DB) Delete(ctx context.Context, name string) error {
	return s.DeleteIfUID(ctx, name, "")
}

func (s *DB) DeleteIfUID(ctx context.Context, name, expectedUID string) error {
	if s == nil {
		return errors.New("db is nil")
	}
	return pgutil.DeleteByCondition(ctx, s.orm, "registry_tasks", "name = ?", []any{name}, expectedUID)
}
