package cloudbridge

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"strings"
	"time"
)

const (
	defaultHTTPTimeout = 15 * time.Second
	maxResponseBytes   = 4 << 20
)

// APIError captures non-2xx HTTP responses returned by GamePanel Cloud.
type APIError struct {
	StatusCode int
	Reason     string
	Message    string
	Details    map[string]string
}

func (e *APIError) Error() string {
	if e.Message != "" {
		return fmt.Sprintf("cloudbridge api error (%d): %s", e.StatusCode, e.Message)
	}
	return fmt.Sprintf("cloudbridge api error (%d)", e.StatusCode)
}

// Client communicates with GamePanel Cloud declarative /apis/ endpoints.
type Client struct {
	baseURL    string
	token      string
	httpClient *http.Client
}

// ClientOption customizes a Client instance.
type ClientOption func(*Client)

// WithHTTPClient overrides the underlying http.Client.
func WithHTTPClient(hc *http.Client) ClientOption {
	return func(c *Client) {
		if hc != nil {
			c.httpClient = hc
		}
	}
}

// WithBearerToken attaches a bearer token for authenticated control-plane calls.
func WithBearerToken(token string) ClientOption {
	return func(c *Client) {
		c.token = strings.TrimSpace(token)
	}
}

// NewClient constructs a Client pointing at a GamePanel Cloud base URL (e.g. https://cloud.gamepanel.io).
func NewClient(baseURL string, opts ...ClientOption) *Client {
	c := &Client{
		baseURL:    strings.TrimRight(strings.TrimSpace(baseURL), "/"),
		httpClient: &http.Client{Timeout: defaultHTTPTimeout},
	}
	for _, opt := range opts {
		if opt != nil {
			opt(c)
		}
	}
	return c
}

// CreateDeviceAuthorization starts an RFC 8628 device authorization flow.
func (c *Client) CreateDeviceAuthorization(ctx context.Context, req DeviceAuthorizationRequest) (*DeviceAuthorization, error) {
	var out DeviceAuthorization
	err := c.doJSON(ctx, http.MethodPost, "/apis/iam.gamepanel.io/v1/deviceauthorizations", "", req, &out)
	if err != nil {
		return nil, err
	}
	return &out, nil
}

// GetDeviceAuthorization polls authorization status by high-entropy deviceCode (metadata.name).
func (c *Client) GetDeviceAuthorization(ctx context.Context, deviceCode string) (*DeviceAuthorization, error) {
	if strings.TrimSpace(deviceCode) == "" {
		return nil, errors.New("deviceCode is required")
	}
	var out DeviceAuthorization
	path := "/apis/iam.gamepanel.io/v1/deviceauthorizations/" + url.PathEscape(deviceCode)
	if err := c.doJSON(ctx, http.MethodGet, path, "", nil, &out); err != nil {
		return nil, err
	}
	return &out, nil
}

// GetTenantEntitlement reads subscription tier details from core.gamepanel.io/v1 Tenant.
func (c *Client) GetTenantEntitlement(ctx context.Context, tenant string) (*TenantEntitlement, error) {
	if strings.TrimSpace(tenant) == "" {
		return nil, errors.New("tenant is required")
	}
	var raw struct {
		Metadata struct {
			Name string `json:"name"`
		} `json:"metadata"`
		Spec struct {
			BillingMode string `json:"billingMode"`
		} `json:"spec"`
		Status struct {
			Subscription *struct {
				PlanName  string     `json:"planName"`
				State     string     `json:"state"`
				ExpiresAt *time.Time `json:"expiresAt"`
			} `json:"subscription"`
		} `json:"status"`
	}
	path := "/apis/core.gamepanel.io/v1/tenants/" + url.PathEscape(tenant)
	if err := c.doJSON(ctx, http.MethodGet, path, c.token, nil, &raw); err != nil {
		return nil, err
	}
	ent := &TenantEntitlement{
		Tenant:      raw.Metadata.Name,
		Plan:        "free",
		BillingMode: raw.Spec.BillingMode,
	}
	if sub := raw.Status.Subscription; sub != nil {
		if sub.PlanName != "" {
			ent.Plan = sub.PlanName
		}
		ent.Active = strings.EqualFold(sub.State, "Active")
		ent.ExpiresAt = sub.ExpiresAt
	}
	return ent, nil
}

