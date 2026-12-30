package release

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"strings"
	"sync"
	"time"

	corev1 "github.com/smartcat999/game-panel-cloud/pkg/apis/core/v1"
	metav1 "github.com/smartcat999/game-panel-cloud/pkg/apis/meta/v1"
	"github.com/smartcat999/game-panel-cloud/pkg/config"
	"github.com/smartcat999/game-panel-cloud/pkg/infra/db"
	"github.com/smartcat999/game-panel-cloud/pkg/infra/mail"
)

const (
	defaultChangelogURL     = "https://gamepanel.site/changelog"
	defaultChangelogURLEn   = "https://gamepanel.site/en/changelog"
	releaseCacheTTL         = 6 * time.Hour
	releaseNegativeCacheTTL = 2 * time.Minute
	releaseFetchTimeout     = 5 * time.Second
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

type releaseCacheEntry struct {
	cached      *corev1.Release
	expiresAt   time.Time
	nextRetryAt time.Time
}

type operator struct {
	currentVersion string
	manifestURL    string
	disabled       bool
	httpClient     *http.Client

	mu      sync.Mutex
	entries map[string]*releaseCacheEntry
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
		entries:        make(map[string]*releaseCacheEntry),
	}
}

func (o *operator) cacheEntryLocked(locale string) *releaseCacheEntry {
	if o.entries == nil {
		o.entries = make(map[string]*releaseCacheEntry)
	}
	entry, ok := o.entries[locale]
	if !ok {
		entry = &releaseCacheEntry{}
		o.entries[locale] = entry
	}
	return entry
}

func (o *operator) Get(ctx context.Context, name string, forceRefresh bool) (*corev1.Release, error) {
	if strings.TrimSpace(name) != corev1.DefaultReleaseName {
		return nil, fmt.Errorf("%w: release %q", db.ErrNotFound, name)
	}
	locale := mail.LocaleFromContext(ctx)
	base := o.baseRelease(locale)
	if o.disabled || o.manifestURL == "" {
		return base, nil
	}
	if cached := o.readCache(locale, forceRefresh, base); cached != nil {
		return cached, nil
	}

	fetched, err := o.fetch(ctx, locale)
	if err != nil {
		return o.recordFetchError(locale, forceRefresh, base), nil
	}
	return o.storeCache(locale, fetched), nil
}

func (o *operator) readCache(locale string, forceRefresh bool, base *corev1.Release) *corev1.Release {
	if forceRefresh {
		return nil
	}
	o.mu.Lock()
	defer o.mu.Unlock()
	entry := o.cacheEntryLocked(locale)
	now := time.Now()
	if entry.cached != nil && now.Before(entry.expiresAt) {
		return cloneRelease(entry.cached)
	}
	if now.Before(entry.nextRetryAt) {
		if entry.cached != nil {
			return cloneRelease(entry.cached)
		}
		return base
	}
	return nil
}

func (o *operator) recordFetchError(locale string, forceRefresh bool, base *corev1.Release) *corev1.Release {
	o.mu.Lock()
	defer o.mu.Unlock()
	entry := o.cacheEntryLocked(locale)
	entry.nextRetryAt = time.Now().Add(releaseNegativeCacheTTL)
	if !forceRefresh && entry.cached != nil {
		return cloneRelease(entry.cached)
	}
	return base
}

func (o *operator) storeCache(locale string, fetched *corev1.Release) *corev1.Release {
	o.mu.Lock()
	defer o.mu.Unlock()
	entry := o.cacheEntryLocked(locale)
	entry.cached = fetched
	entry.expiresAt = time.Now().Add(releaseCacheTTL)
	entry.nextRetryAt = time.Time{}
	return cloneRelease(fetched)
}

func cloneRelease(src *corev1.Release) *corev1.Release {
	cp := *src
	if src.Highlights != nil {
		cp.Highlights = append([]string(nil), src.Highlights...)
	}
	if src.Recent != nil {
		cp.Recent = make([]corev1.ReleaseNote, len(src.Recent))
		for i, note := range src.Recent {
			if note.Highlights != nil {
				note.Highlights = append([]string(nil), note.Highlights...)
			}
			cp.Recent[i] = note
		}
	}
	return &cp
}

func defaultChangelogURLForLocale(locale string) string {
	if locale == mail.LocaleEN {
		return defaultChangelogURLEn
	}
	return defaultChangelogURL
}

func appendLangQuery(rawURL, locale string) string {
	parsed, err := url.Parse(rawURL)
	if err != nil {
		return rawURL
	}
	q := parsed.Query()
	if q.Get("lang") == "" && q.Get("locale") == "" {
		q.Set("lang", locale)
		parsed.RawQuery = q.Encode()
	}
	return parsed.String()
}

func (o *operator) baseRelease(locale string) *corev1.Release {
	return &corev1.Release{
		TypeMeta:       metav1.TypeMeta{APIVersion: corev1.GroupVersion, Kind: corev1.KindRelease},
		Metadata:       metav1.ObjectMeta{Name: corev1.DefaultReleaseName},
		CurrentVersion: o.currentVersion,
		LatestVersion:  o.currentVersion,
		ChangelogURL:   defaultChangelogURLForLocale(locale),
	}
}

func (o *operator) fetch(ctx context.Context, locale string) (*corev1.Release, error) {
	reqCtx, cancel := context.WithTimeout(ctx, releaseFetchTimeout)
	defer cancel()
	req, err := http.NewRequestWithContext(reqCtx, http.MethodGet, appendLangQuery(o.manifestURL, locale), nil)
	if err != nil {
		return nil, err
	}
	req.Header.Set("Accept", "application/json")
	if locale == mail.LocaleEN {
		req.Header.Set("Accept-Language", "en")
	} else {
		req.Header.Set("Accept-Language", "zh-CN")
	}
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
	return o.buildRelease(m, locale), nil
}

func (o *operator) buildRelease(m manifestPayload, locale string) *corev1.Release {
	latest := normalizeVersion(m.Version)
	if latest == "" {
		latest = o.currentVersion
	}
	changelog := strings.TrimSpace(m.ChangelogURL)
	if changelog == "" {
		changelog = defaultChangelogURLForLocale(locale)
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
