package v1

import (
	"fmt"
	"strings"
	"time"

	metav1 "github.com/smartcat999/game-panel-cloud/pkg/apis/meta/v1"
)

const (
	KindEdgeNode       = "EdgeNode"
	KindEdgeNodeList   = "EdgeNodeList"
	ResourceEdgeNodes  = "edgenodes"
	SubresourceTunnel  = "tunnel"
	SubresourceLog     = "log"
	SubresourceBackups = "backups"

	EdgeNodePhaseOnline  = "Online"
	EdgeNodePhaseOffline = "Offline"

	EdgePlatformDesktop = "desktop"
	EdgePlatformLite    = "lite"

	EdgeStateRunning = "Running"
	EdgeStateStopped = "Stopped"
	EdgeStateRestart = "Restart"
)

// EdgeCapabilities reflects the user's three independent local opt-in switches.
type EdgeCapabilities struct {
	AllowLobby         bool `json:"allowLobby"`
	AllowRelay         bool `json:"allowRelay"`
	AllowRemoteControl bool `json:"allowRemoteControl"`
}

// EdgeInstancePort describes a single listening port reported by an EdgeNode instance.
type EdgeInstancePort struct {
	Name     string `json:"name"`
	Port     int    `json:"port"`
	Protocol string `json:"protocol"`
}

// EdgeInstanceStatus is the observed summary of one local instance reported by an EdgeNode.
type EdgeInstanceStatus struct {
	Name           string             `json:"name"`
	DisplayName    string             `json:"displayName"`
	AppName        string             `json:"appName"`
	AppDisplayName string             `json:"appDisplayName"`
	Phase          InstancePhase      `json:"phase"`
	PlayersOnline  int                `json:"playersOnline"`
	MaxPlayers     int                `json:"maxPlayers"`
	Ports          []EdgeInstancePort `json:"ports,omitempty"`
	RelayEnabled   bool               `json:"relayEnabled"`
	LobbyPublished bool               `json:"lobbyPublished"`
	LobbyTitle     string             `json:"lobbyTitle,omitempty"`
}

// EdgeNode is a tenant-scoped autonomous device (GamePanel Desktop or Lite), strictly isolated
// from Cloud managed Nodes and never entering the Cloud instance scheduler pool.
type EdgeNode struct {
	metav1.TypeMeta `json:",inline"`
	Metadata        metav1.ObjectMeta `json:"metadata"`
	Spec            EdgeNodeSpec      `json:"spec"`
	Status          EdgeNodeStatus    `json:"status,omitempty"`
}

type EdgeNodeSpec struct {
	DisplayName        string `json:"displayName,omitempty"`
	Platform           string `json:"platform,omitempty"` // desktop | lite
	AllowLobby         bool   `json:"allowLobby,omitempty"`
	AllowRelay         bool   `json:"allowRelay,omitempty"`
	AllowRemoteControl bool   `json:"allowRemoteControl,omitempty"`
}

type EdgeNodeStatus struct {
	Phase             string               `json:"phase,omitempty"`
	Connected         bool                 `json:"connected,omitempty"`
	ConnectionEpoch   int64                `json:"connectionEpoch,omitempty"`
	ServerID          string               `json:"serverId,omitempty"`
	OS                string               `json:"os,omitempty"`
	Arch              string               `json:"arch,omitempty"`
	LastHeartbeatTime *time.Time           `json:"lastHeartbeatTime,omitempty"`
	Capabilities      EdgeCapabilities     `json:"capabilities,omitempty"`
	Instances         []EdgeInstanceStatus `json:"instances,omitempty"`
}

func (e *EdgeNode) GetTypeMeta() *metav1.TypeMeta     { return &e.TypeMeta }
func (e *EdgeNode) GetObjectMeta() *metav1.ObjectMeta { return &e.Metadata }

func (e *EdgeNode) DefaultMeta() {
	e.TypeMeta = metav1.TypeMeta{APIVersion: GroupVersion, Kind: KindEdgeNode}
	if strings.TrimSpace(e.Spec.Platform) == "" {
		e.Spec.Platform = EdgePlatformDesktop
	}
	if strings.TrimSpace(e.Spec.DisplayName) == "" {
		e.Spec.DisplayName = e.Metadata.Name
	}
	if strings.TrimSpace(e.Status.Phase) == "" {
		e.Status.Phase = EdgeNodePhaseOffline
	}
}

func (e *EdgeNode) Validate() error {
	if err := metav1.ValidateSingleSegmentName("edgenode metadata.name", e.Metadata.Name); err != nil {
		return err
	}
	if err := metav1.ValidateSingleSegmentName("edgenode metadata.tenant", e.Metadata.Tenant); err != nil {
		return err
	}
	if e.Spec.Platform != EdgePlatformDesktop && e.Spec.Platform != EdgePlatformLite {
		return fmt.Errorf("edgenode spec.platform must be %q or %q", EdgePlatformDesktop, EdgePlatformLite)
	}
	return nil
}

// EdgeNodeStateRequest is the flat payload for PUT .../tenants/{tenant}/edgenodes/{name}/state.
type EdgeNodeStateRequest struct {
	InstanceName string `json:"instanceName"`
	State        string `json:"state"` // Running | Stopped | Restart
	OperationID  string `json:"operationId,omitempty"`
}

// EdgeNodeLogResult is the flat response for GET .../tenants/{tenant}/edgenodes/{name}/log.
type EdgeNodeLogResult struct {
	RunID      int      `json:"runId"`
	NextCursor int      `json:"nextCursor"`
	Lines      []string `json:"lines"`
}

// EdgeNodeBackupRequest is the flat payload for POST .../tenants/{tenant}/edgenodes/{name}/backups.
type EdgeNodeBackupRequest struct {
	InstanceName string `json:"instanceName"`
	OperationID  string `json:"operationId"`
}

// EdgeNodeBackupResult is the flat response for POST .../tenants/{tenant}/edgenodes/{name}/backups.
type EdgeNodeBackupResult struct {
	BackupID  string `json:"backupId"`
	SizeBytes int64  `json:"sizeBytes,omitempty"`
}
