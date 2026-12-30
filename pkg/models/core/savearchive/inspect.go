package savearchive

import (
	"context"
	"errors"
	"fmt"
	"strings"
	"sync"
	"time"

	corev1 "github.com/smartcat999/game-panel-cloud/pkg/apis/core/v1"
	"github.com/smartcat999/game-panel-cloud/pkg/infra/log"
	"github.com/smartcat999/game-panel-cloud/pkg/infra/s3"
	"github.com/smartcat999/game-panel-cloud/pkg/infra/volume"
	"github.com/smartcat999/game-panel-cloud/pkg/models"
	appmodel "github.com/smartcat999/game-panel-cloud/pkg/models/core/app"
)

const (
	maxConcurrentSaveInspections = 2
	saveInspectTimeout           = 2 * time.Minute
)

var (
	inspectSem      = make(chan struct{}, maxConcurrentSaveInspections)
	inspectInFlight sync.Map
)

// Inspect returns cached archive metadata immediately if available, or schedules a bounded,
// deduplicated background streaming inspection without blocking the HTTP request.
func (o *operator) Inspect(ctx context.Context, tenant, name string) (*corev1.SaveArchive, error) {
	existing, err := o.db.Get(ctx, tenant, name)
	if err != nil {
		return nil, err
	}
	if existing.Phase != corev1.SavePhaseReady || strings.TrimSpace(existing.ObjectKey) == "" {
		return nil, fmt.Errorf("%w: save archive is not ready for inspection", models.ErrConflict)
	}
	if existing.Inspection != nil && (existing.Inspection.Phase == corev1.SaveInspectPhaseCompleted || existing.Inspection.Phase == corev1.SaveInspectPhaseSkipped) {
		return existing, nil
	}
	if existing.SizeBytes > corev1.MaxOnlineSaveInspectBytes {
		return o.markInspectSkipped(ctx, existing)
	}
	return o.enqueueLazyInspection(ctx, existing)
}

func (o *operator) markInspectSkipped(ctx context.Context, existing *corev1.SaveArchive) (*corev1.SaveArchive, error) {
	now := o.now()
	ins := &corev1.SaveArchiveInspection{
		Phase:       corev1.SaveInspectPhaseSkipped,
		Reason:      corev1.SaveInspectReasonTooLarge,
		Message:     "归档体积超过 512 MB，已跳过在线解析以节省带宽，下载或拉取后可在本地查看",
		InspectedAt: &now,
	}
	return o.db.UpdateInspection(ctx, existing.Metadata.Tenant, existing.Metadata.Name, summaryFromInspection(ins), ins)
}

func (o *operator) enqueueLazyInspection(ctx context.Context, existing *corev1.SaveArchive) (*corev1.SaveArchive, error) {
	key := existing.Metadata.Tenant + "/" + existing.Metadata.Name
	if _, loaded := inspectInFlight.LoadOrStore(key, struct{}{}); loaded {
		return existing, nil
	}
	fresh, err := o.db.Get(ctx, existing.Metadata.Tenant, existing.Metadata.Name)
	if err != nil {
		inspectInFlight.Delete(key)
		return nil, err
	}
	if fresh.Inspection != nil && (fresh.Inspection.Phase == corev1.SaveInspectPhaseCompleted || fresh.Inspection.Phase == corev1.SaveInspectPhaseSkipped) {
		inspectInFlight.Delete(key)
		return fresh, nil
	}
	pending := &corev1.SaveArchiveInspection{Phase: corev1.SaveInspectPhasePending}
	updated, err := o.db.UpdateInspection(ctx, fresh.Metadata.Tenant, fresh.Metadata.Name, summaryFromInspection(pending), pending)
	if err != nil {
		inspectInFlight.Delete(key)
		return nil, err
	}
	go o.runBoundedInspection(key, *updated)
	return updated, nil
}

func (o *operator) runBoundedInspection(flightKey string, save corev1.SaveArchive) {
	defer inspectInFlight.Delete(flightKey)
	inspectSem <- struct{}{}
	defer func() { <-inspectSem }()

	ctx, cancel := context.WithTimeout(context.Background(), saveInspectTimeout)
	defer cancel()

	ins := o.streamInspectSave(ctx, &save)
	if _, err := o.db.UpdateInspection(ctx, save.Metadata.Tenant, save.Metadata.Name, summaryFromInspection(ins), ins); err != nil {
		log.Warn("persist save archive inspection failed", "save", flightKey, "error", err)
	}
}

