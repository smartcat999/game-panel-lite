package setting

import (
	"context"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	corev1 "github.com/smartcat999/game-panel-cloud/pkg/apis/core/v1"
)

func TestSecretEncryptDecryptAndMask(t *testing.T) {
	enc, err := encryptSecret("super-secret-key-9999", "master-key-12345678")
	if err != nil {
		t.Fatalf("encrypt failed: %v", err)
	}
	if !strings.HasPrefix(enc, secretCipherPrefix) || strings.Contains(enc, "super-secret") {
		t.Fatalf("expected prefixed ciphertext, got %q", enc)
	}
	dec, err := decryptSecret(enc, "master-key-12345678")
	if err != nil || dec != "super-secret-key-9999" {
		t.Fatalf("decrypt mismatch: got %q err=%v", dec, err)
	}
	if _, err := decryptSecret(enc, "wrong-master-key-9999"); err == nil {
		t.Fatalf("expected decrypt failure with wrong master key")
	}
	if got := maskSecretHint("super-secret-key-9999"); got != "****9999" {
		t.Fatalf("unexpected secret hint: %q", got)
	}
	if got := maskSecretHint("abc"); got != "****" {
		t.Fatalf("unexpected short secret hint: %q", got)
	}
}

func TestObservabilityProbeChecks(t *testing.T) {
	promSrv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/-/ready" {
			w.WriteHeader(http.StatusOK)
			return
		}
		w.WriteHeader(http.StatusNotFound)
	}))
	defer promSrv.Close()

	badSrv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		w.WriteHeader(http.StatusServiceUnavailable)
	}))
	defer badSrv.Close()

	op := &operator{httpClient: promSrv.Client()}
	okRes := op.testObservability(context.Background(), &corev1.ObservabilitySetting{
		PrometheusURL: promSrv.URL,
	})
	if !okRes.OK || len(okRes.Checks) != 1 || !okRes.Checks[0].OK {
		t.Fatalf("expected healthy observability probe, got %+v", okRes)
	}
	failRes := op.testObservability(context.Background(), &corev1.ObservabilitySetting{
		PrometheusURL:   promSrv.URL,
		VictoriaLogsURL: badSrv.URL,
	})
	if failRes.OK || len(failRes.Checks) != 2 || failRes.Checks[1].OK {
		t.Fatalf("expected failing victoriaLogs probe, got %+v", failRes)
	}
}

func TestRegistryProbeChecks(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/apis/registry.gamepanel.io/v1/info" {
			w.WriteHeader(http.StatusNotFound)
			return
		}
		authed := r.Header.Get("Authorization") == "Bearer gpr_valid"
		w.Header().Set("Content-Type", "application/json")
		if authed {
			_, _ = w.Write([]byte(`{"version":"2.2.1","authRequired":true,"callerAuthenticated":true,"callerPullThrough":true,"repositoryCount":12,"artifactCount":34}`))
			return
		}
		_, _ = w.Write([]byte(`{"version":"2.2.1","authRequired":true,"callerAuthenticated":false,"callerPullThrough":false}`))
	}))
	defer srv.Close()

	op := &operator{httpClient: srv.Client()}
	anonRes := op.testRegistry(context.Background(), &corev1.RegistrySetting{
		Mode:     corev1.RegistryModeExternal,
		AuthMode: corev1.RegistryAuthModeNone,
		Endpoint: srv.URL,
	})
	if anonRes.OK {
		t.Fatalf("expected anonymous probe rejected when authRequired=true, got %+v", anonRes)
	}

	tokRes := op.testRegistry(context.Background(), &corev1.RegistrySetting{
		Mode:     corev1.RegistryModeExternal,
		AuthMode: corev1.RegistryAuthModeToken,
		Endpoint: srv.URL,
		Token:    "gpr_valid",
	})
	if !tokRes.OK || !strings.Contains(tokRes.Message, "12 个仓库") {
		t.Fatalf("expected valid token probe success, got %+v", tokRes)
	}
}