// ReportEdgeNodeStatus uploads observed device capabilities and local instances to Cloud.
func (c *Client) ReportEdgeNodeStatus(ctx context.Context, tenant, edgeName, edgeToken string, body EdgeNodeStatusBody) error {
	if strings.TrimSpace(tenant) == "" || strings.TrimSpace(edgeName) == "" {
		return errors.New("tenant and edgeName are required")
	}
	path := fmt.Sprintf("/apis/core.gamepanel.io/v1/tenants/%s/edgenodes/%s/status",
		url.PathEscape(tenant), url.PathEscape(edgeName))
	return c.doJSON(ctx, http.MethodPut, path, edgeToken, EdgeNodeStatusPayload{Status: body}, nil)
}

// ListRelayLeases lists active public relay leases inside the bound tenant.
func (c *Client) ListRelayLeases(ctx context.Context, tenant, bearer string) ([]RelayLease, error) {
	if strings.TrimSpace(tenant) == "" {
		return nil, errors.New("tenant is required")
	}
	path := fmt.Sprintf("/apis/core.gamepanel.io/v1/tenants/%s/relayleases", url.PathEscape(tenant))
	var out struct {
		Items []RelayLease `json:"items"`
	}
	if err := c.doJSON(ctx, http.MethodGet, path, bearer, nil, &out); err != nil {
		return nil, err
	}
	if out.Items == nil {
		return []RelayLease{}, nil
	}
	return out.Items, nil
}

// CreateRelayLease allocates a public TCP/UDP relay port and returns a signed data-plane tunnel token.
func (c *Client) CreateRelayLease(ctx context.Context, tenant, bearer string, req RelayLeaseRequest) (*RelayLease, error) {
	if strings.TrimSpace(tenant) == "" {
		return nil, errors.New("tenant is required")
	}
	payload := map[string]any{
		"metadata":     map[string]string{"name": req.Name},
		"edgeNodeName": req.EdgeNodeName,
		"instanceName": req.InstanceName,
		"protocol":     req.Protocol,
		"localPort":    req.LocalPort,
	}
	path := fmt.Sprintf("/apis/core.gamepanel.io/v1/tenants/%s/relayleases", url.PathEscape(tenant))
	var out RelayLease
	if err := c.doJSON(ctx, http.MethodPost, path, bearer, payload, &out); err != nil {
		return nil, err
	}
	return &out, nil
}

// RenewRelayLease extends an existing relay lease and returns a fresh tunnel token while preserving its public port.
func (c *Client) RenewRelayLease(ctx context.Context, tenant, name, bearer string) (*RelayLease, error) {
	if strings.TrimSpace(tenant) == "" || strings.TrimSpace(name) == "" {
		return nil, errors.New("tenant and lease name are required")
	}
	path := fmt.Sprintf("/apis/core.gamepanel.io/v1/tenants/%s/relayleases/%s",
		url.PathEscape(tenant), url.PathEscape(name))
	var out RelayLease
	if err := c.doJSON(ctx, http.MethodPatch, path, bearer, map[string]bool{"renew": true}, &out); err != nil {
		return nil, err
	}
	return &out, nil
}

// RotateRelayLease allocates a fresh public port for an existing relay lease and returns a new tunnel token.
func (c *Client) RotateRelayLease(ctx context.Context, tenant, name, bearer string) (*RelayLease, error) {
	if strings.TrimSpace(tenant) == "" || strings.TrimSpace(name) == "" {
		return nil, errors.New("tenant and lease name are required")
	}
	path := fmt.Sprintf("/apis/core.gamepanel.io/v1/tenants/%s/relayleases/%s",
		url.PathEscape(tenant), url.PathEscape(name))
	var out RelayLease
	if err := c.doJSON(ctx, http.MethodPatch, path, bearer, map[string]bool{"rotatePort": true}, &out); err != nil {
		return nil, err
	}
	return &out, nil
}

