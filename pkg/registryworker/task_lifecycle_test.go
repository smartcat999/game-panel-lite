package registryworker

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	metav1 "github.com/smartcat999/game-panel-cloud/pkg/apis/meta/v1"
	registryv1 "github.com/smartcat999/game-panel-cloud/pkg/apis/registry/v1"
	"github.com/smartcat999/game-panel-cloud/pkg/client"
	"github.com/smartcat999/game-panel-cloud/pkg/config"
	"github.com/smartcat999/game-panel-cloud/pkg/registryworker/driver"
)

type taskTestState struct {
	mu           sync.Mutex
	cancelNow    atomic.Bool
	taskPhase    registryv1.TaskPhase
	artPhase     registryv1.ArtifactPhase
	artDetail    string
	taskLogs     []string
	logCompleted bool
}

func TestWorkerCancelsMidSyncOnTaskCancel(t *testing.T) {
	st := &taskTestState{}
	srv := newTaskLifecycleServer(t, st, true)
	defer srv.Close()

	cli, err := client.New(&config.ClientConfig{ServerURL: srv.URL, Token: "t", Timeout: 5 * time.Second})
	if err != nil {
		t.Fatal(err)
	}
	exec := &abortingSteamExec{onStart: func(_ string) { st.cancelNow.Store(true) }}
	cfg := &config.Config{Registry: config.RegistryConfig{WorkerWorkDir: t.TempDir(), WorkerConcurrency: 1}}
	w := New(cfg, cli, WithWorkerID("w-cancel"), WithSteamExecutor(exec))
	w.cancelPoll = 20 * time.Millisecond

	if processed, syncErr := w.SyncOnce(context.Background()); syncErr != nil || processed != 1 {
		t.Fatalf("expected SyncOnce processed=1 err=nil, got %d %v", processed, syncErr)
	}
	if !errors.Is(exec.cause, driver.ErrTaskCancelled) {
		t.Fatalf("expected ErrTaskCancelled cause, got %v", exec.cause)
	}
	st.mu.Lock()
	defer st.mu.Unlock()
	if st.taskPhase != registryv1.TaskPhaseCancelled || st.artPhase != registryv1.ArtifactPhaseCancelled {
		t.Fatalf("expected Cancelled phases, got task=%q art=%q", st.taskPhase, st.artPhase)
	}
	if !st.logCompleted || !strings.Contains(strings.Join(st.taskLogs, "\n"), "[CANCELLED]") {
		t.Fatalf("expected flushed [CANCELLED] task log, completed=%v logs=%v", st.logCompleted, st.taskLogs)
	}
}

func TestWorkerFlushesFailureLogsAfterSyncCtxCancel(t *testing.T) {
	st := &taskTestState{}
	srv := newTaskLifecycleServer(t, st, false)
	defer srv.Close()

	cli, err := client.New(&config.ClientConfig{ServerURL: srv.URL, Token: "t", Timeout: 5 * time.Second})
	if err != nil {
		t.Fatal(err)
	}
	cfg := &config.Config{Registry: config.RegistryConfig{WorkerWorkDir: t.TempDir(), WorkerConcurrency: 1}}
	w := New(cfg, cli, WithWorkerID("w-fail"))
	if _, syncErr := w.SyncOnce(context.Background()); syncErr != nil {
		t.Fatalf("SyncOnce err=%v", syncErr)
	}
	st.mu.Lock()
	defer st.mu.Unlock()
	if st.taskPhase != registryv1.TaskPhaseFailed || st.artPhase != registryv1.ArtifactPhaseFailed {
		t.Fatalf("expected Failed phases, got task=%q art=%q", st.taskPhase, st.artPhase)
	}
	if !st.logCompleted || !strings.Contains(strings.Join(st.taskLogs, "\n"), "[ERROR]") {
		t.Fatalf("expected flushed [ERROR] log after abortSync, completed=%v logs=%v", st.logCompleted, st.taskLogs)
	}
	if !strings.Contains(st.artDetail, "HTTP 404") {
		t.Fatalf("expected full raw error detail preserved, got %q", st.artDetail)
	}
}

func newTaskLifecycleServer(t *testing.T, st *taskTestState, steamMode bool) *httptest.Server {
	t.Helper()
	var srvURL string
	srv := httptest.NewServer(http.HandlerFunc(func(rw http.ResponseWriter, req *http.Request) {
		rw.Header().Set("Content-Type", "application/json")
		handleTaskTestRoute(rw, req, st, steamMode, srvURL)
	}))
	srvURL = srv.URL
	return srv
}

