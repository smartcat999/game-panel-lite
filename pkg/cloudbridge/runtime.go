package cloudbridge

import "context"

// EdgeRuntime is the minimal 4-method contract implemented by GamePanel Desktop (native multi-instance)
// and GamePanel Lite (Docker instances). Each method maps 1:1 to a Cloud EdgeNode subresource.
type EdgeRuntime interface {
	ListInstances(ctx context.Context) ([]EdgeInstanceStatus, error)
	UpdateInstanceState(ctx context.Context, name string, req InstanceStateRequest) error
	Logs(ctx context.Context, name string, opts LogOptions) (*LogResult, error)
	CreateBackup(ctx context.Context, name string, req BackupRequest) (*BackupResult, error)
}
