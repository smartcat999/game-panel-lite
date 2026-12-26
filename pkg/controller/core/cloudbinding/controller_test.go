package cloudbinding

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	corev1 "github.com/smartcat999/game-panel-cloud/pkg/apis/core/v1"
	metav1 "github.com/smartcat999/game-panel-cloud/pkg/apis/meta/v1"
	"github.com/smartcat999/game-panel-cloud/pkg/cloudbridge"
	"github.com/smartcat999/game-panel-cloud/pkg/infra/db"
	"github.com/smartcat999/game-panel-cloud/pkg/infra/mq"
	"github.com/smartcat999/game-panel-cloud/pkg/repo"
	cbrepo "github.com/smartcat999/game-panel-cloud/pkg/repo/core/cloudbinding"
)

type memBindingStore struct {
	mu    sync.Mutex
	items map[string]*corev1.CloudBinding
	creds map[string]cbrepo.Credentials
}

func newMemBindingStore(initial ...*corev1.CloudBinding) *memBindingStore {
	s := &memBindingStore{
		items: make(map[string]*corev1.CloudBinding),
		creds: make(map[string]cbrepo.Credentials),
	}
	for _, b := range initial {
		cp := *b
		s.items[b.Metadata.Name] = &cp
	}
	return s
}

func (s *memBindingStore) List(_ context.Context, _ db.ListOptions) (*metav1.List[*corev1.CloudBinding], error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	out := make([]*corev1.CloudBinding, 0, len(s.items))
	for _, b := range s.items {
		cp := *b
		out = append(out, &cp)
	}
	return &metav1.List[*corev1.CloudBinding]{Items: out}, nil
}

func (s *memBindingStore) Get(_ context.Context, name string) (*corev1.CloudBinding, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	b, ok := s.items[name]
	if !ok {
		return nil, db.ErrNotFound
	}
	cp := *b
	return &cp, nil
}

func (s *memBindingStore) UpdateStatus(ctx context.Context, in *corev1.CloudBinding) (*corev1.CloudBinding, error) {
	if err := ctx.Err(); err != nil {
		return nil, err
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	cur, ok := s.items[in.Metadata.Name]
	if !ok {
		return nil, db.ErrNotFound
	}
	cp := *cur
	cp.Status = in.Status
	s.items[in.Metadata.Name] = &cp
	ret := cp
	return &ret, nil
}

func (s *memBindingStore) SaveCredentials(ctx context.Context, uid, _ string, creds cbrepo.Credentials) error {
	if err := ctx.Err(); err != nil {
		return err
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	s.creds[uid] = creds
	return nil
}

func (s *memBindingStore) LoadCredentials(ctx context.Context, uid, _ string) (cbrepo.Credentials, error) {
	if err := ctx.Err(); err != nil {
		return cbrepo.Credentials{}, err
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.creds[uid], nil
}

type noopEdgeRuntime struct{}

func (noopEdgeRuntime) ListInstances(_ context.Context) ([]cloudbridge.EdgeInstanceStatus, error) {
	return []cloudbridge.EdgeInstanceStatus{}, nil
}
func (noopEdgeRuntime) UpdateInstanceState(_ context.Context, _ string, _ cloudbridge.InstanceStateRequest) error {
	return nil
}
func (noopEdgeRuntime) Logs(_ context.Context, _ string, _ cloudbridge.LogOptions) (*cloudbridge.LogResult, error) {
	return &cloudbridge.LogResult{}, nil
}
func (noopEdgeRuntime) CreateBackup(_ context.Context, _ string, _ cloudbridge.BackupRequest) (*cloudbridge.BackupResult, error) {
	return &cloudbridge.BackupResult{}, nil
}

func waitForPhase(t *testing.T, store *memBindingStore, name string, want corev1.CloudBindingPhase) *corev1.CloudBinding {
	t.Helper()
	deadline := time.Now().Add(3 * time.Second)
	for time.Now().Before(deadline) {
		b, err := store.Get(context.Background(), name)
		if err == nil && b.Status.Phase == want {
			return b
		}
		time.Sleep(15 * time.Millisecond)
	}
	b, _ := store.Get(context.Background(), name)
	t.Fatalf("timed out waiting for phase %q, got %+v", want, b)
	return nil
}

func newMockDeviceAuthCloud(polls, heartbeats *atomic.Int32) *httptest.Server {
	return httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch {
		case r.Method == http.MethodPost && r.URL.Path == "/apis/iam.gamepanel.io/v1/deviceauthorizations":
			_ = json.NewEncoder(w).Encode(map[string]any{
				"metadata":        map[string]string{"name": "dc-lite-01"},
				"userCode":        "LITE-8899",
				"verificationUri": "/device?user_code=LITE-8899&device_code=dc-lite-01",
				"expiresAt":       time.Now().UTC().Add(5 * time.Minute),
				"status":          cloudbridge.DeviceAuthStatusPending,
			})
		case r.Method == http.MethodGet && r.URL.Path == "/apis/iam.gamepanel.io/v1/deviceauthorizations/dc-lite-01":
			if polls.Add(1) < 2 {
				_ = json.NewEncoder(w).Encode(map[string]any{"status": cloudbridge.DeviceAuthStatusPending})
				return
			}
			_ = json.NewEncoder(w).Encode(map[string]any{
				"status":       cloudbridge.DeviceAuthStatusApproved,
				"approvedBy":   "alice",
				"tenant":       "alice-ws",
				"edgeNodeName": "nas-home",
				"edgeNodeUid":  "edge-uid-1",
				"session":      map[string]any{"token": "edge-secret-tok", "user": "alice"},
			})
		case r.Method == http.MethodPut && r.URL.Path == "/apis/core.gamepanel.io/v1/tenants/alice-ws/edgenodes/nas-home/status":
			heartbeats.Add(1)
			w.WriteHeader(http.StatusOK)
		default:
			http.NotFound(w, r)
		}
	}))
}

