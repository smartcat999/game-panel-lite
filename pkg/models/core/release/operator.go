package release

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"strings"
	"sync"
	"time"

	corev1 "github.com/smartcat999/game-panel-cloud/pkg/apis/core/v1"
	metav1 "github.com/smartcat999/game-panel-cloud/pkg/apis/meta/v1"
	"github.com/smartcat999/game-panel-cloud/pkg/config"
	"github.com/smartcat999/game-panel-cloud/pkg/infra/db"
)

const (
	defaultChangelogURL = "https://gamepanel.site/changelog"
	releaseCacheTTL     = 6 * time.Hour
	releaseFetchTimeout = 5 * time.Second
)

// Operator resolves running and latest upstream GamePanel Lite release metadata.
type Operator interface {
	Get(ctx context.Context, name string, forceRefresh bool) (*corev1.Release, error)
}

type manifestPayload struct {
	Version        string               `json:"version"`
	Title          string               `json:"title"`
	Summary        string               `json:"summary"`
	Highlights     []string             `json:"highlights"`
	ReleaseNotes   string               `json:"releaseNotes"`
	UpgradeCommand string               `json:"upgradeCommand"`
	ChangelogURL   string               `json:"changelogUrl"`
	PublishedAt    string               `json:"publishedAt"`
	Recent         []corev1.ReleaseNote `json:"recent"`
}

type operator struct {
	currentVersion string
	manifestURL    string
	disabled       bool
	httpClient     *http.Client

	mu        sync.Mutex
	cached    *corev1.Release
	expiresAt time.Time
}

// NewOperator creates a release metadata operator backed by ServerConfig.
func NewOperator(cfg *config.ServerConfig) Operator {
	if cfg == nil {
		cfg = &config.Get().Server
	}
	return &operator{
		currentVersion: normalizeVersion(cfg.AppVersion),
		manifestURL:    strings.TrimSpace(cfg.UpdateManifestURL),
		disabled:       cfg.DisableUpdateCheck,
		httpClient:     &http.Client{Timeout: releaseFetchTimeout},
	}
}

func (o *operator) Get(ctx context.Context, name string, forceRefresh bool) (*corev1.Release, error) {
	if strings.TrimSpace(name) != corev1.DefaultReleaseName {
		return nil, fmt.Errorf("%w: release %q", db.ErrNotFound, name)
	}
	base := o.baseRelease()
	if o.disabled || o.manifestURL == "" {
		return base, nil
	}

	o.mu.Lock()
	if !forceRefresh && o.cached != nil && time.Now().Before(o.expiresAt) {
		cp := *o.cached
		o.mu.Unlock()
		return &cp, nil
	}
	o.mu.Unlock()

	fetched, err := o.fetch(ctx)
	if err != nil {
		return base, nil
	}
	o.mu.Lock()
	o.cached = fetched
	o.expiresAt = time.Now().Add(releaseCacheTTL)
	cp := *fetched
	o.mu.Unlock()
	return &cp, nil
}

func (o *operator) baseRelease() *corev1.Release {
	return &corev1.Release{
		TypeMeta:       metav1.TypeMeta{APIVersion: corev1.GroupVersion, Kind: corev1.KindRelease},
		Metadata:       metav1.ObjectMeta{Name: corev1.DefaultReleaseName},
		CurrentVersion: o.currentVersion,
		LatestVersion:  o.currentVersion,
		ChangelogURL:   defaultChangelogURL,
	}
}

func (o *operator) fetch(ctx context.Context) (*corev1.Release, error) {
	reqCtx, cancel := context.WithTimeout(ctx, releaseFetchTimeout)
	defer cancel()
	req, err := http.NewRequestWithContext(reqCtx, http.MethodGet, o.manifestURL, nil)
	if err != nil {
		return nil, err
	}
	req.Header.Set("Accept", "application/json")
	req.Header.Set("User-Agent", "GamePanel-Lite/"+o.currentVersion)

	resp, err := o.httpClient.Do(req)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return nil, io.EOF
	}
	raw, err := io.ReadAll(io.LimitReader(resp.Body, 512<<10))
	if err != nil {
		return nil, err
	}
	var m manifestPayload
	if err := json.Unmarshal(raw, &m); err != nil {
		return nil, err
	}
	return o.buildRelease(m), nil
}

func (o *operator) buildRelease(m manifestPayload) *corev1.Release {
	latest := normalizeVersion(m.Version)
	if latest == "" {
		latest = o.currentVersion
	}
	changelog := strings.TrimSpace(m.ChangelogURL)
	if changelog == "" {
		changelog = defaultChangelogURL
	}
	return &corev1.Release{
		TypeMeta:       metav1.TypeMeta{APIVersion: corev1.GroupVersion, Kind: corev1.KindRelease},
		Metadata:       metav1.ObjectMeta{Name: corev1.DefaultReleaseName},
		CurrentVersion: o.currentVersion,
		LatestVersion:  latest,
		HasUpdate:      corev1.CompareSemanticSegmentsDesc(latest, o.currentVersion) < 0,
		Title:          strings.TrimSpace(m.Title),
		Summary:        strings.TrimSpace(m.Summary),
		Highlights:     m.Highlights,
		ReleaseNotes:   strings.TrimSpace(m.ReleaseNotes),
		UpgradeCommand: strings.TrimSpace(m.UpgradeCommand),
		ChangelogURL:   changelog,
		PublishedAt:    strings.TrimSpace(m.PublishedAt),
		Recent:         m.Recent,
	}
}

func normalizeVersion(raw string) string {
	s := strings.TrimSpace(raw)
	s = strings.TrimPrefix(strings.TrimPrefix(s, "v"), "V")
	if idx := strings.IndexAny(s, "-+"); idx > 0 {
		s = s[:idx]
	}
	return strings.TrimSpace(s)
}
