package cloudbridge

import (
	"encoding/json"
	"time"
)

// InstancePhase aligns with Cloud core.gamepanel.io/v1 InstancePhase.
type InstancePhase string

const (
	InstancePhaseStopped  InstancePhase = "Stopped"
	InstancePhaseStarting InstancePhase = "Starting"
	InstancePhaseRunning  InstancePhase = "Running"
	InstancePhaseStopping InstancePhase = "Stopping"
	InstancePhaseFailed   InstancePhase = "Failed"
)

// InstanceStateValue aligns with Cloud PUT .../edgenodes/{name}/state.
type InstanceStateValue string

const (
	InstanceStateRunning InstanceStateValue = "Running"
	InstanceStateStopped InstanceStateValue = "Stopped"
	InstanceStateRestart InstanceStateValue = "Restart"
)

const (
	ProtocolTCP = "TCP"
	ProtocolUDP = "UDP"

	labelInstanceApp = "gamepanel.io" + "/app"

	DeviceAuthScopeUser     = "user"
	DeviceAuthScopeEdgeNode = "edgenode"

	DeviceAuthStatusPending  = "Pending"
	DeviceAuthStatusApproved = "Approved"
	DeviceAuthStatusDenied   = "Denied"
	DeviceAuthStatusConsumed = "Consumed"
	DeviceAuthStatusExpired  = "Expired"

	TunnelCommandState  = "state"
	TunnelCommandLogs   = "logs"
	TunnelCommandBackup = "backup"
	TunnelCommandPing   = "ping"
	TunnelCommandPong   = "pong"

	EdgeNodePhaseOnline  = "Online"
	EdgeNodePhaseOffline = "Offline"
)

// InstancePort describes a single listening port exposed by an edge instance.
type InstancePort struct {
	Name     string `json:"name"`
	Port     int    `json:"port"`
	Protocol string `json:"protocol"` // ProtocolTCP or ProtocolUDP
}

// EdgeInstanceStatus is the observed state of one local instance reported in EdgeNode.status.
// It intentionally excludes passwords or credential material.
type EdgeInstanceStatus struct {
	Name           string         `json:"name"`
	DisplayName    string         `json:"displayName"`
	AppName        string         `json:"appName"`
	AppDisplayName string         `json:"appDisplayName"`
	Phase          InstancePhase  `json:"phase"`
	PlayersOnline  int            `json:"playersOnline"`
	MaxPlayers     int            `json:"maxPlayers"`
	Ports          []InstancePort `json:"ports,omitempty"`
	RelayEnabled   bool           `json:"relayEnabled"`
	LobbyPublished bool           `json:"lobbyPublished"`
	LobbyTitle     string         `json:"lobbyTitle,omitempty"`
}

// EdgeCapabilities reflects the local opt-in authorization switches enforced by Desktop or Lite.
type EdgeCapabilities struct {
	AllowLobby         bool `json:"allowLobby"`
	AllowRelay         bool `json:"allowRelay"`
	AllowRemoteControl bool `json:"allowRemoteControl"`
}

// InstanceStateRequest carries desired state transitions for a target edge instance.
type InstanceStateRequest struct {
	InstanceName string             `json:"instanceName"`
	State        InstanceStateValue `json:"state"`
	OperationID  string             `json:"operationId,omitempty"`
}

// LogOptions configures bounded incremental log retrieval for an edge instance.
type LogOptions struct {
	InstanceName string `json:"instanceName"`
	RunID        int    `json:"runId,omitempty"`
	Cursor       int    `json:"cursor,omitempty"`
	TailLines    int    `json:"tailLines,omitempty"`
}

// LogResult contains incremental log lines and cursor advancement.
type LogResult struct {
	RunID      int      `json:"runId"`
	NextCursor int      `json:"nextCursor"`
	Lines      []string `json:"lines"`
}

// BackupRequest triggers an idempotent local backup on a target edge instance.
type BackupRequest struct {
	InstanceName string `json:"instanceName"`
	OperationID  string `json:"operationId"`
}

// BackupResult reports the created local backup identifier and size.
type BackupResult struct {
	BackupID  string `json:"backupId"`
	SizeBytes int64  `json:"sizeBytes,omitempty"`
}

// DeviceAuthorizationRequest starts an RFC 8628 device authorization flow.
type DeviceAuthorizationRequest struct {
	Scope      string `json:"scope,omitempty"` // "user" | "edgenode"
	DeviceName string `json:"deviceName,omitempty"`
	Platform   string `json:"platform,omitempty"` // "desktop" | "lite"
}