// FailoverRelayLease migrates an existing relay lease to an alternative healthy non-draining gateway.
// An optional preferredGateway keeps multi-port rooms pinned to the same backup gateway.
func (c *Client) FailoverRelayLease(ctx context.Context, tenant, name, bearer string, preferredGateway ...string) (*RelayLease, error) {
	if strings.TrimSpace(tenant) == "" || strings.TrimSpace(name) == "" {
		return nil, errors.New("tenant and lease name are required")
	}
	path := fmt.Sprintf("/apis/core.gamepanel.io/v1/tenants/%s/relayleases/%s",
		url.PathEscape(tenant), url.PathEscape(name))
	payload := map[string]any{"failover": true}
	if len(preferredGateway) > 0 && strings.TrimSpace(preferredGateway[0]) != "" {
		payload["gatewayName"] = strings.TrimSpace(preferredGateway[0])
	}
	var out RelayLease
	if err := c.doJSON(ctx, http.MethodPatch, path, bearer, payload, &out); err != nil {
		return nil, err
	}
	return &out, nil
}

// DeleteRelayLease releases a public relay lease and reclaims its public port on Cloud.
func (c *Client) DeleteRelayLease(ctx context.Context, tenant, name, bearer string) error {
	if strings.TrimSpace(tenant) == "" || strings.TrimSpace(name) == "" {
		return errors.New("tenant and lease name are required")
	}
	path := fmt.Sprintf("/apis/core.gamepanel.io/v1/tenants/%s/relayleases/%s",
		url.PathEscape(tenant), url.PathEscape(name))
	return c.doJSON(ctx, http.MethodDelete, path, bearer, nil, nil)
}

// GetTenantQuota retrieves the bound workspace's subscription summary and monthly relay quota.
func (c *Client) GetTenantQuota(ctx context.Context, tenant, bearer string) (*CloudTenantQuota, error) {
	if strings.TrimSpace(tenant) == "" {
		return nil, errors.New("tenant is required")
	}
	var raw struct {
		Status struct {
			Subscription *struct {
				State           string `json:"state"`
				PlanName        string `json:"planName"`
				PlanDisplayName string `json:"planDisplayName"`
				ExpiresAt       string `json:"expiresAt"`
			} `json:"subscription"`
			Relay *CloudRelayQuota `json:"relay"`
		} `json:"status"`
	}
	path := "/apis/core.gamepanel.io/v1/tenants/" + url.PathEscape(tenant)
	if err := c.doJSON(ctx, http.MethodGet, path, bearer, nil, &raw); err != nil {
		return nil, err
	}
	out := &CloudTenantQuota{Tenant: tenant, Relay: raw.Status.Relay}
	if sub := raw.Status.Subscription; sub != nil {
		out.SubscriptionState = sub.State
		out.PlanName = strings.TrimSpace(sub.PlanDisplayName)
		if out.PlanName == "" {
			out.PlanName = sub.PlanName
		}
		out.SubscriptionExpiresAt = sub.ExpiresAt
	}
	return out, nil
}

// RedeemCode activates a quota or VIP redeem code on the bound workspace.
func (c *Client) RedeemCode(ctx context.Context, tenant, code, bearer string) error {
	if strings.TrimSpace(tenant) == "" {
		return errors.New("tenant is required")
	}
	cleanCode := strings.TrimSpace(code)
	if cleanCode == "" {
		return errors.New("请输入兑换码")
	}
	path := fmt.Sprintf("/apis/core.gamepanel.io/v1/tenants/%s/redeem", url.PathEscape(tenant))
	return c.doJSON(ctx, http.MethodPost, path, bearer, map[string]string{"code": cleanCode}, nil)
}

// UpdateLobbyRoom declares or renews an online public room in Cloud's Redis lobby.
func (c *Client) UpdateLobbyRoom(ctx context.Context, name, bearer string, room LobbyRoom) (*LobbyRoom, error) {
	if strings.TrimSpace(name) == "" {
		return nil, errors.New("lobbyroom name is required")
	}
	path := "/apis/core.gamepanel.io/v1/lobbyrooms/" + url.PathEscape(name)
	var out LobbyRoom
	if err := c.doJSON(ctx, http.MethodPut, path, bearer, room, &out); err != nil {
		return nil, err
	}
	return &out, nil
}

// DeleteLobbyRoom removes a published lobby room owned by the caller.
func (c *Client) DeleteLobbyRoom(ctx context.Context, name, bearer string) error {
	if strings.TrimSpace(name) == "" {
		return errors.New("lobbyroom name is required")
	}
	return c.doJSON(ctx, http.MethodDelete, "/apis/core.gamepanel.io/v1/lobbyrooms/"+url.PathEscape(name), bearer, nil, nil)
}

