package cloudbridge

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"sync/atomic"
	"testing"
	"time"

	"github.com/gorilla/websocket"
)

type fakeRuntime struct {
	backupCalls atomic.Int32
	stateCalls  atomic.Int32
}

func (f *fakeRuntime) ListInstances(_ context.Context) ([]EdgeInstanceStatus, error) {
	return []EdgeInstanceStatus{{
		Name: "room-1", DisplayName: "Room 1", AppName: "minecraft-paper",
		Phase: InstancePhaseRunning, Ports: []InstancePort{{Name: "game", Port: 25565, Protocol: ProtocolTCP}},
	}}, nil
}

func (f *fakeRuntime) UpdateInstanceState(_ context.Context, _ string, _ InstanceStateRequest) error {
	f.stateCalls.Add(1)
	return nil
}

func (f *fakeRuntime) Logs(_ context.Context, _ string, _ LogOptions) (*LogResult, error) {
	return &LogResult{RunID: 1, NextCursor: 2, Lines: []string{"line-1\n", "line-2\n"}}, nil
}

func (f *fakeRuntime) CreateBackup(_ context.Context, _ string, req BackupRequest) (*BackupResult, error) {
	f.backupCalls.Add(1)
	return &BackupResult{BackupID: "bk-" + req.OperationID, SizeBytes: 1024}, nil
}

func newMockCloudServer(heartbeatCount *atomic.Int32, tunnelDone chan<- error) *httptest.Server {
	upgrader := websocket.Upgrader{CheckOrigin: func(*http.Request) bool { return true }}
	return httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch {
		case r.Method == http.MethodPost && r.URL.Path == "/apis/iam.gamepanel.io/v1/deviceauthorizations":
			_ = json.NewEncoder(w).Encode(map[string]any{
				"metadata": map[string]string{"name": "devcode-123"},
				"scope":    DeviceAuthScopeEdgeNode, "userCode": "ABCD-1234", "status": DeviceAuthStatusPending,
			})
		case r.Method == http.MethodGet && r.URL.Path == "/apis/iam.gamepanel.io/v1/deviceauthorizations/devcode-123":
			_ = json.NewEncoder(w).Encode(map[string]any{
				"metadata": map[string]string{"name": "devcode-123"}, "status": DeviceAuthStatusApproved,
				"tenant": "alice", "session": map[string]any{"token": "edge-tok", "kind": "EdgeNode"},
			})
		case r.Method == http.MethodPut && r.URL.Path == "/apis/core.gamepanel.io/v1/tenants/alice/edgenodes/my-pc/status":
			heartbeatCount.Add(1)
			w.WriteHeader(http.StatusOK)
		case r.Method == http.MethodGet && r.URL.Path == "/apis/core.gamepanel.io/v1/tenants/alice/edgenodes/my-pc/tunnel":
			tunnelDone <- runDuplicateBackupExchange(upgrader, w, r)
		default:
			http.NotFound(w, r)
		}
	}))
}

func runDuplicateBackupExchange(upgrader websocket.Upgrader, w http.ResponseWriter, r *http.Request) error {
	conn, err := upgrader.Upgrade(w, r, nil)
	if err != nil {
		return err
	}
	defer conn.Close()
	payload, _ := json.Marshal(BackupRequest{InstanceName: "room-1", OperationID: "op-99"})
	for _, reqID := range []string{"req-1", "req-2"} {
		if err = conn.WriteJSON(TunnelRequest{
			RequestID: reqID, Command: TunnelCommandBackup, OperationID: "op-99", Payload: payload,
		}); err != nil {
			return err
		}
		var resp TunnelResponse
		if err = conn.ReadJSON(&resp); err != nil {
			return err
		}
		if !resp.OK || resp.RequestID != reqID {
			return context.DeadlineExceeded
		}
	}
	return nil
}

func TestCloudbridgeDeviceAuthAndTunnelIdempotency(t *testing.T) {
	var heartbeatCount atomic.Int32
	tunnelDone := make(chan error, 1)
	srv := newMockCloudServer(&heartbeatCount, tunnelDone)
	defer srv.Close()

	client := NewClient(srv.URL)
	created, err := client.CreateDeviceAuthorization(t.Context(), DeviceAuthorizationRequest{Scope: DeviceAuthScopeEdgeNode})
	if err != nil || created.Metadata.Name != "devcode-123" {
		t.Fatalf("CreateDeviceAuthorization failed: %+v, err=%v", created, err)
	}
	polled, err := client.GetDeviceAuthorization(t.Context(), created.Metadata.Name)
	if err != nil || polled.Session == nil || polled.Session.Token != "edge-tok" {
		t.Fatalf("GetDeviceAuthorization failed: %+v, err=%v", polled, err)
	}

	rt := &fakeRuntime{}
	ctx, cancel := context.WithCancel(t.Context())
	defer cancel()
	go func() {
		_ = client.RunEdgeAgent(ctx, EdgeAgentConfig{
			Tenant: "alice", EdgeNodeName: "my-pc", EdgeToken: polled.Session.Token,
			HeartbeatInterval: 40 * time.Millisecond,
			Capabilities:      func() EdgeCapabilities { return EdgeCapabilities{AllowRemoteControl: true} },
		}, rt)
	}()

	select {
	case err = <-tunnelDone:
		if err != nil {
			t.Fatalf("tunnel exchange failed: %v", err)
		}
	case <-time.After(3 * time.Second):
		t.Fatal("timed out waiting for reverse tunnel")
	}
	cancel()
	if rt.backupCalls.Load() != 1 {
		t.Fatalf("expected backup OperationID deduplication (1 call), got %d", rt.backupCalls.Load())
	}
	if heartbeatCount.Load() == 0 {
		t.Fatal("expected at least one heartbeat status report")
	}
}

func TestDispatchTunnelCommandInflightDedup(t *testing.T) {
	ops := newOperationCache()
	started := make(chan struct{}, 2)
	release := make(chan struct{})
	var runs atomic.Int32

	req1 := TunnelRequest{RequestID: "req-a", Command: TunnelCommandBackup, OperationID: "op-concurrent"}
	req2 := TunnelRequest{RequestID: "req-b", Command: TunnelCommandBackup, OperationID: "op-concurrent"}
	resCh := make(chan TunnelResponse, 2)
	run := func(req TunnelRequest) {
		resCh <- ops.do(t.Context(), req, func() TunnelResponse {
			runs.Add(1)
			started <- struct{}{}
			<-release
			return TunnelResponse{RequestID: req.RequestID, OK: true}
		})
	}
	go run(req1)
	<-started
	go run(req2)
	time.Sleep(20 * time.Millisecond)
	close(release)

	r1, r2 := <-resCh, <-resCh
	if runs.Load() != 1 {
		t.Fatalf("expected concurrent OperationID to run once, got %d", runs.Load())
	}
	if !r1.OK || !r2.OK || r1.RequestID == r2.RequestID {
		t.Fatalf("expected distinct RequestIDs with OK=true, got %+v and %+v", r1, r2)
	}
}