// IssuedSession carries the one-time token returned after DeviceAuthorization approval.
type IssuedSession struct {
	Token         string    `json:"token"`
	Kind          string    `json:"kind"`
	User          string    `json:"user"`
	DefaultTenant string    `json:"defaultTenant,omitempty"`
	ExpiresAt     time.Time `json:"expiresAt"`
}

// DeviceAuthorization mirrors iam.gamepanel.io/v1 DeviceAuthorization.
type DeviceAuthorization struct {
	Metadata struct {
		Name string `json:"name"`
	} `json:"metadata"`
	Scope                   string         `json:"scope"`
	DeviceName              string         `json:"deviceName,omitempty"`
	Platform                string         `json:"platform,omitempty"`
	UserCode                string         `json:"userCode"`
	VerificationURI         string         `json:"verificationUri"`
	VerificationURIComplete string         `json:"verificationUriComplete,omitempty"`
	IntervalSeconds         int            `json:"intervalSeconds"`
	ExpiresAt               time.Time      `json:"expiresAt"`
	Status                  string         `json:"status"`
	ApprovedBy              string         `json:"approvedBy,omitempty"`
	Tenant                  string         `json:"tenant,omitempty"`
	EdgeNodeName            string         `json:"edgeNodeName,omitempty"`
	EdgeNodeUID             string         `json:"edgeNodeUid,omitempty"`
	Session                 *IssuedSession `json:"session,omitempty"`
}

// EdgeNodeStatusPayload is sent to PUT /apis/core.gamepanel.io/v1/tenants/{tenant}/edgenodes/{name}/status.
type EdgeNodeStatusPayload struct {
	Status EdgeNodeStatusBody `json:"status"`
}

// EdgeNodeStatusBody carries the observed device status and instances.
type EdgeNodeStatusBody struct {
	Phase        string               `json:"phase"`
	OS           string               `json:"os,omitempty"`
	Arch         string               `json:"arch,omitempty"`
	Capabilities EdgeCapabilities     `json:"capabilities"`
	Instances    []EdgeInstanceStatus `json:"instances"`
}

// TenantEntitlement summarizes the tenant subscription tier from GET /apis/core.gamepanel.io/v1/tenants/{tenant}.
type TenantEntitlement struct {
	Tenant      string     `json:"tenant"`
	Plan        string     `json:"plan"`
	BillingMode string     `json:"billingMode,omitempty"`
	Active      bool       `json:"active"`
	ExpiresAt   *time.Time `json:"expiresAt,omitempty"`
}

// EdgeAgentConfig configures RunEdgeAgent for a bound tenant EdgeNode.
type EdgeAgentConfig struct {
	Tenant            string
	EdgeNodeName      string
	EdgeToken         string
	HeartbeatInterval time.Duration
	Capabilities      func() EdgeCapabilities
	OnHeartbeat       func(err error)
}

// TunnelRequest is sent from Cloud to Edge over the reverse WebSocket tunnel.
type TunnelRequest struct {
	RequestID   string          `json:"requestId"`
	Command     string          `json:"command"`
	OperationID string          `json:"operationId,omitempty"`
	Payload     json.RawMessage `json:"payload,omitempty"`
}

// TunnelResponse is returned from Edge to Cloud for a TunnelRequest.
type TunnelResponse struct {
	RequestID string          `json:"requestId"`
	OK        bool            `json:"ok"`
	Error     string          `json:"error,omitempty"`
	Payload   json.RawMessage `json:"payload,omitempty"`
}

// RelayLeaseRequest allocates a public TCP/UDP relay port for an edge instance.
type RelayLeaseRequest struct {
	Name         string `json:"-"`
	EdgeNodeName string `json:"edgeNodeName"`
	InstanceName string `json:"instanceName"`
	GatewayName  string `json:"gatewayName,omitempty"`
	Protocol     string `json:"protocol"` // ProtocolTCP | ProtocolUDP
	LocalPort    int    `json:"localPort"`
}

