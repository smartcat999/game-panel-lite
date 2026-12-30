package release

import (
	"errors"
	"net/http"
	"net/http/httptest"
	"sync/atomic"
	"testing"
	"time"

	corev1 "github.com/smartcat999/game-panel-cloud/pkg/apis/core/v1"
	"github.com/smartcat999/game-panel-cloud/pkg/config"
	"github.com/smartcat999/game-panel-cloud/pkg/infra/db"
	"github.com/smartcat999/game-panel-cloud/pkg/infra/mail"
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

func TestOperatorStaleFallbackAndNegativeCache(t *testing.T) {
	var failUpstream atomic.Bool
	var hits atomic.Int32
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		hits.Add(1)
		if failUpstream.Load() {
			http.Error(w, "upstream down", http.StatusBadGateway)
			return
		}
		_, _ = w.Write([]byte(`{"version":"2.3.2","highlights":["h1"],"recent":[{"version":"2.3.2","highlights":["n1"]}]}`))
	}))
	defer srv.Close()

	cfg := config.NewServerConfig()
	cfg.AppVersion = "2.3.0"
	cfg.UpdateManifestURL = srv.URL
	op := NewOperator(cfg).(*operator)
	op.httpClient = srv.Client()

	first, err := op.Get(t.Context(), corev1.DefaultReleaseName, false)
	if err != nil || !first.HasUpdate || first.LatestVersion != "2.3.2" {
		t.Fatalf("expected initial fetch success, got %+v, err=%v", first, err)
	}
	first.Highlights[0] = "mutated"

	// Expire cache and simulate upstream outage: should fall back to stale cache and avoid hammering upstream
	failUpstream.Store(true)
	op.mu.Lock()
	op.cacheEntryLocked(mail.LocaleZH).expiresAt = time.Now().Add(-time.Minute)
	op.mu.Unlock()

	stale, err := op.Get(t.Context(), corev1.DefaultReleaseName, false)
	if err != nil || stale.LatestVersion != "2.3.2" || stale.Highlights[0] != "h1" {
		t.Fatalf("expected cloned stale fallback, got %+v, err=%v", stale, err)
	}
	beforeSecond := hits.Load()
	if _, err := op.Get(t.Context(), corev1.DefaultReleaseName, false); err != nil {
		t.Fatalf("unexpected error on negative-cached call: %v", err)
	}
	if hits.Load() != beforeSecond {
		t.Fatalf("expected negative cache to skip upstream retry, hits=%d -> %d", beforeSecond, hits.Load())
	}
}

func TestOperatorLocaleSeparation(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Query().Get("lang") == "en" {
			_, _ = w.Write([]byte(`{"version":"2.3.21","title":"English Release","changelogUrl":"https://gamepanel.site/en/changelog#lite-v2.3.21"}`))
			return
		}
		_, _ = w.Write([]byte(`{"version":"2.3.21","title":"中文发布","changelogUrl":"https://gamepanel.site/changelog#lite-v2.3.21"}`))
	}))
	defer srv.Close()

	cfg := config.NewServerConfig()
	cfg.AppVersion = "2.3.20"
	cfg.UpdateManifestURL = srv.URL
	op := NewOperator(cfg).(*operator)
	op.httpClient = srv.Client()

	zhRel, err := op.Get(mail.WithLocale(t.Context(), mail.LocaleZH), corev1.DefaultReleaseName, false)
	if err != nil || zhRel.Title != "中文发布" {
		t.Fatalf("expected zh release, got %+v err=%v", zhRel, err)
	}
	enRel, err := op.Get(mail.WithLocale(t.Context(), mail.LocaleEN), corev1.DefaultReleaseName, false)
	if err != nil || enRel.Title != "English Release" || enRel.ChangelogURL != "https://gamepanel.site/en/changelog#lite-v2.3.21" {
		t.Fatalf("expected en release, got %+v err=%v", enRel, err)
	}
}
