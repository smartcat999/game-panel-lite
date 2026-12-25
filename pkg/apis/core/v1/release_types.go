package v1

import metav1 "github.com/smartcat999/game-panel-cloud/pkg/apis/meta/v1"

const (
	KindRelease        = "Release"
	ResourceReleases   = "releases"
	DefaultReleaseName = "latest"
)

// Release describes the running GamePanel Lite build and latest upstream release metadata.
type Release struct {
	metav1.TypeMeta `json:",inline"`
	Metadata        metav1.ObjectMeta `json:"metadata"`
	CurrentVersion  string            `json:"currentVersion"`
	LatestVersion   string            `json:"latestVersion"`
	HasUpdate       bool              `json:"hasUpdate"`
	Title           string            `json:"title,omitempty"`
	Summary         string            `json:"summary,omitempty"`
	Highlights      []string          `json:"highlights,omitempty"`
	ReleaseNotes    string            `json:"releaseNotes,omitempty"`
	UpgradeCommand  string            `json:"upgradeCommand,omitempty"`
	ChangelogURL    string            `json:"changelogUrl"`
	PublishedAt     string            `json:"publishedAt,omitempty"`
}