func TestCloudBindingDeviceAuthAndHeartbeatLifecycle(t *testing.T) {
	var polls atomic.Int32
	var heartbeats atomic.Int32
	srv := newMockDeviceAuthCloud(&polls, &heartbeats)
	defer srv.Close()

	ctrl := newController()
	ctrl.pollInterval = 20 * time.Millisecond
	ctrl.heartbeatInterval = 25 * time.Millisecond
	ctrl.heartbeatThrottle = 10 * time.Millisecond
	ctrl.runtimeFactory = func(*repo.Registry, mq.Interface) cloudbridge.EdgeRuntime { return noopEdgeRuntime{} }
	defer ctrl.shutdown()

	store := newMemBindingStore(&corev1.CloudBinding{
		Metadata: metav1.ObjectMeta{Name: corev1.DefaultCloudBindingName, UID: "uid-1", Generation: 1},
		Spec:     corev1.CloudBindingSpec{CloudURL: srv.URL, DeviceName: "nas-home", AllowLobby: true},
		Status:   corev1.CloudBindingStatus{Phase: corev1.CloudBindingPhasePending},
	})
	ev := mq.NewEvent(mq.EventCreated, corev1.GroupVersion, corev1.KindCloudBinding, "", corev1.DefaultCloudBindingName, 1, "1")
	if err := ctrl.reconcileWithStore(t.Context(), store, nil, nil, ev); err != nil {
		t.Fatalf("reconcile Pending failed: %v", err)
	}
	connected := waitForPhase(t, store, corev1.DefaultCloudBindingName, corev1.CloudBindingPhaseConnected)
	if connected.Status.Tenant != "alice-ws" || connected.Status.Username != "alice" || connected.Status.EdgeNodeName != "nas-home" {
		t.Fatalf("unexpected connected status: %+v", connected.Status)
	}
	deadline := time.Now().Add(2 * time.Second)
	for time.Now().Before(deadline) && heartbeats.Load() == 0 {
		time.Sleep(15 * time.Millisecond)
	}
	if heartbeats.Load() == 0 {
		t.Fatal("expected at least one EdgeAgent heartbeat to Cloud")
	}
	delEv := mq.NewEvent(mq.EventDeleted, corev1.GroupVersion, corev1.KindCloudBinding, "", corev1.DefaultCloudBindingName, 1, "2")
	if err := ctrl.reconcileWithStore(t.Context(), store, nil, nil, delEv); err != nil {
		t.Fatalf("reconcile Deleted failed: %v", err)
	}
}

