package instance

import (
	"context"
	"errors"
	"fmt"
	"strings"

	corev1 "github.com/smartcat999/game-panel-cloud/pkg/apis/core/v1"
	metav1 "github.com/smartcat999/game-panel-cloud/pkg/apis/meta/v1"
	"github.com/smartcat999/game-panel-cloud/pkg/infra/db"
	"github.com/smartcat999/game-panel-cloud/pkg/infra/mq"
	"github.com/smartcat999/game-panel-cloud/pkg/models"
)

func saveVaultPrefix(tenant string) string {
	return "tenants/" + strings.TrimSpace(tenant) + "/saves/"
}

func isSaveVaultObjectKey(tenant, key string) bool {
	trimmed := strings.TrimLeft(strings.TrimSpace(key), "/")
	return trimmed != "" && strings.HasPrefix(trimmed, saveVaultPrefix(tenant))
}

func initSaveTaskID(instanceUID string) string {
	return "init-save-" + strings.TrimSpace(instanceUID)
}

func (o *operator) reconcileInitSaveArchive(ctx context.Context, inst *corev1.Instance) *corev1.Instance {
	if inst == nil || inst.Metadata.UID == "" || o.saveArchiveDB == nil || o.taskDB == nil {
		return inst
	}
	saveName := strings.TrimSpace(inst.Metadata.Annotations[corev1.AnnotationInitSaveArchive])
	if saveName == "" || GetStage(inst) != StageActive {
		return inst
	}
	taskID := initSaveTaskID(inst.Metadata.UID)
	if _, err := o.taskDB.Get(ctx, inst.Metadata.Tenant, taskID); err == nil {
		return inst
	} else if !errors.Is(err, db.ErrNotFound) {
		return inst
	}
	if _, err := o.enqueueRestoreSave(ctx, inst, &corev1.InstanceFiles{
		Action:          corev1.FileActionRestoreSave,
		SaveArchiveName: saveName,
	}, taskID); err != nil {
		o.ensureInstanceTask(ctx, inst, taskID, corev1.TaskTypeBackupRestore, saveName, "初始云存档灌入跳过")
		FinishCoreTask(ctx, o.taskDB, o.mq, inst.Metadata.Tenant, taskID, corev1.TaskPhaseFailed, corev1.BackupStageFailed, corev1.TaskErrorInternal, err.Error(), err.Error())
		return inst
	}
	if latest, err := o.db.Get(ctx, inst.Metadata.Tenant, inst.Metadata.Name); err == nil && latest != nil {
		return latest
	}
	return inst
}

func (o *operator) requestRestoreSaveAction(ctx context.Context, existing *corev1.Instance, input *corev1.InstanceFiles) (*corev1.InstanceFiles, error) {
	return o.enqueueRestoreSave(ctx, existing, input, "")
}

func (o *operator) enqueueRestoreSave(ctx context.Context, existing *corev1.Instance, input *corev1.InstanceFiles, fixedTaskID string) (*corev1.InstanceFiles, error) {
	save, sourceRel, targetRel, replaceTarget, err := o.validateRestoreSaveRequest(ctx, existing, input)
	if err != nil {
		return nil, err
	}
	now := o.now()
	key := strings.TrimLeft(strings.TrimSpace(save.ObjectKey), "/")
	taskID := fixedTaskID
	if taskID == "" {
		taskID = restoreTaskID(key, now)
	}
	rec := corev1.InstanceBackupRecord{
		Path:      key,
		SizeBytes: save.SizeBytes,
		SHA256:    save.SHA256,
		Imported:  true,
	}
	applyRestoreRecordStart(&rec, taskID, sourceRel, targetRel, replaceTarget, now)
	if err := o.mutateBackups(ctx, existing.Metadata.Tenant, existing.Metadata.Name, existing.Metadata.UID, func(items []corev1.InstanceBackupRecord) []corev1.InstanceBackupRecord {
		out := make([]corev1.InstanceBackupRecord, 0, len(items)+1)
		for _, item := range items {
			if item.Path != key {
				out = append(out, item)
			}
		}
		return append(out, rec)
	}); err != nil {
		return nil, err
	}
	o.ensureInstanceTask(ctx, existing, taskID, corev1.TaskTypeBackupRestore, key, "准备从云存档恢复")
	AppendInstanceTaskLog(ctx, o.taskLogs, existing.Metadata.UID, taskID, "已发起云存档恢复任务（"+save.DisplayName+"），准备连接服务器所在节点...")
	o.publishInstanceEvent(ctx, mq.EventReconcile, existing)
	return &corev1.InstanceFiles{
		TypeMeta:        metav1.TypeMeta{APIVersion: corev1.GroupVersion, Kind: "InstanceFiles"},
		Metadata:        existing.Metadata,
		Action:          corev1.FileActionRestoreSave,
		SaveArchiveName: save.Metadata.Name,
		Path:            key,
		SourcePath:      sourceRel,
		TargetPath:      targetRel,
		ReplaceTarget:   &replaceTarget,
		Phase:           corev1.BackupPhaseRestoring,
	}, nil
}