func (o *operator) streamInspectSave(ctx context.Context, save *corev1.SaveArchive) *corev1.SaveArchiveInspection {
	now := o.now()
	cli := o.s3Client()
	if cli == nil || !cli.IsConfigured() {
		return failedInspection(now, corev1.SaveInspectReasonS3Unconfigured, "对象存储未配置，无法在线解析归档")
	}
	body, _, err := cli.Get(ctx, save.ObjectKey)
	if err != nil {
		if errors.Is(err, s3.ErrNotFound) {
			return failedInspection(now, corev1.SaveInspectReasonNotFound, "对象存储中未找到该存档文件")
		}
		return failedInspection(now, corev1.SaveInspectReasonReadFailed, "读取对象存储归档失败，请稍后重试")
	}
	defer func() { _ = body.Close() }()

	appObj := o.lookupApp(ctx, save.AppName)
	defaultTarget, anchors := resolveAppInspectHints(appObj)
	res, err := volume.InspectArchiveStream(ctx, body, corev1.MaxOnlineSaveInspectBytes, volume.ArchiveInspectOptions{
		DefaultTarget: defaultTarget,
		AnchorFiles:   anchors,
	})
	if err != nil {
		reason, msg := formatSaveInspectError(err)
		return failedInspection(now, reason, msg)
	}
	return buildInspectionFromArchive(now, appObj, save.Metadata.UID, res, defaultTarget)
}

func (o *operator) lookupApp(ctx context.Context, appName string) *corev1.App {
	name := strings.TrimSpace(appName)
	if name == "" || o.appDB == nil {
		return nil
	}
	if appObj, err := o.appDB.Get(ctx, name); err == nil {
		return appObj
	}
	return nil
}

func resolveAppInspectHints(appObj *corev1.App) (string, []string) {
	if appObj == nil || appObj.StoragePolicy == nil {
		return ".", nil
	}
	target := strings.TrimSpace(appObj.StoragePolicy.BackupSubtree)
	if target == "" {
		target = "."
	}
	return target, appObj.StoragePolicy.AnchorFiles
}

func buildInspectionFromArchive(now time.Time, appObj *corev1.App, uid string, res *volume.ArchiveInspection, defaultTarget string) *corev1.SaveArchiveInspection {
	extractedFields := appmodel.ExtractArchiveConfigFields(appObj, uid, res.TextFiles, defaultTarget)
	extractedAddons := appmodel.ExtractArchiveAddons(appObj, res.Files, res.TextFiles)
	ins := &corev1.SaveArchiveInspection{
		Phase:              corev1.SaveInspectPhaseCompleted,
		InspectedAt:        &now,
		ArchiveFormat:      res.Format,
		FileCount:          res.FileCount,
		UncompressedBytes:  res.UncompressedBytes,
		ArchiveDirectories: capStrings(res.Directories, corev1.MaxSaveInspectDirectories),
		ConfigItems:        mapExtractedFields(appObj, extractedFields),
		Addons:             mapExtractedAddons(extractedAddons),
	}
	return ins
}

func convertInstanceBackupInspection(appObj *corev1.App, src *corev1.InstanceBackupInspection) *corev1.SaveArchiveInspection {
	if src == nil || src.Phase != corev1.BackupInspectPhaseCompleted {
		return nil
	}
	return &corev1.SaveArchiveInspection{
		Phase:              corev1.SaveInspectPhaseCompleted,
		InspectedAt:        src.InspectedAt,
		ArchiveFormat:      src.ArchiveFormat,
		FileCount:          src.FileCount,
		UncompressedBytes:  src.UncompressedBytes,
		ArchiveDirectories: capStrings(src.ArchiveDirectories, corev1.MaxSaveInspectDirectories),
		ConfigItems:        mapExtractedFields(appObj, src.ExtractedFields),
		Addons:             mapExtractedAddons(src.ExtractedAddons),
	}
}