// RelayLease mirrors core.gamepanel.io/v1 RelayLease.
type RelayLease struct {
	Metadata struct {
		Name   string `json:"name"`
		Tenant string `json:"tenant,omitempty"`
		UID    string `json:"uid,omitempty"`
	} `json:"metadata"`
	EdgeNodeName    string    `json:"edgeNodeName"`
	EdgeNodeUID     string    `json:"edgeNodeUid,omitempty"`
	InstanceName    string    `json:"instanceName"`
	GatewayName     string    `json:"gatewayName,omitempty"`
	Protocol        string    `json:"protocol"`
	LocalPort       int       `json:"localPort"`
	RelayHost       string    `json:"relayHost,omitempty"`
	RelayEndpoint   string    `json:"relayEndpoint,omitempty"`
	PublicPort      int       `json:"publicPort,omitempty"`
	PublicAddress   string    `json:"publicAddress,omitempty"`
	MaxBandwidthBps int64     `json:"maxBandwidthBps,omitempty"`
	MaxConnections  int       `json:"maxConnections,omitempty"`
	ExpiresAt       time.Time `json:"expiresAt,omitempty"`
	TunnelToken     string    `json:"tunnelToken,omitempty"`
}

const (
	LobbyVisibilityPublic     = "Public"
	LobbyVisibilityFriends    = "Friends"
	LobbyVisibilityInviteOnly = "InviteOnly"

	LobbyInvitePending  = "Pending"
	LobbyInviteAccepted = "Accepted"
)

// CloudRelayQuota summarizes a workspace's monthly public relay usage and rate limits.
type CloudRelayQuota struct {
	Period          string `json:"period"`
	Tier            string `json:"tier"`
	UsedBytes       int64  `json:"usedBytes"`
	LimitBytes      int64  `json:"limitBytes"`
	MaxBandwidthBps int64  `json:"maxBandwidthBps"`
	MaxLeases       int    `json:"maxLeases"`
	Exhausted       bool   `json:"exhausted"`
}

// CloudTenantQuota combines subscription summary and live relay traffic quota for Desktop UI.
type CloudTenantQuota struct {
	Tenant                string           `json:"tenant"`
	PlanName              string           `json:"planName,omitempty"`
	SubscriptionState     string           `json:"subscriptionState,omitempty"`
	SubscriptionExpiresAt string           `json:"subscriptionExpiresAt,omitempty"`
	Relay                 *CloudRelayQuota `json:"relay,omitempty"`
}

// LobbyP2PPort declares one host game port exposed over a pluggable P2P session.
type LobbyP2PPort struct {
	Name      string `json:"name,omitempty"`
	Protocol  string `json:"protocol"`
	LocalPort int    `json:"localPort"`
}

// LobbyP2PPeerTelemetry mirrors core.gamepanel.io/v1 LobbyP2PPeerTelemetry.
type LobbyP2PPeerTelemetry struct {
	Name          string  `json:"name,omitempty"`
	LinkMode      string  `json:"linkMode,omitempty"`
	TunnelProto   string  `json:"tunnelProto,omitempty"`
	NATType       string  `json:"natType,omitempty"`
	LatencyMs     float64 `json:"latencyMs,omitempty"`
	LossRate      float64 `json:"lossRate,omitempty"`
	RxBytesPerSec float64 `json:"rxBytesPerSec,omitempty"`
	TxBytesPerSec float64 `json:"txBytesPerSec,omitempty"`
}

// LobbyP2PConfig mirrors core.gamepanel.io/v1 LobbyP2PConfig.
type LobbyP2PConfig struct {
	Enabled       bool                    `json:"enabled"`
	Provider      string                  `json:"provider,omitempty"`
	NetworkName   string                  `json:"networkName,omitempty"`
	NetworkSecret string                  `json:"networkSecret,omitempty"`
	HostVirtualIP string                  `json:"hostVirtualIP,omitempty"`
	SignalPeers   []string                `json:"signalPeers,omitempty"`
	Ports         []LobbyP2PPort          `json:"ports,omitempty"`
	Params        map[string]string       `json:"params,omitempty"`
	DirectPeers   int                     `json:"directPeers,omitempty"`
	RelayPeers    int                     `json:"relayPeers,omitempty"`
	AvgLatencyMs  float64                 `json:"avgLatencyMs,omitempty"`
	LossRate      float64                 `json:"lossRate,omitempty"`
	Peers         []LobbyP2PPeerTelemetry `json:"peers,omitempty"`
}

// LobbyRoomMod summarizes an active mod/addon enabled in a published room.
type LobbyRoomMod struct {
	ID   string `json:"id,omitempty"`
	Name string `json:"name"`
}

// LobbyInvitedMember records a friend explicitly granted access to view and join a room.
type LobbyInvitedMember struct {
	Username string `json:"username"`
	Status   string `json:"status,omitempty"`
}