func (o *operator) validateRestoreSaveRequest(ctx context.Context, existing *corev1.Instance, input *corev1.InstanceFiles) (*corev1.SaveArchive, string, string, bool, error) {
	if o.saveArchiveDB == nil {
		return nil, "", "", false, fmt.Errorf("%w: save archive store is not configured", models.ErrBadRequest)
	}
	saveName := strings.TrimSpace(input.SaveArchiveName)
	if saveName == "" {
		return nil, "", "", false, fmt.Errorf("%w: saveArchiveName is required", models.ErrBadRequest)
	}
	save, err := o.saveArchiveDB.Get(ctx, existing.Metadata.Tenant, saveName)
	if err != nil {
		return nil, "", "", false, err
	}
	if save.Phase != corev1.SavePhaseReady || strings.TrimSpace(save.ObjectKey) == "" {
		return nil, "", "", false, fmt.Errorf("%w: save archive %q is not ready", models.ErrConflict, saveName)
	}
	instApp := strings.TrimSpace(existing.Metadata.Labels[corev1.LabelInstanceApp])
	if !compatibleSaveApp(instApp, save.AppName) {
		return nil, "", "", false, fmt.Errorf("%w: save archive game (%s) does not match server game (%s)", models.ErrBadRequest, save.AppName, instApp)
	}
	sourceRel, targetRel, replaceTarget, err := resolveRestoreMapping(existing, input.SourcePath, input.TargetPath, input.ReplaceTarget)
	if err != nil {
		return nil, "", "", false, err
	}
	if !o.s3Client().IsConfigured() {
		return nil, "", "", false, fmt.Errorf("%w: platform object storage (s3) is not configured", models.ErrBadRequest)
	}
	if _, err := o.fileExecutionClaims(ctx, existing); err != nil {
		return nil, "", "", false, err
	}
	if err := o.ensureNoConflictingBackupForRestore(ctx, existing, save.ObjectKey); err != nil {
		return nil, "", "", false, err
	}
	return save, sourceRel, targetRel, replaceTarget, nil
}

func compatibleSaveApp(instanceApp, saveApp string) bool {
	a := normalizeSaveAppFamily(instanceApp)
	b := normalizeSaveAppFamily(saveApp)
	return a == "" || b == "" || a == b
}

func normalizeSaveAppFamily(app string) string {
	s := strings.ToLower(strings.TrimSpace(app))
	switch {
	case s == "dst" || strings.Contains(s, "starve"):
		return "dst"
	case strings.Contains(s, "minecraft") || strings.Contains(s, "paper") || strings.Contains(s, "purpur") || strings.Contains(s, "fabric") || strings.Contains(s, "forge"):
		return "minecraft"
	case strings.Contains(s, "tmod"):
		return "tmodloader"
	case strings.Contains(s, "terraria"):
		return "terraria"
	case strings.Contains(s, "palworld"):
		return "palworld"
	default:
		return s
	}
}
