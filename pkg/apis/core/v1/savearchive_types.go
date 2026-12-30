package v1

import (
	"fmt"
	"path"
	"strings"
	"time"

	metav1 "github.com/smartcat999/game-panel-cloud/pkg/apis/meta/v1"
)

const (
	KindSaveArchive     = "SaveArchive"
	KindSaveArchiveList = "SaveArchiveList"
	ResourceSaves       = "saves"

	SubresourceComplete   = "complete"
	SubresourceDownload   = "download"
	SubresourceWorkspaces = "workspaces"

	SaveSourceDesktopRoom   = "DesktopRoom"
	SaveSourceCloudInstance = "CloudInstance"
	SaveSourceUpload        = "Upload"

	SavePhaseUploading = "Uploading"
	SavePhaseReady     = "Ready"
	SavePhaseFailed    = "Failed"

	SaveInspectPhasePending   = "Pending"
	SaveInspectPhaseCompleted = "Completed"
	SaveInspectPhaseFailed    = "Failed"
	SaveInspectPhaseSkipped   = "Skipped"

	SaveInspectReasonTooLarge          = "ArchiveTooLarge"
	SaveInspectReasonS3Unconfigured    = "ObjectStorageUnconfigured"
	SaveInspectReasonNotFound          = "ArchiveNotFound"
	SaveInspectReasonReadFailed        = "ArchiveReadFailed"
	SaveInspectReasonQuotaExceeded     = "UncompressedQuotaExceeded"
	SaveInspectReasonUnsupportedFormat = "UnsupportedArchiveFormat"
	SaveInspectReasonParseFailed       = "ArchiveInspectFailed"

	DefaultSaveArchiveMaxBytes int64 = 2 << 30   // 2 GiB
	MaxOnlineSaveInspectBytes  int64 = 512 << 20 // 512 MiB cap for on-demand server-side streaming inspection
	MaxSaveInspectConfigItems        = 120
	MaxSaveInspectAddonItems         = 200
	MaxSaveInspectDirectories        = 48
)

// SaveWorkspace summarizes a workspace that the caller may upload cloud saves into.
type SaveWorkspace struct {
	Name        string     `json:"name"`
	DisplayName string     `json:"displayName"`
	Type        TenantType `json:"type,omitempty"`
}

// SaveWorkspaceList wraps writable save workspaces for Desktop & Web callers.
type SaveWorkspaceList struct {
	metav1.TypeMeta `json:",inline"`
	Items           []SaveWorkspace `json:"items"`
}

// SaveArchiveSummary is a compact metadata digest returned in List responses (~150 bytes).
type SaveArchiveSummary struct {
	ArchiveFormat     string `json:"archiveFormat,omitempty"`
	FileCount         int    `json:"fileCount,omitempty"`
	UncompressedBytes int64  `json:"uncompressedBytes,omitempty"`
	ModCount          int    `json:"modCount,omitempty"`
	ConfigCount       int    `json:"configCount,omitempty"`
	InspectPhase      string `json:"inspectPhase,omitempty"` // Pending | Completed | Failed | Skipped
}

// SaveArchiveConfigItem represents one sanitized game configuration entry extracted from a save archive.
type SaveArchiveConfigItem struct {
	Key      string `json:"key"`
	Label    string `json:"label,omitempty"`
	Group    string `json:"group,omitempty"`
	Value    string `json:"value,omitempty"`
	Secret   bool   `json:"secret,omitempty"`
	HasValue bool   `json:"hasValue,omitempty"`
}

// SaveArchiveAddonItem represents one mod/plugin detected inside a save archive.
type SaveArchiveAddonItem struct {
	ID      string `json:"id,omitempty"`
	Name    string `json:"name"`
	Version string `json:"version,omitempty"`
	Scope   string `json:"scope,omitempty"`
}

// SaveArchiveInspection holds detailed save metadata persisted once and returned on Get/Inspect only.
type SaveArchiveInspection struct {
	Phase              string                  `json:"phase,omitempty"` // Pending | Completed | Failed | Skipped
	Reason             string                  `json:"reason,omitempty"`
	Message            string                  `json:"message,omitempty"`
	InspectedAt        *time.Time              `json:"inspectedAt,omitempty"`
	ArchiveFormat      string                  `json:"archiveFormat,omitempty"`
	FileCount          int                     `json:"fileCount,omitempty"`
	UncompressedBytes  int64                   `json:"uncompressedBytes,omitempty"`
	ArchiveDirectories []string                `json:"archiveDirectories,omitempty"`
	ConfigItems        []SaveArchiveConfigItem `json:"configItems,omitempty"`
	Addons             []SaveArchiveAddonItem  `json:"addons,omitempty"`
}