// LobbyRoom mirrors core.gamepanel.io/v1 LobbyRoom.
type LobbyRoom struct {
	Metadata struct {
		Name string `json:"name"`
	} `json:"metadata"`
	Title            string               `json:"title"`
	AppName          string               `json:"appName"`
	AppDisplayName   string               `json:"appDisplayName,omitempty"`
	OwnerUser        string               `json:"ownerUser,omitempty"`
	HostDisplayName  string               `json:"hostDisplayName,omitempty"`
	Region           string               `json:"region,omitempty"`
	Protocol         string               `json:"protocol,omitempty"`
	Visibility       string               `json:"visibility,omitempty"`
	PlayersOnline    int                  `json:"playersOnline"`
	MaxPlayers       int                  `json:"maxPlayers"`
	HasAccessCode    bool                 `json:"hasAccessCode"`
	AccessCode       string               `json:"accessCode,omitempty"`
	HasGamePassword  bool                 `json:"hasGamePassword,omitempty"`
	Mods             []LobbyRoomMod       `json:"mods,omitempty"`
	InvitedUsers     []LobbyInvitedMember `json:"invitedUsers,omitempty"`
	PublicAddress    string               `json:"publicAddress,omitempty"`
	P2P              *LobbyP2PConfig      `json:"p2p,omitempty"`
	ClientInstanceID string               `json:"clientInstanceId,omitempty"`
	EdgeNodeUID      string               `json:"edgeNodeUid,omitempty"`
	InstanceName     string               `json:"instanceName,omitempty"`
	ExpiresAt        time.Time            `json:"expiresAt,omitempty"`
}

// LobbyListOptions holds whitelisted filter fields for GET /lobbyrooms.
type LobbyListOptions struct {
	AppName string
	Region  string
	Owner   string
	Keyword string
	Limit   int
	Offset  int
}

// LobbyJoinResult mirrors core.gamepanel.io/v1 LobbyJoinResult.
type LobbyJoinResult struct {
	PublicAddress string          `json:"publicAddress"`
	Protocol      string          `json:"protocol"`
	Title         string          `json:"title"`
	AppName       string          `json:"appName"`
	P2P           *LobbyP2PConfig `json:"p2p,omitempty"`
	Notice        string          `json:"notice,omitempty"`
}

// Friendship mirrors iam.gamepanel.io/v1 Friendship.
type Friendship struct {
	Metadata struct {
		Name              string    `json:"name"`
		CreationTimestamp time.Time `json:"creationTimestamp,omitempty"`
	} `json:"metadata"`
	UserA             string `json:"userA,omitempty"`
	UserB             string `json:"userB,omitempty"`
	FriendUser        string `json:"friendUser,omitempty"`
	FriendDisplayName string `json:"friendDisplayName,omitempty"`
}

// FriendRequest mirrors iam.gamepanel.io/v1 FriendRequest.
type FriendRequest struct {
	Metadata struct {
		Name              string    `json:"name"`
		CreationTimestamp time.Time `json:"creationTimestamp,omitempty"`
	} `json:"metadata"`
	FromUser        string `json:"fromUser,omitempty"`
	FromDisplayName string `json:"fromDisplayName,omitempty"`
	ToUser          string `json:"toUser"`
	ToDisplayName   string `json:"toDisplayName,omitempty"`
	Note            string `json:"note,omitempty"`
	Status          string `json:"status,omitempty"`
}

// UserSession carries an interactive user session issued by POST /sessions.
type UserSession struct {
	Metadata struct {
		Name string `json:"name"`
	} `json:"metadata"`
	Token         string `json:"token"`
	User          string `json:"user"`
	DefaultTenant string `json:"defaultTenant,omitempty"`
}

// UserProfile summarizes a GamePanel Cloud user profile.
type UserProfile struct {
	Username      string `json:"username"`
	DisplayName   string `json:"displayName"`
	Email         string `json:"email"`
	DefaultTenant string `json:"defaultTenant,omitempty"`
}

// CloudInstanceBackup describes a single completed backup stored on a GamePanel Cloud server.
type CloudInstanceBackup struct {
	Name      string `json:"name"`
	Path      string `json:"path"`
	SizeBytes int64  `json:"sizeBytes"`
	Phase     string `json:"phase"`
	CreatedAt string `json:"createdAt,omitempty"`
	Imported  bool   `json:"imported,omitempty"`
}

// CloudInstanceSummary summarizes a Cloud server and its backup list for Desktop backup interop.
type CloudInstanceSummary struct {
	Name    string                `json:"name"`
	Tenant  string                `json:"tenant"`
	AppName string                `json:"appName"`
	Phase   string                `json:"phase"`
	Backups []CloudInstanceBackup `json:"backups"`
}

