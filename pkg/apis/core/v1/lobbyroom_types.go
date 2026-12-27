package v1

import (
	"fmt"
	"strings"
	"time"

	metav1 "github.com/smartcat999/game-panel-cloud/pkg/apis/meta/v1"
)

const (
	KindLobbyRoom      = "LobbyRoom"
	KindLobbyRoomList  = "LobbyRoomList"
	ResourceLobbyRooms = "lobbyrooms"
	SubresourceJoin    = "join"

	LobbyVisibilityPublic     = "Public"
	LobbyVisibilityFriends    = "Friends"
	LobbyVisibilityInviteOnly = "InviteOnly"

	LobbyInvitePending  = "Pending"
	LobbyInviteAccepted = "Accepted"

	P2PProviderEasyTier     = "easytier"
	P2PVIPRequiredCode      = "P2PVIPRequired"
	DefaultP2PHostVirtualIP = "10.144.1.1"
)

// LobbyP2PPort declares one host game port exposed over a pluggable P2P session.
type LobbyP2PPort struct {
	Name      string `json:"name,omitempty"`
	Protocol  string `json:"protocol"`
	LocalPort int    `json:"localPort"`
}

// LobbyP2PPeerTelemetry summarizes one connected peer observed by the host P2P engine.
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

// LobbyP2PConfig describes protocol-agnostic P2P tunnel parameters for a LobbyRoom.
// NetworkSecret is stripped from List/Get responses for non-owners and revealed only via authorized Join.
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
	Status   string `json:"status,omitempty"` // LobbyInvitePending | LobbyInviteAccepted
}

// LobbyRoom is a flat cluster resource representing an online game room stored in PostgreSQL.
// Active rooms are automatically renewed by EdgeNode heartbeats and filtered out once ExpiresAt elapses.
type LobbyRoom struct {
	metav1.TypeMeta `json:",inline"`
	Metadata        metav1.ObjectMeta `json:"metadata"`

	Title            string               `json:"title"`
	AppName          string               `json:"appName"`
	AppDisplayName   string               `json:"appDisplayName,omitempty"`
	OwnerUser        string               `json:"ownerUser,omitempty"`
	HostDisplayName  string               `json:"hostDisplayName,omitempty"`
	Region           string               `json:"region,omitempty"`
	Protocol         string               `json:"protocol,omitempty"`   // ProtocolTCP | ProtocolUDP
	Visibility       string               `json:"visibility,omitempty"` // LobbyVisibilityPublic | LobbyVisibilityFriends | LobbyVisibilityInviteOnly
	PlayersOnline    int                  `json:"playersOnline"`
	MaxPlayers       int                  `json:"maxPlayers"`
	HasAccessCode    bool                 `json:"hasAccessCode"`
	AccessCode       string               `json:"accessCode,omitempty"` // write-only on PUT, stripped on responses
	AccessCodeHash   string               `json:"-"`                    // bcrypt hash stored in DB only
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

func (l *LobbyRoom) GetTypeMeta() *metav1.TypeMeta     { return &l.TypeMeta }
func (l *LobbyRoom) GetObjectMeta() *metav1.ObjectMeta { return &l.Metadata }

func (l *LobbyRoom) DefaultMeta() {
	l.TypeMeta = metav1.TypeMeta{APIVersion: GroupVersion, Kind: KindLobbyRoom}
	l.Protocol = strings.ToUpper(strings.TrimSpace(l.Protocol))
	if l.Protocol == "" {
		l.Protocol = ProtocolTCP
	}
	l.Visibility = strings.TrimSpace(l.Visibility)
	if l.Visibility == "" {
		l.Visibility = LobbyVisibilityPublic
	}
	if l.MaxPlayers <= 0 {
		l.MaxPlayers = 10
	}
}

func (l *LobbyRoom) Validate() error {
	l.DefaultMeta()
	if err := metav1.ValidateSingleSegmentName("lobbyroom metadata.name", l.Metadata.Name); err != nil {
		return err
	}
	if strings.TrimSpace(l.Title) == "" {
		return fmt.Errorf("lobbyroom.title is required")
	}
	if strings.TrimSpace(l.AppName) == "" {
		return fmt.Errorf("lobbyroom.appName is required")
	}
	if l.Protocol != ProtocolTCP && l.Protocol != ProtocolUDP {
		return fmt.Errorf("lobbyroom.protocol must be %q or %q", ProtocolTCP, ProtocolUDP)
	}
	switch l.Visibility {
	case LobbyVisibilityPublic, LobbyVisibilityFriends, LobbyVisibilityInviteOnly:
	default:
		return fmt.Errorf("lobbyroom.visibility must be %q, %q, or %q", LobbyVisibilityPublic, LobbyVisibilityFriends, LobbyVisibilityInviteOnly)
	}
	return nil
}

// LobbyJoinRequest carries the optional access code verified before revealing a locked room's address.
type LobbyJoinRequest struct {
	AccessCode string `json:"accessCode,omitempty"`
}

// LobbyJoinResult returns the public connection endpoint after passing lobby access verification.
type LobbyJoinResult struct {
	PublicAddress string          `json:"publicAddress"`
	Protocol      string          `json:"protocol"`
	Title         string          `json:"title"`
	AppName       string          `json:"appName"`
	P2P           *LobbyP2PConfig `json:"p2p,omitempty"`
	Notice        string          `json:"notice,omitempty"`
}