// SaveArchive is a flat tenant-scoped cloud save archive decoupled from individual Instance lifecycles.
// It stores game saves synced from Desktop rooms, promoted from Cloud servers, or uploaded manually,
// backed by platform S3 storage and accounted against the tenant's backups & backupStorage quota.
type SaveArchive struct {
	metav1.TypeMeta `json:",inline"`
	Metadata        metav1.ObjectMeta `json:"metadata"`

	DisplayName        string                 `json:"displayName"`
	TenantDisplayName  string                 `json:"tenantDisplayName,omitempty"`
	AppName            string                 `json:"appName"`
	AppDisplayName     string                 `json:"appDisplayName,omitempty"`
	SourceKind         string                 `json:"sourceKind"` // DesktopRoom | CloudInstance | Upload
	SourceName         string                 `json:"sourceName,omitempty"`
	SourceNode         string                 `json:"sourceNode,omitempty"`
	SourceInstanceName string                 `json:"sourceInstanceName,omitempty"`
	SourceBackupPath   string                 `json:"sourceBackupPath,omitempty"`
	FileName           string                 `json:"fileName,omitempty"`
	ObjectKey          string                 `json:"objectKey,omitempty"`
	SizeBytes          int64                  `json:"sizeBytes"`
	ReservedBytes      int64                  `json:"reservedBytes,omitempty"`
	SHA256             string                 `json:"sha256,omitempty"`
	Phase              string                 `json:"phase"` // Uploading | Ready | Failed
	AllocationID       string                 `json:"allocationId,omitempty"`
	Notes              string                 `json:"notes,omitempty"`
	CompletedAt        *time.Time             `json:"completedAt,omitempty"`
	Summary            *SaveArchiveSummary    `json:"summary,omitempty"`
	Inspection         *SaveArchiveInspection `json:"inspection,omitempty"`

	// Ephemeral presigned S3 transfer fields returned on Create/Download (never stored durably).
	UploadURL   string     `json:"uploadURL,omitempty"`
	DownloadURL string     `json:"downloadURL,omitempty"`
	ExpiresAt   *time.Time `json:"expiresAt,omitempty"`
}

func (s *SaveArchive) GetTypeMeta() *metav1.TypeMeta     { return &s.TypeMeta }
func (s *SaveArchive) GetObjectMeta() *metav1.ObjectMeta { return &s.Metadata }

func (s *SaveArchive) DefaultMeta() {
	s.TypeMeta = metav1.TypeMeta{APIVersion: GroupVersion, Kind: KindSaveArchive}
	s.AppName = strings.TrimSpace(s.AppName)
	s.AppDisplayName = strings.TrimSpace(s.AppDisplayName)
	s.DisplayName = strings.TrimSpace(s.DisplayName)
	s.SourceKind = strings.TrimSpace(s.SourceKind)
	if s.SourceKind == "" {
		s.SourceKind = SaveSourceUpload
	}
	s.SourceName = strings.TrimSpace(s.SourceName)
	s.SourceNode = strings.TrimSpace(s.SourceNode)
	s.FileName = strings.TrimSpace(s.FileName)
	if s.Phase == "" {
		s.Phase = SavePhaseUploading
	}
}

func (s *SaveArchive) Validate() error {
	s.DefaultMeta()
	if err := metav1.ValidateSingleSegmentName("savearchive metadata.tenant", s.Metadata.Tenant); err != nil {
		return err
	}
	if err := metav1.ValidateSingleSegmentName("savearchive metadata.name", s.Metadata.Name); err != nil {
		return err
	}
	if s.AppName == "" {
		return fmt.Errorf("savearchive.appName is required")
	}
	if s.DisplayName == "" {
		return fmt.Errorf("savearchive.displayName is required")
	}
	if !isValidSaveSourceKind(s.SourceKind) {
		return fmt.Errorf("savearchive.sourceKind must be %q, %q, or %q", SaveSourceDesktopRoom, SaveSourceCloudInstance, SaveSourceUpload)
	}
	if !isValidSavePhase(s.Phase) {
		return fmt.Errorf("savearchive.phase must be %q, %q, or %q", SavePhaseUploading, SavePhaseReady, SavePhaseFailed)
	}
	if s.SizeBytes < 0 || s.SizeBytes > DefaultSaveArchiveMaxBytes {
		return fmt.Errorf("savearchive.sizeBytes must be between 0 and %d", DefaultSaveArchiveMaxBytes)
	}
	if s.FileName != "" {
		base := path.Base(strings.ReplaceAll(s.FileName, "\\", "/"))
		if base == "" || base == "." || base == ".." || base == "/" || strings.ContainsAny(base, "\\\x00") {
			return fmt.Errorf("savearchive.fileName %q is invalid", s.FileName)
		}
		s.FileName = base
	}
	return nil
}

func isValidSaveSourceKind(kind string) bool {
	return kind == SaveSourceDesktopRoom || kind == SaveSourceCloudInstance || kind == SaveSourceUpload
}

func isValidSavePhase(phase string) bool {
	return phase == SavePhaseUploading || phase == SavePhaseReady || phase == SavePhaseFailed
}
