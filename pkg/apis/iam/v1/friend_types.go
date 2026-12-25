package v1

import (
	"fmt"
	"strings"

	metav1 "github.com/smartcat999/game-panel-cloud/pkg/apis/meta/v1"
)

const (
	KindFriendship         = "Friendship"
	KindFriendshipList     = "FriendshipList"
	ResourceFriendships    = "friendships"
	KindFriendRequest      = "FriendRequest"
	KindFriendRequestList  = "FriendRequestList"
	ResourceFriendRequests = "friendrequests"

	FriendRequestStatusPending  = "Pending"
	FriendRequestStatusAccepted = "Accepted"
	FriendRequestStatusIgnored  = "Ignored"
)

// Friendship is a flat top-level IAM resource representing a mutual friend relationship.
type Friendship struct {
	metav1.TypeMeta `json:",inline"`
	Metadata        metav1.ObjectMeta `json:"metadata"`

	UserA             string `json:"userA,omitempty"`
	UserB             string `json:"userB,omitempty"`
	FriendUser        string `json:"friendUser,omitempty"`        // computed relative to the requesting caller
	FriendDisplayName string `json:"friendDisplayName,omitempty"` // optional display name of FriendUser
}

func (f *Friendship) GetTypeMeta() *metav1.TypeMeta     { return &f.TypeMeta }
func (f *Friendship) GetObjectMeta() *metav1.ObjectMeta { return &f.Metadata }
func (f *Friendship) DefaultMeta() {
	f.TypeMeta = metav1.TypeMeta{APIVersion: GroupVersion, Kind: KindFriendship}
}
func (f *Friendship) Validate() error { return nil }

// FriendRequest is a flat top-level IAM resource representing a friend invitation.
type FriendRequest struct {
	metav1.TypeMeta `json:",inline"`
	Metadata        metav1.ObjectMeta `json:"metadata"`

	FromUser        string `json:"fromUser,omitempty"`
	FromDisplayName string `json:"fromDisplayName,omitempty"`
	ToUser          string `json:"toUser"`
	ToDisplayName   string `json:"toDisplayName,omitempty"`
	Note            string `json:"note,omitempty"`
	Status          string `json:"status,omitempty"` // Pending | Accepted | Ignored
}

func (r *FriendRequest) GetTypeMeta() *metav1.TypeMeta     { return &r.TypeMeta }
func (r *FriendRequest) GetObjectMeta() *metav1.ObjectMeta { return &r.Metadata }
func (r *FriendRequest) DefaultMeta() {
	r.TypeMeta = metav1.TypeMeta{APIVersion: GroupVersion, Kind: KindFriendRequest}
}
func (r *FriendRequest) Validate() error { return r.ValidateCreate() }

func (r *FriendRequest) ValidateCreate() error {
	r.ToUser = strings.TrimSpace(r.ToUser)
	if r.ToUser == "" {
		return fmt.Errorf("friendRequest.toUser is required")
	}
	if len(r.Note) > 200 {
		return fmt.Errorf("friendRequest.note must not exceed 200 characters")
	}
	return nil
}
