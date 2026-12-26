package release

import (
	"errors"
	"net/http"
	"net/http/httptest"
	"testing"

	corev1 "github.com/smartcat999/game-panel-cloud/pkg/apis/core/v1"
	"github.com/smartcat999/game-panel-cloud/pkg/config"
	"github.com/smartcat999/game-panel-cloud/pkg/infra/db"
)

func TestOperatorUpdateDetection(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		_, _ = w.Write([]byte(`{
			"version":"2.3.1",
			"title":"创意工坊免 Key 浏览",
			"highlights":["新增版本检查","修复帕鲁存档同步"],
			"upgradeCommand":"curl -fsSL https://gamepanel.site/install.sh | bash",
			"changelogUrl":"https://gamepanel.site/changelog#lite-v2.3.1",
			"recent":[{"version":"2.3.1","date":"2026-12-26","title":"创意工坊免 Key 浏览"},{"version":"2.3.0","date":"2026-12-26","title":"3 容器重构"}]
		}`))
	}))
	defer srv.Close()

	cfg := config.NewServerConfig()
	cfg.AppVersion = "2.2.1"
	cfg.UpdateManifestURL = srv.URL
	op := NewOperator(cfg).(*operator)
	op.httpClient = srv.Client()

	rel, err := op.Get(t.Context(), corev1.DefaultReleaseName, false)
	if err != nil {
		t.Fatalf("Get failed: %v", err)
	}
	if rel.Kind != corev1.KindRelease || !rel.HasUpdate || rel.LatestVersion != "2.3.1" || len(rel.Recent) != 2 {
		t.Fatalf("unexpected release: %+v", rel)
	}
}

func TestOperatorRejectsUnknownName(t *testing.T) {
	op := NewOperator(config.NewServerConfig())
	if _, err := op.Get(t.Context(), "other", false); !errors.Is(err, db.ErrNotFound) {
		t.Fatalf("expected ErrNotFound, got %v", err)
	}
}

func TestOperatorOfflineFallback(t *testing.T) {
	cfg := config.NewServerConfig()
	cfg.AppVersion = "2.2.1"
	cfg.DisableUpdateCheck = true
	op := NewOperator(cfg)

	rel, err := op.Get(t.Context(), corev1.DefaultReleaseName, false)
	if err != nil {
		t.Fatalf("Get failed: %v", err)
	}
	if rel.HasUpdate || rel.CurrentVersion != "2.2.1" || rel.LatestVersion != "2.2.1" {
		t.Fatalf("unexpected offline release: %+v", rel)
	}
}
