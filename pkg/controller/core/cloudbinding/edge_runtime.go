package cloudbinding

import (
	"context"
	"errors"
	"fmt"
	"io"
	"strings"
	"time"

	corev1 "github.com/smartcat999/game-panel-cloud/pkg/apis/core/v1"
	"github.com/smartcat999/game-panel-cloud/pkg/cloudbridge"
	"github.com/smartcat999/game-panel-cloud/pkg/infra/db"
	"github.com/smartcat999/game-panel-cloud/pkg/infra/mq"
	drvruntime "github.com/smartcat999/game-panel-cloud/pkg/infra/runtime"
	instancemodel "github.com/smartcat999/game-panel-cloud/pkg/models/core/instance"
	"github.com/smartcat999/game-panel-cloud/pkg/repo"
	instancedb "github.com/smartcat999/game-panel-cloud/pkg/repo/core/instance"
)

const (
	defaultTunnelTailLines = 200
	maxTunnelLogBytes      = 256 << 10
)

// liteEdgeRuntime adapts Lite's declarative Instance operator to cloudbridge.EdgeRuntime
// so GamePanel Cloud can inspect instances and dispatch state/log/backup commands over the reverse tunnel.
type liteEdgeRuntime struct {
	instDB *instancedb.DB
	instOp instancemodel.Operator
}

func newLiteEdgeRuntime(reg *repo.Registry, bus mq.Interface) cloudbridge.EdgeRuntime {
	if reg == nil {
		return &liteEdgeRuntime{}
	}
	return &liteEdgeRuntime{
		instDB: instancedb.NewDB(reg.Pool()),
		instOp: instancemodel.NewOperator(reg, nil, bus),
	}
}

func (r *liteEdgeRuntime) ListInstances(ctx context.Context) ([]cloudbridge.EdgeInstanceStatus, error) {
	if r.instDB == nil {
		return []cloudbridge.EdgeInstanceStatus{}, nil
	}
	list, err := r.instDB.List(ctx, db.ListOptions{SkipTotalCount: true})
	if err != nil {
		return nil, err
	}
	out := make([]cloudbridge.EdgeInstanceStatus, 0, len(list.Items))
	for _, inst := range list.Items {
		if inst == nil || inst.Metadata.DeletionTimestamp != nil {
			continue
		}
		out = append(out, toEdgeInstanceStatus(inst))
	}
	return out, nil
}

func (r *liteEdgeRuntime) UpdateInstanceState(ctx context.Context, name string, req cloudbridge.InstanceStateRequest) error {
	if r.instOp == nil {
		return errors.New("instance operator unavailable")
	}
	tenant, instName, err := r.resolveInstanceRef(ctx, name)
	if err != nil {
		return err
	}
	state, err := mapCloudState(req.State)
	if err != nil {
		return err
	}
	_, err = r.instOp.UpdateState(ctx, tenant, instName, &corev1.InstanceState{State: state})
	return err
}

func (r *liteEdgeRuntime) Logs(ctx context.Context, name string, opts cloudbridge.LogOptions) (*cloudbridge.LogResult, error) {
	if r.instOp == nil {
		return nil, errors.New("instance operator unavailable")
	}
	tenant, instName, err := r.resolveInstanceRef(ctx, name)
	if err != nil {
		return nil, err
	}
	tail := opts.TailLines
	if tail <= 0 {
		tail = defaultTunnelTailLines
	}
	rc, err := r.instOp.StreamLogs(ctx, tenant, instName, drvruntime.LogOptions{TailLines: tail})
	if err != nil {
		return nil, err
	}
	defer rc.Close()
	raw, err := io.ReadAll(io.LimitReader(rc, maxTunnelLogBytes))
	if err != nil {
		return nil, err
	}
	lines := splitLogLines(string(raw))
	return &cloudbridge.LogResult{RunID: 1, NextCursor: len(lines), Lines: lines}, nil
}