func TestCloudBindingDeniedTransitionsDisconnected(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch {
		case r.Method == http.MethodPost && r.URL.Path == "/apis/iam.gamepanel.io/v1/deviceauthorizations":
			_ = json.NewEncoder(w).Encode(map[string]any{
				"metadata":  map[string]string{"name": "dc-deny"},
				"userCode":  "DENY-0001",
				"expiresAt": time.Now().UTC().Add(5 * time.Minute),
				"status":    cloudbridge.DeviceAuthStatusPending,
			})
		case r.Method == http.MethodGet && r.URL.Path == "/apis/iam.gamepanel.io/v1/deviceauthorizations/dc-deny":
			_ = json.NewEncoder(w).Encode(map[string]any{"status": cloudbridge.DeviceAuthStatusDenied})
		default:
			http.NotFound(w, r)
		}
	}))
	defer srv.Close()

	ctrl := newController()
	ctrl.pollInterval = 20 * time.Millisecond
	ctrl.runtimeFactory = func(*repo.Registry, mq.Interface) cloudbridge.EdgeRuntime { return noopEdgeRuntime{} }
	defer ctrl.shutdown()

	store := newMemBindingStore(&corev1.CloudBinding{
		Metadata: metav1.ObjectMeta{Name: corev1.DefaultCloudBindingName, UID: "uid-2", Generation: 1},
		Spec:     corev1.CloudBindingSpec{CloudURL: srv.URL, DeviceName: "nas-deny"},
		Status:   corev1.CloudBindingStatus{Phase: corev1.CloudBindingPhasePending},
	})
	ev := mq.NewEvent(mq.EventCreated, corev1.GroupVersion, corev1.KindCloudBinding, "", corev1.DefaultCloudBindingName, 1, "1")
	if err := ctrl.reconcileWithStore(t.Context(), store, nil, nil, ev); err != nil {
		t.Fatalf("reconcile Pending failed: %v", err)
	}
	disc := waitForPhase(t, store, corev1.DefaultCloudBindingName, corev1.CloudBindingPhaseDisconnected)
	if disc.Status.UserCode != "" || disc.Status.Message == "" {
		t.Fatalf("expected cleared userCode and reason message, got %+v", disc.Status)
	}
}

func TestCloudBindingUnreachableTransitionsDisconnected(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		w.WriteHeader(http.StatusNotFound)
	}))
	closedURL := srv.URL
	srv.Close()

	ctrl := newController()
	defer ctrl.shutdown()

	store := newMemBindingStore(&corev1.CloudBinding{
		Metadata: metav1.ObjectMeta{Name: corev1.DefaultCloudBindingName, UID: "uid-3", Generation: 1},
		Spec:     corev1.CloudBindingSpec{CloudURL: closedURL, DeviceName: "nas-bad"},
		Status:   corev1.CloudBindingStatus{Phase: corev1.CloudBindingPhasePending},
	})
	ev := mq.NewEvent(mq.EventCreated, corev1.GroupVersion, corev1.KindCloudBinding, "", corev1.DefaultCloudBindingName, 1, "1")
	if err := ctrl.reconcileWithStore(t.Context(), store, nil, nil, ev); err != nil {
		t.Fatalf("expected fail-fast transition without retry error, got %v", err)
	}
	disc, err := store.Get(t.Context(), corev1.DefaultCloudBindingName)
	if err != nil || disc.Status.Phase != corev1.CloudBindingPhaseDisconnected || disc.Status.Message == "" {
		t.Fatalf("expected Disconnected with error message, got %+v (err=%v)", disc, err)
	}
}