// ListLobbyRooms retrieves online public rooms matching whitelisted filter fields.
func (c *Client) ListLobbyRooms(ctx context.Context, bearer string, opts LobbyListOptions) ([]LobbyRoom, error) {
	q := url.Values{}
	if opts.AppName != "" {
		q.Set("appName", opts.AppName)
	}
	if opts.Region != "" {
		q.Set("region", opts.Region)
	}
	if opts.Owner != "" {
		q.Set("owner", opts.Owner)
	}
	if opts.Keyword != "" {
		q.Set("keyword", opts.Keyword)
	}
	if opts.Limit > 0 {
		q.Set("limit", fmt.Sprintf("%d", opts.Limit))
	}
	if opts.Offset > 0 {
		q.Set("offset", fmt.Sprintf("%d", opts.Offset))
	}
	path := "/apis/core.gamepanel.io/v1/lobbyrooms"
	if encoded := q.Encode(); encoded != "" {
		path += "?" + encoded
	}
	var list struct {
		Items []LobbyRoom `json:"items"`
	}
	if err := c.doJSON(ctx, http.MethodGet, path, bearer, nil, &list); err != nil {
		return nil, err
	}
	return list.Items, nil
}

// JoinLobbyRoom verifies an optional access code and returns the room's public connection address.
func (c *Client) JoinLobbyRoom(ctx context.Context, name, bearer, accessCode string) (*LobbyJoinResult, error) {
	if strings.TrimSpace(name) == "" {
		return nil, errors.New("lobbyroom name is required")
	}
	path := fmt.Sprintf("/apis/core.gamepanel.io/v1/lobbyrooms/%s/join", url.PathEscape(name))
	var out LobbyJoinResult
	if err := c.doJSON(ctx, http.MethodPost, path, bearer, map[string]string{"accessCode": accessCode}, &out); err != nil {
		return nil, err
	}
	return &out, nil
}

// ListFriendships lists mutual friends for the authenticated user bearer token.
func (c *Client) ListFriendships(ctx context.Context, bearer string) ([]Friendship, error) {
	var list struct {
		Items []Friendship `json:"items"`
	}
	if err := c.doJSON(ctx, http.MethodGet, "/apis/iam.gamepanel.io/v1/friendships", bearer, nil, &list); err != nil {
		return nil, err
	}
	return list.Items, nil
}

// DeleteFriendship removes a mutual friendship.
func (c *Client) DeleteFriendship(ctx context.Context, name, bearer string) error {
	return c.doJSON(ctx, http.MethodDelete, "/apis/iam.gamepanel.io/v1/friendships/"+url.PathEscape(name), bearer, nil, nil)
}

// ListFriendRequests lists pending friend requests for the authenticated user.
func (c *Client) ListFriendRequests(ctx context.Context, bearer string) ([]FriendRequest, error) {
	var list struct {
		Items []FriendRequest `json:"items"`
	}
	if err := c.doJSON(ctx, http.MethodGet, "/apis/iam.gamepanel.io/v1/friendrequests", bearer, nil, &list); err != nil {
		return nil, err
	}
	return list.Items, nil
}

// CreateFriendRequest sends a friend request to toUser.
func (c *Client) CreateFriendRequest(ctx context.Context, bearer, toUser, note string) (*FriendRequest, error) {
	var out FriendRequest
	if err := c.doJSON(ctx, http.MethodPost, "/apis/iam.gamepanel.io/v1/friendrequests", bearer, map[string]string{
		"toUser": toUser, "note": note,
	}, &out); err != nil {
		return nil, err
	}
	return &out, nil
}

// PatchFriendRequest accepts or ignores a received friend request.
func (c *Client) PatchFriendRequest(ctx context.Context, name, bearer, status string) (*FriendRequest, error) {
	var out FriendRequest
	path := "/apis/iam.gamepanel.io/v1/friendrequests/" + url.PathEscape(name)
	if err := c.doJSON(ctx, http.MethodPatch, path, bearer, map[string]string{"status": status}, &out); err != nil {
		return nil, err
	}
	return &out, nil
}