func handleTaskTestRoute(rw http.ResponseWriter, req *http.Request, st *taskTestState, steamMode bool, srvURL string) {
	const artName = "repo.pkg.v1"
	const taskName = "tsk-test-1"
	art := makeTestSyncArtifact(artName, taskName, steamMode, srvURL)
	switch {
	case req.URL.Path == "/dl/missing.zip":
		rw.WriteHeader(http.StatusNotFound)
	case req.Method == http.MethodGet && req.URL.Path == "/apis/registry.gamepanel.io/v1/artifacts":
		if strings.Contains(req.URL.RawQuery, "Pending") {
			_ = json.NewEncoder(rw).Encode(metav1.List[registryv1.Artifact]{Items: []registryv1.Artifact{art}})
			return
		}
		_ = json.NewEncoder(rw).Encode(metav1.List[registryv1.Artifact]{})
	case req.Method == http.MethodGet && req.URL.Path == "/apis/registry.gamepanel.io/v1/artifacts/"+artName:
		art.Metadata.Annotations = map[string]string{registryv1.AnnotationSyncClaimedBy: workerIDForTest(steamMode)}
		_ = json.NewEncoder(rw).Encode(art)
	case req.Method == http.MethodPut && req.URL.Path == "/apis/registry.gamepanel.io/v1/artifacts/"+artName:
		var in registryv1.Artifact
		_ = json.NewDecoder(req.Body).Decode(&in)
		_ = json.NewEncoder(rw).Encode(in)
	case req.Method == http.MethodPut && req.URL.Path == "/apis/registry.gamepanel.io/v1/artifacts/"+artName+"/status":
		var in registryv1.Artifact
		_ = json.NewDecoder(req.Body).Decode(&in)
		st.mu.Lock()
		st.artPhase = in.Status.Phase
		st.artDetail = in.Status.ErrorDetail
		st.mu.Unlock()
		_ = json.NewEncoder(rw).Encode(in)
	default:
		handleTaskSubRoutes(rw, req, st, steamMode, taskName, artName)
	}
}

func handleTaskSubRoutes(rw http.ResponseWriter, req *http.Request, st *taskTestState, steamMode bool, taskName, artName string) {
	switch {
	case req.Method == http.MethodGet && req.URL.Path == "/apis/registry.gamepanel.io/v1/tasks/"+taskName:
		taskObj := registryv1.Task{
			Metadata: metav1.ObjectMeta{Name: taskName, StatusVersion: "1"},
			Spec:     registryv1.TaskSpec{Kind: registryv1.TaskKindArtifactSync, State: registryv1.TaskStateActive, TargetRef: registryv1.TaskTargetRef{Kind: registryv1.KindArtifact, Name: artName}},
			Status:   registryv1.TaskStatus{Phase: registryv1.TaskPhaseRunning},
		}
		if st.cancelNow.Load() {
			taskObj.Spec.State = registryv1.TaskStateCancelled
			taskObj.Status.Phase = registryv1.TaskPhaseCancelling
		}
		_ = json.NewEncoder(rw).Encode(taskObj)
	case req.Method == http.MethodPut && req.URL.Path == "/apis/registry.gamepanel.io/v1/tasks/"+taskName+"/status":
		var in registryv1.Task
		_ = json.NewDecoder(req.Body).Decode(&in)
		st.mu.Lock()
		st.taskPhase = in.Status.Phase
		st.mu.Unlock()
		_ = json.NewEncoder(rw).Encode(in)
	case req.Method == http.MethodPost && req.URL.Path == "/apis/registry.gamepanel.io/v1/tasks/"+taskName+"/log":
		var chunk registryv1.TaskLogChunk
		_ = json.NewDecoder(req.Body).Decode(&chunk)
		st.mu.Lock()
		st.taskLogs = append(st.taskLogs, chunk.Lines...)
		if chunk.Action == registryv1.ArtifactLogActionComplete {
			st.logCompleted = true
		}
		st.mu.Unlock()
		rw.WriteHeader(http.StatusNoContent)
	case req.Method == http.MethodGet && req.URL.Path == "/apis/registry.gamepanel.io/v1/repositories/repo":
		mode := registryv1.RepositoryModeProxy
		upName := "up-http"
		if steamMode {
			upName = "up-steam"
		}
		_ = json.NewEncoder(rw).Encode(registryv1.Repository{
			Metadata: metav1.ObjectMeta{Name: "repo"},
			Spec:     registryv1.RepositorySpec{Mode: mode, Format: registryv1.FormatServerPackage, UpstreamName: upName},
		})
	case req.Method == http.MethodGet && strings.HasPrefix(req.URL.Path, "/apis/registry.gamepanel.io/v1/upstreams/"):
		up := registryv1.Upstream{Metadata: metav1.ObjectMeta{Name: "up-http"}, Provider: registryv1.UpstreamProviderHTTP}
		if steamMode {
			up = registryv1.Upstream{Metadata: metav1.ObjectMeta{Name: "up-steam"}, Provider: registryv1.UpstreamProviderSteam, SteamAppID: 730}
		}
		_ = json.NewEncoder(rw).Encode(up)
	default:
		rw.WriteHeader(http.StatusNotFound)
	}
}

func makeTestSyncArtifact(artName, taskName string, steamMode bool, srvURL string) registryv1.Artifact {
	src := srvURL + "/dl/missing.zip"
	if steamMode {
		src = "steamcmd://730"
	}
	return registryv1.Artifact{
		Metadata: metav1.ObjectMeta{Name: artName, ResourceVersion: "1", StatusVersion: "1"},
		Spec:     registryv1.ArtifactSpec{Repository: "repo", Package: "pkg", Version: "v1", SourceURL: src},
		Status:   registryv1.ArtifactStatus{Phase: registryv1.ArtifactPhasePending, ActiveTaskID: taskName, LatestTaskID: taskName},
	}
}

func workerIDForTest(steamMode bool) string {
	if steamMode {
		return "w-cancel"
	}
	return "w-fail"
}