// CloudBackupTransfer captures Cloud's response to backup download/upload transfer requests.
type CloudBackupTransfer struct {
	Action      string `json:"action,omitempty"`
	OperationID string `json:"operationId,omitempty"`
	Path        string `json:"path,omitempty"`
	Phase       string `json:"phase,omitempty"`
	Stage       string `json:"stage,omitempty"`
	Message     string `json:"message,omitempty"`
	DirectURL   string `json:"directURL,omitempty"`
}

// CloudSaveWorkspace summarizes a workspace that the bound account may upload saves into.
type CloudSaveWorkspace struct {
	Name        string `json:"name"`
	DisplayName string `json:"displayName"`
	Type        string `json:"type,omitempty"`
}

// CloudSaveSummary is a lightweight metadata digest returned in list responses.
type CloudSaveSummary struct {
	ArchiveFormat     string `json:"archiveFormat,omitempty"`
	FileCount         int    `json:"fileCount,omitempty"`
	UncompressedBytes int64  `json:"uncompressedBytes,omitempty"`
	ModCount          int    `json:"modCount,omitempty"`
	ConfigCount       int    `json:"configCount,omitempty"`
	InspectPhase      string `json:"inspectPhase,omitempty"`
}

// CloudSaveConfigItem describes one sanitized game config value extracted from a cloud save.
type CloudSaveConfigItem struct {
	Key      string `json:"key"`
	Label    string `json:"label,omitempty"`
	Group    string `json:"group,omitempty"`
	Value    string `json:"value,omitempty"`
	Secret   bool   `json:"secret,omitempty"`
	HasValue bool   `json:"hasValue,omitempty"`
}

// CloudSaveAddonItem describes one mod/plugin detected in a cloud save.
type CloudSaveAddonItem struct {
	ID      string `json:"id,omitempty"`
	Name    string `json:"name"`
	Version string `json:"version,omitempty"`
	Scope   string `json:"scope,omitempty"`
}

// CloudSaveInspection holds cached detailed metadata returned on Get/Inspect only.
type CloudSaveInspection struct {
	Phase              string                `json:"phase,omitempty"`
	Message            string                `json:"message,omitempty"`
	InspectedAt        string                `json:"inspectedAt,omitempty"`
	ArchiveFormat      string                `json:"archiveFormat,omitempty"`
	FileCount          int                   `json:"fileCount,omitempty"`
	UncompressedBytes  int64                 `json:"uncompressedBytes,omitempty"`
	ArchiveDirectories []string              `json:"archiveDirectories,omitempty"`
	ConfigItems        []CloudSaveConfigItem `json:"configItems,omitempty"`
	Addons             []CloudSaveAddonItem  `json:"addons,omitempty"`
}

// CloudSaveArchive mirrors core.gamepanel.io/v1 SaveArchive for standalone tenant Save Vault sync.
type CloudSaveArchive struct {
	Name              string               `json:"name"`
	Tenant            string               `json:"tenant,omitempty"`
	TenantDisplayName string               `json:"tenantDisplayName,omitempty"`
	DisplayName       string               `json:"displayName"`
	AppName           string               `json:"appName"`
	AppDisplayName    string               `json:"appDisplayName,omitempty"`
	SourceKind        string               `json:"sourceKind"`
	SourceName        string               `json:"sourceName,omitempty"`
	SourceNode        string               `json:"sourceNode,omitempty"`
	FileName          string               `json:"fileName,omitempty"`
	SizeBytes         int64                `json:"sizeBytes"`
	Phase             string               `json:"phase"`
	CreatedAt         string               `json:"createdAt,omitempty"`
	CompletedAt       string               `json:"completedAt,omitempty"`
	Summary           *CloudSaveSummary    `json:"summary,omitempty"`
	Inspection        *CloudSaveInspection `json:"inspection,omitempty"`
	UploadURL         string               `json:"uploadURL,omitempty"`
	DownloadURL       string               `json:"downloadURL,omitempty"`
}

// CreateCloudSaveRequest creates a new tenant-scoped SaveArchive for direct S3 upload.
type CreateCloudSaveRequest struct {
	DisplayName    string               `json:"displayName"`
	AppName        string               `json:"appName"`
	AppDisplayName string               `json:"appDisplayName,omitempty"`
	SourceKind     string               `json:"sourceKind"`
	SourceName     string               `json:"sourceName,omitempty"`
	FileName       string               `json:"fileName"`
	SizeBytes      int64                `json:"sizeBytes"`
	Inspection     *CloudSaveInspection `json:"inspection,omitempty"`
}