// CreateUserSession authenticates a user by username or email plus password.
func (c *Client) CreateUserSession(ctx context.Context, identifier, password string) (*UserSession, error) {
	var out UserSession
	payload := map[string]string{
		"kind":       "User",
		"identifier": strings.TrimSpace(identifier),
		"password":   password,
	}
	if err := c.doJSON(ctx, http.MethodPost, "/apis/iam.gamepanel.io/v1/sessions", "", payload, &out); err != nil {
		return nil, err
	}
	return &out, nil
}

// DeleteUserSession revokes an interactive user session.
func (c *Client) DeleteUserSession(ctx context.Context, sessionName, bearer string) error {
	if strings.TrimSpace(sessionName) == "" {
		return nil
	}
	path := "/apis/iam.gamepanel.io/v1/sessions/" + url.PathEscape(sessionName)
	return c.doJSON(ctx, http.MethodDelete, path, bearer, nil, nil)
}

// ApproveDeviceAuthorization approves an RFC 8628 device authorization using a user session bearer token.
func (c *Client) ApproveDeviceAuthorization(ctx context.Context, deviceCode, userCode, tenant, edgeNodeName, bearer string) error {
	payload := map[string]string{
		"status":   DeviceAuthStatusApproved,
		"userCode": userCode,
	}
	if strings.TrimSpace(tenant) != "" {
		payload["tenant"] = strings.TrimSpace(tenant)
	}
	if strings.TrimSpace(edgeNodeName) != "" {
		payload["edgeNodeName"] = strings.TrimSpace(edgeNodeName)
	}
	path := "/apis/iam.gamepanel.io/v1/deviceauthorizations/" + url.PathEscape(deviceCode)
	return c.doJSON(ctx, http.MethodPatch, path, bearer, payload, nil)
}

type rawUserRecord struct {
	Metadata struct {
		Name string `json:"name"`
	} `json:"metadata"`
	Spec struct {
		DisplayName string `json:"displayName"`
		Email       string `json:"email"`
	} `json:"spec"`
	Status struct {
		DefaultTenant string `json:"defaultTenant"`
	} `json:"status"`
}

func (r rawUserRecord) toProfile() *UserProfile {
	return &UserProfile{
		Username:      r.Metadata.Name,
		DisplayName:   strings.TrimSpace(r.Spec.DisplayName),
		Email:         strings.TrimSpace(r.Spec.Email),
		DefaultTenant: strings.TrimSpace(r.Status.DefaultTenant),
	}
}

// GetUserProfile fetches the profile (displayName, email) of a user.
func (c *Client) GetUserProfile(ctx context.Context, username, bearer string) (*UserProfile, error) {
	if strings.TrimSpace(username) == "" {
		return nil, errors.New("username is required")
	}
	var raw rawUserRecord
	path := "/apis/iam.gamepanel.io/v1/users/" + url.PathEscape(strings.TrimSpace(username))
	if err := c.doJSON(ctx, http.MethodGet, path, bearer, nil, &raw); err != nil {
		return nil, err
	}
	return raw.toProfile(), nil
}

// ReauthResult holds the short-lived re-authentication token returned after Step 1 password verification.
type ReauthResult struct {
	ReauthToken      string `json:"reauthToken"`
	ExpiresInSeconds int    `json:"expiresInSeconds"`
	MailConfigured   bool   `json:"mailConfigured"`
	Message          string `json:"message,omitempty"`
}

// VerificationCodeResult holds metadata returned when a 6-digit email verification code is sent.
type VerificationCodeResult struct {
	Email            string `json:"email"`
	ExpiresInSeconds int    `json:"expiresInSeconds"`
	CooldownSeconds  int    `json:"cooldownSeconds"`
	Message          string `json:"message,omitempty"`
}

// ReauthCurrentPassword verifies the caller's current password (Step 1) and returns a short-lived reauthToken.
func (c *Client) ReauthCurrentPassword(ctx context.Context, currentPassword, bearer string) (*ReauthResult, error) {
	var resp ReauthResult
	body := map[string]string{
		"apiVersion":      "iam.gamepanel.io/v1",
		"kind":            "VerificationCode",
		"purpose":         "reauth",
		"currentPassword": currentPassword,
	}
	if err := c.doJSON(ctx, http.MethodPost, "/apis/iam.gamepanel.io/v1/verificationcodes", bearer, body, &resp); err != nil {
		return nil, err
	}
	return &resp, nil
}