func sanitizeClientInspection(in *corev1.SaveArchiveInspection, now time.Time) *corev1.SaveArchiveInspection {
	if in == nil {
		return nil
	}
	if len(in.ConfigItems) == 0 && len(in.Addons) == 0 && in.FileCount == 0 && len(in.ArchiveDirectories) == 0 {
		return nil
	}
	out := &corev1.SaveArchiveInspection{
		Phase:              corev1.SaveInspectPhaseCompleted,
		InspectedAt:        &now,
		ArchiveFormat:      strings.TrimSpace(in.ArchiveFormat),
		FileCount:          max(0, in.FileCount),
		UncompressedBytes:  max(int64(0), in.UncompressedBytes),
		ArchiveDirectories: capStrings(in.ArchiveDirectories, corev1.MaxSaveInspectDirectories),
	}
	for _, cfg := range in.ConfigItems {
		if len(out.ConfigItems) >= corev1.MaxSaveInspectConfigItems {
			break
		}
		item := corev1.SaveArchiveConfigItem{
			Key:      strings.TrimSpace(cfg.Key),
			Label:    strings.TrimSpace(cfg.Label),
			Group:    strings.TrimSpace(cfg.Group),
			Secret:   cfg.Secret,
			HasValue: cfg.HasValue || strings.TrimSpace(cfg.Value) != "",
		}
		if !cfg.Secret {
			item.Value = strings.TrimSpace(cfg.Value)
		}
		if item.Key != "" || item.Label != "" {
			out.ConfigItems = append(out.ConfigItems, item)
		}
	}
	for _, mod := range in.Addons {
		if len(out.Addons) >= corev1.MaxSaveInspectAddonItems {
			break
		}
		name := strings.TrimSpace(mod.Name)
		id := strings.TrimSpace(mod.ID)
		if name == "" {
			name = id
		}
		if name != "" {
			out.Addons = append(out.Addons, corev1.SaveArchiveAddonItem{
				ID: id, Name: name, Version: strings.TrimSpace(mod.Version), Scope: strings.TrimSpace(mod.Scope),
			})
		}
	}
	return out
}

func summaryFromInspection(ins *corev1.SaveArchiveInspection) *corev1.SaveArchiveSummary {
	if ins == nil {
		return nil
	}
	return &corev1.SaveArchiveSummary{
		ArchiveFormat:     ins.ArchiveFormat,
		FileCount:         ins.FileCount,
		UncompressedBytes: ins.UncompressedBytes,
		ModCount:          len(ins.Addons),
		ConfigCount:       len(ins.ConfigItems),
		InspectPhase:      ins.Phase,
	}
}

func mapExtractedFields(appObj *corev1.App, fields []corev1.InstanceBackupExtractedField) []corev1.SaveArchiveConfigItem {
	meta := make(map[string]corev1.AppConfigField)
	if appObj != nil {
		for _, f := range appObj.ConfigSchema {
			meta[f.Name] = f
		}
	}
	out := make([]corev1.SaveArchiveConfigItem, 0, min(len(fields), corev1.MaxSaveInspectConfigItems))
	for _, f := range fields {
		if len(out) >= corev1.MaxSaveInspectConfigItems {
			break
		}
		spec := meta[f.Name]
		label := strings.TrimSpace(spec.Label)
		if label == "" {
			label = f.Name
		}
		val := strings.TrimSpace(f.Value)
		if f.Secret {
			val = ""
		}
		out = append(out, corev1.SaveArchiveConfigItem{
			Key: f.Name, Label: label, Group: strings.TrimSpace(spec.Group),
			Value: val, Secret: f.Secret, HasValue: f.HasValue || val != "",
		})
	}
	return out
}

func mapExtractedAddons(addons []corev1.InstanceBackupAddon) []corev1.SaveArchiveAddonItem {
	out := make([]corev1.SaveArchiveAddonItem, 0, min(len(addons), corev1.MaxSaveInspectAddonItems))
	for _, a := range addons {
		if len(out) >= corev1.MaxSaveInspectAddonItems {
			break
		}
		name := strings.TrimSpace(a.Title)
		if name == "" {
			name = strings.TrimSpace(a.Package)
		}
		if name == "" {
			continue
		}
		out = append(out, corev1.SaveArchiveAddonItem{
			ID:      strings.TrimSpace(a.Package),
			Name:    name,
			Version: strings.TrimSpace(a.Version),
			Scope:   strings.Join(a.Scopes, "/"),
		})
	}
	return out
}

func failedInspection(now time.Time, reason, msg string) *corev1.SaveArchiveInspection {
	return &corev1.SaveArchiveInspection{
		Phase:       corev1.SaveInspectPhaseFailed,
		Reason:      strings.TrimSpace(reason),
		Message:     strings.TrimSpace(msg),
		InspectedAt: &now,
	}
}

func formatSaveInspectError(err error) (string, string) {
	if errors.Is(err, volume.ErrFileQuotaExceeded) {
		return corev1.SaveInspectReasonQuotaExceeded, "归档解压体积超出安全上限，已跳过在线解析"
	}
	raw := strings.ToLower(strings.TrimSpace(err.Error()))
	if strings.Contains(raw, "unsupported backup archive format") {
		return corev1.SaveInspectReasonUnsupportedFormat, "不支持的压缩格式（仅支持 .tar.gz / .zip）"
	}
	return corev1.SaveInspectReasonParseFailed, "在线解析存档失败，请下载后本地查看"
}

func capStrings(in []string, limit int) []string {
	if len(in) <= limit {
		return in
	}
	return in[:limit]
}