func (r *liteEdgeRuntime) CreateBackup(ctx context.Context, name string, req cloudbridge.BackupRequest) (*cloudbridge.BackupResult, error) {
	if r.instOp == nil {
		return nil, errors.New("instance operator unavailable")
	}
	tenant, instName, err := r.resolveInstanceRef(ctx, name)
	if err != nil {
		return nil, err
	}
	ts := time.Now().Format("20060102-150405")
	backupPath := fmt.Sprintf("backups/%s-%s.tar.gz", instName, ts)
	_, err = r.instOp.Files(ctx, tenant, instName, &corev1.InstanceFiles{
		Action:      corev1.FileActionBackup,
		Path:        backupPath,
		OperationID: req.OperationID,
	})
	if err != nil {
		return nil, err
	}
	return &cloudbridge.BackupResult{BackupID: fmt.Sprintf("%s-%s", instName, ts)}, nil
}

func (r *liteEdgeRuntime) resolveInstanceRef(ctx context.Context, ref string) (string, string, error) {
	trimmed := strings.TrimSpace(ref)
	if trimmed == "" {
		return "", "", errors.New("instance name is required")
	}
	if tenant, name, ok := strings.Cut(trimmed, "/"); ok && tenant != "" && name != "" {
		return tenant, name, nil
	}
	if r.instDB != nil {
		if list, err := r.instDB.List(ctx, db.ListOptions{SkipTotalCount: true}); err == nil && list != nil {
			for _, inst := range list.Items {
				if inst != nil && inst.Metadata.Name == trimmed {
					return inst.Metadata.Tenant, inst.Metadata.Name, nil
				}
			}
		}
	}
	return "default", trimmed, nil
}

func toEdgeInstanceStatus(inst *corev1.Instance) cloudbridge.EdgeInstanceStatus {
	edgeName := inst.Metadata.Name
	if inst.Metadata.Tenant != "" && inst.Metadata.Tenant != "default" {
		edgeName = inst.Metadata.Tenant + "/" + inst.Metadata.Name
	}
	ports := make([]cloudbridge.InstancePort, 0, len(inst.Spec.Ports))
	for _, p := range inst.Spec.Ports {
		portNum := p.PublishedPort
		if portNum <= 0 {
			portNum = p.TargetPort
		}
		if portNum <= 0 {
			continue
		}
		ports = append(ports, cloudbridge.InstancePort{
			Name:     p.Name,
			Port:     portNum,
			Protocol: normalizePortProtocol(p.Protocol),
		})
	}
	return cloudbridge.EdgeInstanceStatus{
		Name:        edgeName,
		DisplayName: inst.Metadata.Name,
		AppName:     strings.TrimSpace(inst.Metadata.Labels[corev1.LabelInstanceApp]),
		Phase:       mapCorePhase(inst.Status.Phase),
		Ports:       ports,
	}
}

func mapCorePhase(phase corev1.InstancePhase) cloudbridge.InstancePhase {
	switch phase {
	case corev1.InstancePhaseRunning:
		return cloudbridge.InstancePhaseRunning
	case corev1.InstancePhaseStarting, corev1.InstancePhasePending, corev1.InstancePhaseScheduled:
		return cloudbridge.InstancePhaseStarting
	case corev1.InstancePhaseStopping, corev1.InstancePhaseTerminating:
		return cloudbridge.InstancePhaseStopping
	case corev1.InstancePhaseFailed:
		return cloudbridge.InstancePhaseFailed
	default:
		return cloudbridge.InstancePhaseStopped
	}
}

func mapCloudState(state cloudbridge.InstanceStateValue) (corev1.InstanceStateValue, error) {
	switch state {
	case cloudbridge.InstanceStateRunning:
		return corev1.InstanceStateRunning, nil
	case cloudbridge.InstanceStateStopped:
		return corev1.InstanceStateStopped, nil
	case cloudbridge.InstanceStateRestart:
		return corev1.InstanceStateRestart, nil
	default:
		return "", fmt.Errorf("unsupported instance state %q", state)
	}
}

func normalizePortProtocol(proto string) string {
	if strings.EqualFold(strings.TrimSpace(proto), cloudbridge.ProtocolUDP) {
		return cloudbridge.ProtocolUDP
	}
	return cloudbridge.ProtocolTCP
}

func splitLogLines(raw string) []string {
	if raw == "" {
		return []string{}
	}
	parts := strings.Split(strings.TrimRight(raw, "\n"), "\n")
	lines := make([]string, 0, len(parts))
	for _, p := range parts {
		lines = append(lines, p+"\n")
	}
	return lines
}