// SendChangeEmailCode sends a 6-digit verification code to the new email address (Step 2a).
func (c *Client) SendChangeEmailCode(ctx context.Context, email, reauthToken, bearer string) (*VerificationCodeResult, error) {
	var resp VerificationCodeResult
	body := map[string]string{
		"apiVersion":  "iam.gamepanel.io/v1",
		"kind":        "VerificationCode",
		"purpose":     "change_email",
		"email":       strings.TrimSpace(email),
		"reauthToken": strings.TrimSpace(reauthToken),
	}
	if err := c.doJSON(ctx, http.MethodPost, "/apis/iam.gamepanel.io/v1/verificationcodes", bearer, body, &resp); err != nil {
		return nil, err
	}
	return &resp, nil
}

// ChangeUserEmail updates a user's bound email after Step 1 password reauth and Step 2 verification code (Step 2b).
func (c *Client) ChangeUserEmail(ctx context.Context, username, email, reauthToken, verificationCode, bearer string) (*UserProfile, error) {
	if strings.TrimSpace(username) == "" {
		return nil, errors.New("username is required")
	}
	spec := map[string]string{
		"email":       strings.TrimSpace(email),
		"reauthToken": strings.TrimSpace(reauthToken),
	}
	if code := strings.TrimSpace(verificationCode); code != "" {
		spec["verificationCode"] = code
	}
	var raw rawUserRecord
	path := "/apis/iam.gamepanel.io/v1/users/" + url.PathEscape(strings.TrimSpace(username))
	if err := c.doJSON(ctx, http.MethodPatch, path, bearer, map[string]any{"spec": spec}, &raw); err != nil {
		return nil, err
	}
	return raw.toProfile(), nil
}

// UpdateUserProfile updates displayName and email on a user profile via JSON merge patch.
func (c *Client) UpdateUserProfile(ctx context.Context, username, displayName, email, bearer string) (*UserProfile, error) {
	if strings.TrimSpace(username) == "" {
		return nil, errors.New("username is required")
	}
	spec := map[string]string{
		"displayName": strings.TrimSpace(displayName),
	}
	if strings.TrimSpace(email) != "" {
		spec["email"] = strings.TrimSpace(email)
	}
	var raw rawUserRecord
	path := "/apis/iam.gamepanel.io/v1/users/" + url.PathEscape(strings.TrimSpace(username))
	if err := c.doJSON(ctx, http.MethodPatch, path, bearer, map[string]any{"spec": spec}, &raw); err != nil {
		return nil, err
	}
	return raw.toProfile(), nil
}

func (c *Client) doJSON(ctx context.Context, method, path, bearer string, reqBody, respOut any) error {
	var bodyReader io.Reader
	if reqBody != nil {
		encoded, err := json.Marshal(reqBody)
		if err != nil {
			return err
		}
		bodyReader = bytes.NewReader(encoded)
	}
	req, err := http.NewRequestWithContext(ctx, method, c.baseURL+path, bodyReader)
	if err != nil {
		return err
	}
	if reqBody != nil {
		req.Header.Set("Content-Type", "application/json")
	}
	req.Header.Set("Accept", "application/json")
	if bearer != "" {
		req.Header.Set("Authorization", "Bearer "+bearer)
	}
	resp, err := c.httpClient.Do(req)
	if err != nil {
		return err
	}
	defer resp.Body.Close()
	data, err := io.ReadAll(io.LimitReader(resp.Body, maxResponseBytes))
	if err != nil {
		return err
	}
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return parseAPIError(resp.StatusCode, data)
	}
	if respOut != nil && len(bytes.TrimSpace(data)) > 0 {
		return json.Unmarshal(data, respOut)
	}
	return nil
}

func parseAPIError(status int, body []byte) error {
	var payload struct {
		Error   string            `json:"error"`
		Reason  string            `json:"reason"`
		Message string            `json:"message"`
		Details map[string]string `json:"details"`
	}
	_ = json.Unmarshal(body, &payload)
	msg := strings.TrimSpace(payload.Error)
	if msg == "" {
		msg = strings.TrimSpace(payload.Message)
	}
	if msg == "" {
		msg = strings.TrimSpace(string(body))
	}
	return &APIError{
		StatusCode: status,
		Reason:     strings.TrimSpace(payload.Reason),
		Message:    msg,
		Details:    payload.Details,
	}
}
