package v1

import (
	"fmt"
	"strings"
	"time"

	metav1 "github.com/smartcat999/game-panel-cloud/pkg/apis/meta/v1"
)

// TokenScope defines the access level granted to a registry Access Token.
type TokenScope string

const (
	TokenScopePull  TokenScope = "pull"
	TokenScopePush  TokenScope = "push"
	TokenScopeAdmin TokenScope = "admin"

	TokenPrefix = "gpr_"

	ModeEmbedded = "embedded"
	ModeExternal = "external"

	AuthModeNone         = "none"
	AuthModeToken        = "token"
	AuthModeCloudBinding = "cloudBinding"

	AnonymousAccessDisabled    = "disabled"
	AnonymousAccessCatalogOnly = "catalogOnly"
	AnonymousAccessCacheOnly   = "cacheOnly"
	AnonymousAccessPullThrough = "pullThrough"

	PullThroughPolicyEnabled   = "enabled"
	PullThroughPolicyCacheOnly = "cacheOnly"
)

// Token represents a scoped API credential for authenticating external Lite/Desktop/CI clients
// against registry.gamepanel.io/v1 (flattened non-reconciled resource).
type Token struct {
	metav1.TypeMeta  `json:",inline"`
	Metadata         metav1.ObjectMeta `json:"metadata"`
	DisplayName      string            `json:"displayName,omitempty"`
	TokenPrefix      string            `json:"tokenPrefix,omitempty"`
	TokenHash        string            `json:"-"`
	PlainToken       string            `json:"token,omitempty"`
	Scopes           []TokenScope      `json:"scopes"`
	Repositories     []string          `json:"repositories,omitempty"`
	AllowPullThrough *bool             `json:"allowPullThrough,omitempty"`
	Disabled         bool              `json:"disabled,omitempty"`
	ExpiresAt        *time.Time        `json:"expiresAt,omitempty"`
	LastUsedAt       *time.Time        `json:"lastUsedAt,omitempty"`
	CreatedBy        string            `json:"createdBy,omitempty"`
}

func (t *Token) GetTypeMeta() *metav1.TypeMeta     { return &t.TypeMeta }
func (t *Token) GetObjectMeta() *metav1.ObjectMeta { return &t.Metadata }

func (t *Token) DefaultMeta() {
	if t.APIVersion == "" {
		t.APIVersion = GroupVersion
	}
	if t.Kind == "" {
		t.Kind = KindToken
	}
	t.Metadata.Name = strings.ToLower(strings.TrimSpace(t.Metadata.Name))
	t.DisplayName = strings.TrimSpace(t.DisplayName)
	if len(t.Scopes) == 0 {
		t.Scopes = []TokenScope{TokenScopePull}
	}
}

func (t *Token) Validate() error {
	if t.Metadata.Name != "" && !dnsLabelRegex.MatchString(t.Metadata.Name) {
		return fmt.Errorf("token metadata.name %q must be a lowercase DNS label", t.Metadata.Name)
	}
	if len(t.Scopes) == 0 {
		return fmt.Errorf("token scopes must not be empty")
	}
	for _, s := range t.Scopes {
		switch s {
		case TokenScopePull, TokenScopePush, TokenScopeAdmin:
		default:
			return fmt.Errorf("unsupported token scope %q (expected pull|push|admin)", s)
		}
	}
	return nil
}

// CacheSummary aggregates cached artifact inventory across repositories for fast UI header & filter hydration.
type CacheSummary struct {
	CachedPackageCount int64
	TotalSizeBytes     int64
	CachedRepositories []string
}

// RegistryInfo is the read-only discovery payload served at GET /apis/registry.gamepanel.io/v1/info.
type RegistryInfo struct {
	metav1.TypeMeta          `json:",inline"`
	Version                  string   `json:"version"`
	Edition                  string   `json:"edition,omitempty"`
	Mode                     string   `json:"mode,omitempty"`
	AnonymousAccess          string   `json:"anonymousAccess"`
	AuthenticatedPullThrough string   `json:"authenticatedPullThrough"`
	AuthRequired             bool     `json:"authRequired"`
	CallerAuthenticated      bool     `json:"callerAuthenticated"`
	CallerPullThrough        bool     `json:"callerPullThrough"`
	RepositoryCount          int64    `json:"repositoryCount,omitempty"`
	ArtifactCount            int64    `json:"artifactCount,omitempty"`
	CachedPackageCount       int64    `json:"cachedPackageCount,omitempty"`
	TotalSizeBytes           int64    `json:"totalSizeBytes,omitempty"`
	CachedRepositories       []string `json:"cachedRepositories,omitempty"`
}
