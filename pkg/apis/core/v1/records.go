package v1

import (
	"time"

	metav1 "github.com/smartcat999/game-panel-cloud/pkg/apis/meta/v1"
)

// TenantRecord is the strongly-typed GORM model for the tenants declarative table.
type TenantRecord struct {
	Name                  string            `gorm:"column:name;primaryKey"`
	UID                   string            `gorm:"column:uid;unique;not null"`
	DisplayName           string            `gorm:"column:display_name;not null;default:''"`
	Type                  string            `gorm:"column:type;not null;default:'Organization'"`
	Owner                 string            `gorm:"column:owner;not null"`
	BillingMode           string            `gorm:"column:billing_mode;not null;default:'Manual'"`
	Quota                 ResourceList      `gorm:"column:quota;serializer:json;type:jsonb;not null;default:'{}'"`
	UnlimitedQuota        []ResourceName    `gorm:"column:unlimited_quota;serializer:json;type:jsonb;not null;default:'[]'"`
	AlertRules            []AlertRule       `gorm:"column:alert_rules;serializer:json;type:jsonb;not null;default:'[]'"`
	AlertChannels         []AlertChannel    `gorm:"column:alert_channels;serializer:json;type:jsonb;not null;default:'[]'"`
	PlatformAlertChannels []AlertChannel    `gorm:"column:platform_alert_channels;serializer:json;type:jsonb;not null;default:'[]'"`
	AlertSilences         []AlertSilence    `gorm:"column:alert_silences;serializer:json;type:jsonb;not null;default:'[]'"`
	PlatformAlertSilences []AlertSilence    `gorm:"column:platform_alert_silences;serializer:json;type:jsonb;not null;default:'[]'"`
	ResourceVersion       int64             `gorm:"column:resource_version;not null;default:1"`
	Generation            int64             `gorm:"column:generation;not null;default:1"`
	CreatedAt             time.Time         `gorm:"column:created_at;not null"`
	DeletedAt             *time.Time        `gorm:"column:deleted_at"`
	Finalizers            []string          `gorm:"column:finalizers;serializer:json;type:jsonb;not null"`
	Labels                map[string]string `gorm:"column:labels;serializer:json;type:jsonb;not null"`
	Annotations           map[string]string `gorm:"column:annotations;serializer:json;type:jsonb;not null"`
}

func (TenantRecord) TableName() string { return "tenants" }

// TenantStateRecord is the strongly-typed GORM model for dynamic tenant state (tenant_states).
type TenantStateRecord struct {
	TenantUID          string                    `gorm:"column:tenant_uid;primaryKey"`
	Version            int64                     `gorm:"column:version;not null;default:1"`
	ObservedGeneration int64                     `gorm:"column:observed_generation;not null;default:0"`
	Phase              string                    `gorm:"column:phase;not null;default:'Active'"`
	Usage              ResourceList              `gorm:"column:usage;serializer:json;type:jsonb;not null"`
	Subscription       *TenantSubscriptionStatus `gorm:"column:subscription;serializer:json;type:jsonb"`
	Conditions         []metav1.Condition        `gorm:"column:conditions;serializer:json;type:jsonb;not null"`
	UpdatedAt          time.Time                 `gorm:"column:updated_at;not null"`
}

func (TenantStateRecord) TableName() string { return "tenant_states" }

// ResourcePlanRecord is the strongly-typed GORM model for the resource_plans table.
type ResourcePlanRecord struct {
	Name            string              `gorm:"column:name;primaryKey"`
	UID             string              `gorm:"column:uid;unique;not null"`
	DisplayName     string              `gorm:"column:display_name;not null;default:''"`
	Description     string              `gorm:"column:description;not null;default:''"`
	Kind            string              `gorm:"column:kind;not null"`
	Quota           ResourceList        `gorm:"column:quota;serializer:json;type:jsonb;not null"`
	SortOrder       int                 `gorm:"column:sort_order;not null;default:0"`
	Published       bool                `gorm:"column:published;not null;default:true"`
	Prices          []ResourcePlanPrice `gorm:"column:prices;serializer:json;type:jsonb;not null"`
	CreatedAt       time.Time           `gorm:"column:created_at;not null"`
	UpdatedAt       time.Time           `gorm:"column:updated_at;not null"`
	ResourceVersion int64               `gorm:"column:resource_version;not null;default:1"`
	Labels          map[string]string   `gorm:"column:labels;serializer:json;type:jsonb;not null"`
	Annotations     map[string]string   `gorm:"column:annotations;serializer:json;type:jsonb;not null"`
}

func (ResourcePlanRecord) TableName() string { return "resource_plans" }

// RuntimeClassRecord is the strongly-typed GORM model for the runtime_classes table.
type RuntimeClassRecord struct {
	Name            string                  `gorm:"column:name;primaryKey"`
	UID             string                  `gorm:"column:uid;unique;not null"`
	Handler         string                  `gorm:"column:handler;not null"`
	IsDefault       bool                    `gorm:"column:is_default;not null;default:false"`
	Parameters      map[string]string       `gorm:"column:parameters;serializer:json;type:jsonb;not null"`
	Scheduling      *RuntimeClassScheduling `gorm:"column:scheduling;serializer:json;type:jsonb"`
	ResourceVersion int64                   `gorm:"column:resource_version;not null;default:1"`
	Generation      int64                   `gorm:"column:generation;not null;default:1"`
	CreatedAt       time.Time               `gorm:"column:created_at;not null"`
	DeletedAt       *time.Time              `gorm:"column:deleted_at"`
	Finalizers      []string                `gorm:"column:finalizers;serializer:json;type:jsonb;not null"`
	Labels          map[string]string       `gorm:"column:labels;serializer:json;type:jsonb;not null"`
	Annotations     map[string]string       `gorm:"column:annotations;serializer:json;type:jsonb;not null"`
}

func (RuntimeClassRecord) TableName() string { return "runtime_classes" }

// AppRecord is the strongly-typed GORM model for the apps marketplace template table.
type AppRecord struct {
	Name               string             `gorm:"column:name;primaryKey"`
	UID                string             `gorm:"column:uid;unique;not null"`
	DisplayName        string             `gorm:"column:display_name;not null"`
	Tagline            string             `gorm:"column:tagline;not null;default:''"`
	Summary            string             `gorm:"column:summary;not null;default:''"`
	Category           string             `gorm:"column:category;not null;default:'survival'"`
	CoverImage         string             `gorm:"column:cover_image;not null;default:''"`
	Image              string             `gorm:"column:image;not null"`
	ImageTemplate      string             `gorm:"column:image_template;not null;default:''"`
	Versions           []string           `gorm:"column:versions;serializer:json;type:jsonb;not null"`
	RecommendedVersion string             `gorm:"column:recommended_version;not null;default:''"`
	ServerBinding      *AppServerBinding  `gorm:"column:server_binding;serializer:json;type:jsonb"`
	AddonBinding       *AppAddonBinding   `gorm:"column:addon_binding;serializer:json;type:jsonb"`
	RuntimeClassName   string             `gorm:"column:runtime_class_name;not null;default:''"`
	PreStartCommand    string             `gorm:"column:pre_start_command;not null;default:''"`
	StartupCommand     string             `gorm:"column:startup_command;not null;default:''"`
	PreStopCommand     string             `gorm:"column:pre_stop_command;not null;default:''"`
	Command            []string           `gorm:"column:command;serializer:json;type:jsonb;not null"`
	WorkingDir         string             `gorm:"column:working_dir;not null;default:''"`
	Ports              []InstancePort     `gorm:"column:ports;serializer:json;type:jsonb;not null"`
	Env                map[string]string  `gorm:"column:env;serializer:json;type:jsonb;not null"`
	RecommendedPlan    string             `gorm:"column:recommended_plan;not null;default:'standard'"`
	Resources          ResourceList       `gorm:"column:resources;serializer:json;type:jsonb;not null"`
	ConfigSchema       []AppConfigField   `gorm:"column:config_schema;serializer:json;type:jsonb;not null"`
	ConfigPresets      []AppConfigPreset  `gorm:"column:config_presets;serializer:json;type:jsonb;not null"`
	FileTemplates      []AppFileTemplate  `gorm:"column:file_templates;serializer:json;type:jsonb;not null"`
	ConsoleDelivery    string             `gorm:"column:console_delivery;not null;default:''"`
	ConsoleTargets     []AppConsoleTarget `gorm:"column:console_targets;serializer:json;type:jsonb;not null"`
	ConsoleActions     []AppConsoleAction `gorm:"column:console_actions;serializer:json;type:jsonb;not null"`
	StoragePolicy      *AppStoragePolicy  `gorm:"column:storage_policy;serializer:json;type:jsonb"`
	Metrics            []AppMetricSpec    `gorm:"column:metrics;serializer:json;type:jsonb;not null"`
	Capabilities       []string           `gorm:"column:capabilities;serializer:json;type:jsonb;not null"`
	Published          bool               `gorm:"column:published;not null;default:false"`
	BuiltIn            bool               `gorm:"column:built_in;not null;default:false"`
	ResourceVersion    int64              `gorm:"column:resource_version;not null;default:1"`
	Generation         int64              `gorm:"column:generation;not null;default:1"`
	CreatedAt          time.Time          `gorm:"column:created_at;not null"`
	DeletedAt          *time.Time         `gorm:"column:deleted_at"`
	Finalizers         []string           `gorm:"column:finalizers;serializer:json;type:jsonb;not null"`
	Labels             map[string]string  `gorm:"column:labels;serializer:json;type:jsonb;not null"`
	Annotations        map[string]string  `gorm:"column:annotations;serializer:json;type:jsonb;not null"`
}

func (AppRecord) TableName() string { return "apps" }

// PrewarmJobRecord is the strongly-typed GORM model for the prewarm_jobs declarative table.
type PrewarmJobRecord struct {
	Name            string            `gorm:"column:name;primaryKey"`
	UID             string            `gorm:"column:uid;unique;not null"`
	NodeNames       []string          `gorm:"column:node_names;serializer:json;type:jsonb;not null"`
	NodeSelector    map[string]string `gorm:"column:node_selector;serializer:json;type:jsonb;not null"`
	Artifacts       []ArtifactRef     `gorm:"column:artifacts;serializer:json;type:jsonb;not null"`
	Images          []string          `gorm:"column:images;serializer:json;type:jsonb;not null"`
	ResourceVersion int64             `gorm:"column:resource_version;not null;default:1"`
	Generation      int64             `gorm:"column:generation;not null;default:1"`
	CreatedAt       time.Time         `gorm:"column:created_at;not null"`
	DeletedAt       *time.Time        `gorm:"column:deleted_at"`
	Finalizers      []string          `gorm:"column:finalizers;serializer:json;type:jsonb;not null"`
	Labels          map[string]string `gorm:"column:labels;serializer:json;type:jsonb;not null"`
	Annotations     map[string]string `gorm:"column:annotations;serializer:json;type:jsonb;not null"`
}

func (PrewarmJobRecord) TableName() string { return "prewarm_jobs" }

// PrewarmJobStateRecord is the strongly-typed GORM model for dynamic prewarm job states (prewarm_job_states).
type PrewarmJobStateRecord struct {
	JobUID             string              `gorm:"column:job_uid;primaryKey"`
	Version            int64               `gorm:"column:version;not null;default:1"`
	ObservedGeneration int64               `gorm:"column:observed_generation;not null;default:0"`
	Phase              string              `gorm:"column:phase;not null;default:'Pending'"`
	TargetNodes        int32               `gorm:"column:target_nodes;not null;default:0"`
	ReadyNodes         int32               `gorm:"column:ready_nodes;not null;default:0"`
	FailedNodes        int32               `gorm:"column:failed_nodes;not null;default:0"`
	Nodes              []PrewarmNodeStatus `gorm:"column:nodes;serializer:json;type:jsonb;not null"`
	Conditions         []metav1.Condition  `gorm:"column:conditions;serializer:json;type:jsonb;not null"`
	UpdatedAt          time.Time           `gorm:"column:updated_at;not null"`
}

func (PrewarmJobStateRecord) TableName() string { return "prewarm_job_states" }

// NodeRecord is the strongly-typed GORM model for the nodes declarative table.
type NodeRecord struct {
	Name            string            `gorm:"column:name;primaryKey"`
	UID             string            `gorm:"column:uid;unique;not null"`
	Unschedulable   bool              `gorm:"column:unschedulable;not null;default:false"`
	InternalIP      string            `gorm:"column:internal_ip;not null;default:''"`
	ExternalIP      string            `gorm:"column:external_ip;not null;default:''"`
	AllowedApps     []string          `gorm:"column:allowed_apps;serializer:json;type:jsonb;not null;default:'[]'"`
	GatewayName     string            `gorm:"column:gateway_name;not null;default:''"`
	Reserved        ResourceList      `gorm:"column:reserved;serializer:json;type:jsonb;not null;default:'{}'"`
	ResourceVersion int64             `gorm:"column:resource_version;not null;default:1"`
	Generation      int64             `gorm:"column:generation;not null;default:1"`
	CreatedAt       time.Time         `gorm:"column:created_at;not null"`
	DeletedAt       *time.Time        `gorm:"column:deleted_at"`
	Finalizers      []string          `gorm:"column:finalizers;serializer:json;type:jsonb;not null"`
	Labels          map[string]string `gorm:"column:labels;serializer:json;type:jsonb;not null"`
	Annotations     map[string]string `gorm:"column:annotations;serializer:json;type:jsonb;not null"`
}

func (NodeRecord) TableName() string { return "nodes" }

// NodeHeartbeatRecord is the strongly-typed GORM model for dynamic node heartbeat and capacity state (node_heartbeats).
type NodeHeartbeatRecord struct {
	NodeUID            string             `gorm:"column:node_uid;primaryKey"`
	NodeName           string             `gorm:"column:node_name;not null"`
	Version            int64              `gorm:"column:version;not null;default:1"`
	ObservedGeneration int64              `gorm:"column:observed_generation;not null;default:0"`
	Phase              string             `gorm:"column:phase;not null;default:'Ready'"`
	Addresses          []NodeAddress      `gorm:"column:addresses;serializer:json;type:jsonb;not null"`
	Runtimes           []NodeRuntime      `gorm:"column:runtimes;serializer:json;type:jsonb;not null"`
	Capacity           ResourceList       `gorm:"column:capacity;serializer:json;type:jsonb;not null"`
	Allocatable        ResourceList       `gorm:"column:allocatable;serializer:json;type:jsonb;not null"`
	Usage              *NodeUsage         `gorm:"column:usage;serializer:json;type:jsonb"`
	CachedArtifacts    []string           `gorm:"column:cached_artifacts;serializer:json;type:jsonb;not null"`
	CachedBlobs        []string           `gorm:"column:cached_blobs;serializer:json;type:jsonb;not null"`
	WarmImages         []string           `gorm:"column:warm_images;serializer:json;type:jsonb;not null"`
	LastHeartbeatTime  *time.Time         `gorm:"column:last_heartbeat_time"`
	Conditions         []metav1.Condition `gorm:"column:conditions;serializer:json;type:jsonb;not null"`
	UpdatedAt          time.Time          `gorm:"column:updated_at;not null"`
}

func (NodeHeartbeatRecord) TableName() string { return "node_heartbeats" }

// InstanceRecord is the strongly-typed GORM model for the instances declarative & resource-control table.
type InstanceRecord struct {
	Tenant            string                   `gorm:"column:tenant;primaryKey"`
	Name              string                   `gorm:"column:name;primaryKey"`
	UID               string                   `gorm:"column:uid;unique;not null"`
	RuntimeClassName  string                   `gorm:"column:runtime_class_name;not null;default:''"`
	State             string                   `gorm:"column:state;not null;default:'Running'"`
	NodeName          string                   `gorm:"column:node_name;not null;default:''"`
	NodeSelector      map[string]string        `gorm:"column:node_selector;serializer:json;type:jsonb;not null"`
	Image             string                   `gorm:"column:image;not null;default:''"`
	Command           []string                 `gorm:"column:command;serializer:json;type:jsonb;not null"`
	Args              []string                 `gorm:"column:args;serializer:json;type:jsonb;not null"`
	WorkingDir        string                   `gorm:"column:working_dir;not null;default:''"`
	ServerArtifact    *ArtifactRef             `gorm:"column:server_artifact;serializer:json;type:jsonb"`
	Addons            []InstanceAddon          `gorm:"column:addons;serializer:json;type:jsonb;not null"`
	Resources         ResourceRequirements     `gorm:"column:resources;serializer:json;type:jsonb;not null"`
	Ports             []InstancePort           `gorm:"column:ports;serializer:json;type:jsonb;not null"`
	Env               map[string]string        `gorm:"column:env;serializer:json;type:jsonb;not null"`
	Files             []InstanceFile           `gorm:"column:files;serializer:json;type:jsonb;not null"`
	BackupPolicy      *InstanceBackupPolicy    `gorm:"column:backup_policy;serializer:json;type:jsonb"`
	Schedules         []InstanceSchedule       `gorm:"column:schedules;serializer:json;type:jsonb;not null"`
	Metrics           []AppMetricSpec          `gorm:"column:metrics;serializer:json;type:jsonb;not null"`
	ControlStage      string                   `gorm:"column:control_stage;not null;default:''"`
	ResourceControl   *InstanceResourceControl `gorm:"column:resource_control;serializer:json;type:jsonb"`
	ControlConditions []metav1.Condition       `gorm:"column:control_conditions;serializer:json;type:jsonb;not null"`
	ResourceVersion   int64                    `gorm:"column:resource_version;not null;default:1"`
	Generation        int64                    `gorm:"column:generation;not null;default:1"`
	CreatedAt         time.Time                `gorm:"column:created_at;not null"`
	DeletedAt         *time.Time               `gorm:"column:deleted_at"`
	Finalizers        []string                 `gorm:"column:finalizers;serializer:json;type:jsonb;not null"`
	Labels            map[string]string        `gorm:"column:labels;serializer:json;type:jsonb;not null"`
	Annotations       map[string]string        `gorm:"column:annotations;serializer:json;type:jsonb;not null"`
}

func (InstanceRecord) TableName() string { return "instances" }

// InstanceObservationRecord is the strongly-typed GORM model for dynamic runtime status, schedules, and backups (instance_observations).
type InstanceObservationRecord struct {
	InstanceUID        string                   `gorm:"column:instance_uid;primaryKey"`
	Tenant             string                   `gorm:"column:tenant;not null"`
	InstanceName       string                   `gorm:"column:instance_name;not null"`
	Version            int64                    `gorm:"column:version;not null;default:1"`
	ObservedGeneration int64                    `gorm:"column:observed_generation;not null;default:0"`
	Phase              string                   `gorm:"column:phase;not null;default:'Pending'"`
	RuntimeID          string                   `gorm:"column:runtime_id;not null;default:''"`
	Endpoint           InstanceEndpoint         `gorm:"column:endpoint;serializer:json;type:jsonb;not null"`
	StartedAt          *time.Time               `gorm:"column:started_at"`
	ObservedAt         *time.Time               `gorm:"column:observed_at"`
	TransitionID       string                   `gorm:"column:transition_id;not null;default:''"`
	ObservedRevision   int64                    `gorm:"column:observed_revision;not null;default:0"`
	ObservedAttemptID  string                   `gorm:"column:observed_attempt_id;not null;default:''"`
	ObservedEpoch      int64                    `gorm:"column:observed_epoch;not null;default:0"`
	ObservedResources  ResourceList             `gorm:"column:observed_resources;serializer:json;type:jsonb;not null"`
	ObservedPorts      []InstancePort           `gorm:"column:observed_ports;serializer:json;type:jsonb;not null"`
	Conditions         []metav1.Condition       `gorm:"column:conditions;serializer:json;type:jsonb;not null"`
	ScheduleStatuses   []InstanceScheduleStatus `gorm:"column:schedule_statuses;serializer:json;type:jsonb;not null"`
	Backups            []InstanceBackupRecord   `gorm:"column:backups;serializer:json;type:jsonb;not null"`
	Usage              *InstanceUsage           `gorm:"column:usage;serializer:json;type:jsonb"`
	UpdatedAt          time.Time                `gorm:"column:updated_at;not null"`
}

func (InstanceObservationRecord) TableName() string { return "instance_observations" }

// InstanceExecutionFactRecord is the strongly-typed GORM model for immutable instance execution facts (instance_execution_facts).
type InstanceExecutionFactRecord struct {
	FactID       string            `gorm:"column:fact_id;primaryKey"`
	Tenant       string            `gorm:"column:tenant;not null"`
	TenantUID    string            `gorm:"column:tenant_uid;not null;default:''"`
	InstanceUID  string            `gorm:"column:instance_uid;not null"`
	InstanceName string            `gorm:"column:instance_name;not null"`
	FactType     string            `gorm:"column:fact_type;not null"`
	OccurredAt   time.Time         `gorm:"column:occurred_at;not null"`
	Attributes   map[string]string `gorm:"column:attributes;serializer:json;type:jsonb;not null"`
	CreatedAt    time.Time         `gorm:"column:created_at;not null"`
}

func (InstanceExecutionFactRecord) TableName() string { return "instance_execution_facts" }

// AuditEventRecord is the GORM persistence model for the audit_events table.
type AuditEventRecord struct {
	ID           string    `gorm:"column:id;primaryKey"`
	Tenant       string    `gorm:"column:tenant;not null;default:''"`
	Actor        string    `gorm:"column:actor;not null"`
	Verb         string    `gorm:"column:verb;not null"`
	APIGroup     string    `gorm:"column:api_group;not null;default:''"`
	Resource     string    `gorm:"column:resource;not null"`
	Subresource  string    `gorm:"column:subresource;not null;default:''"`
	ResourceName string    `gorm:"column:resource_name;not null;default:''"`
	Action       string    `gorm:"column:action;not null;default:''"`
	TargetName   string    `gorm:"column:target_name;not null;default:''"`
	StatusCode   int       `gorm:"column:status_code;not null"`
	ClientIP     string    `gorm:"column:client_ip;not null;default:''"`
	RequestID    string    `gorm:"column:request_id;not null;default:''"`
	CreatedAt    time.Time `gorm:"column:created_at;not null"`
	Payload      []byte    `gorm:"column:payload;type:jsonb;not null"`
}

func (AuditEventRecord) TableName() string { return "audit_events" }

// BackupGateRecord is the GORM model for backup_instance_gates.
type BackupGateRecord struct {
	InstanceUID string `gorm:"column:instance_uid;primaryKey"`
	Closed      bool   `gorm:"column:closed;not null;default:false"`
}

func (BackupGateRecord) TableName() string { return "backup_instance_gates" }

// BackupCommandRecord is the GORM model for backup_commands.
type BackupCommandRecord struct {
	OperationID     string     `gorm:"column:operation_id;primaryKey"`
	InstanceUID     string     `gorm:"column:instance_uid;not null"`
	ObjectKey       string     `gorm:"column:object_key;not null"`
	RequestHash     string     `gorm:"column:request_hash;not null"`
	Command         []byte     `gorm:"column:command;type:jsonb;not null"`
	Phase           string     `gorm:"column:phase;not null"`
	Version         int64      `gorm:"column:version;not null;default:1"`
	Result          []byte     `gorm:"column:result;type:jsonb"`
	UploadExpiresAt *time.Time `gorm:"column:upload_expires_at"`
	CreatedAt       time.Time  `gorm:"column:created_at;not null;autoCreateTime"`
	UpdatedAt       time.Time  `gorm:"column:updated_at;not null;autoUpdateTime"`
}

func (BackupCommandRecord) TableName() string { return "backup_commands" }

// QuotaAccountRecord is the GORM persistence model for quota_accounts.
type QuotaAccountRecord struct {
	TenantUID              string     `gorm:"column:tenant_uid;primaryKey"`
	PolicyVersion          int64      `gorm:"column:policy_version;not null;default:0"`
	UpstreamVersion        int64      `gorm:"column:upstream_version;not null;default:0"`
	ExpiresAt              *time.Time `gorm:"column:expires_at"`
	LimitCPU               *int64     `gorm:"column:limit_cpu"`
	LimitMem               *int64     `gorm:"column:limit_mem"`
	LimitStorage           *int64     `gorm:"column:limit_storage"`
	LimitInstances         *int64     `gorm:"column:limit_instances"`
	LimitBackups           *int64     `gorm:"column:limit_backups"`
	LimitBackupStorage     *int64     `gorm:"column:limit_backup_storage"`
	AllocatedCPU           int64      `gorm:"column:allocated_cpu;not null;default:0"`
	AllocatedMem           int64      `gorm:"column:allocated_mem;not null;default:0"`
	AllocatedStorage       int64      `gorm:"column:allocated_storage;not null;default:0"`
	AllocatedInstances     int64      `gorm:"column:allocated_instances;not null;default:0"`
	AllocatedBackups       int64      `gorm:"column:allocated_backups;not null;default:0"`
	AllocatedBackupStorage int64      `gorm:"column:allocated_backup_storage;not null;default:0"`
	UpdatedAt              time.Time  `gorm:"column:updated_at;not null;autoUpdateTime"`
}

func (QuotaAccountRecord) TableName() string { return "quota_accounts" }

// QuotaPolicyChangeRecord is the GORM persistence model for quota_policy_changes.
type QuotaPolicyChangeRecord struct {
	ChangeID      string     `gorm:"column:change_id;primaryKey"`
	TenantUID     string     `gorm:"column:tenant_uid;not null"`
	RequestHash   string     `gorm:"column:request_hash;not null"`
	Plan          []byte     `gorm:"column:plan;type:jsonb;not null"`
	SourceVersion int64      `gorm:"column:source_version;not null"`
	ExportedAt    *time.Time `gorm:"column:exported_at"`
	CreatedAt     time.Time  `gorm:"column:created_at;not null;autoCreateTime"`
}

func (QuotaPolicyChangeRecord) TableName() string { return "quota_policy_changes" }

// QuotaAllocationRecord is the GORM persistence model for quota_allocations.
type QuotaAllocationRecord struct {
	AllocationID         string          `gorm:"column:allocation_id;primaryKey"`
	TenantUID            string          `gorm:"column:tenant_uid;not null"`
	InstanceUID          string          `gorm:"column:instance_uid;not null"`
	InstanceName         string          `gorm:"column:instance_name;not null"`
	InitialIntent        []byte          `gorm:"column:initial_intent;type:jsonb"`
	IntentHash           string          `gorm:"column:intent_hash;not null;default:''"`
	State                AllocationState `gorm:"column:state;not null"`
	CurrentCPU           int64           `gorm:"column:current_cpu;not null;default:0"`
	CurrentMem           int64           `gorm:"column:current_mem;not null;default:0"`
	CurrentStorage       int64           `gorm:"column:current_storage;not null;default:0"`
	CurrentInstances     int64           `gorm:"column:current_instances;not null;default:0"`
	CurrentBackups       int64           `gorm:"column:current_backups;not null;default:0"`
	CurrentBackupStorage int64           `gorm:"column:current_backup_storage;not null;default:0"`
	Version              int64           `gorm:"column:version;not null;default:1"`
	ResourceRevision     int64           `gorm:"column:resource_revision;not null;default:0"`
	CloseIntentID        string          `gorm:"column:close_intent_id;not null;default:''"`
	ChangePlanID         string          `gorm:"column:change_plan_id;not null;default:''"`
	ChangeRevision       int64           `gorm:"column:change_revision;not null;default:0"`
	UpdatedAt            time.Time       `gorm:"column:updated_at;not null;autoUpdateTime"`
}

func (QuotaAllocationRecord) TableName() string { return "quota_allocations" }

// QuotaOperationRecord is the GORM persistence model for quota_operations.
type QuotaOperationRecord struct {
	OperationID   string         `gorm:"column:operation_id;primaryKey"`
	AllocationID  string         `gorm:"column:allocation_id;not null"`
	Kind          Kind           `gorm:"column:kind;not null"`
	ChangePlanID  string         `gorm:"column:change_plan_id;not null;default:''"`
	CloseIntentID string         `gorm:"column:close_intent_id;not null;default:''"`
	RequestHash   string         `gorm:"column:request_hash;not null"`
	Command       []byte         `gorm:"column:command;type:jsonb;not null"`
	State         OperationState `gorm:"column:state;not null;default:'Accepted'"`
	Result        []byte         `gorm:"column:result;type:jsonb"`
	CreatedAt     time.Time      `gorm:"column:created_at;not null;autoCreateTime"`
	UpdatedAt     time.Time      `gorm:"column:updated_at;not null;autoUpdateTime"`
}

func (QuotaOperationRecord) TableName() string { return "quota_operations" }

// QuotaChangeRecord is the GORM persistence model for quota_changes.
type QuotaChangeRecord struct {
	ChangeID      string    `gorm:"column:change_id;primaryKey"`
	AllocationID  string    `gorm:"column:allocation_id;not null"`
	RequestHash   string    `gorm:"column:request_hash;not null"`
	Plan          []byte    `gorm:"column:plan;type:jsonb;not null"`
	SourceVersion int64     `gorm:"column:source_version;not null"`
	CreatedAt     time.Time `gorm:"column:created_at;not null;autoCreateTime"`
}

func (QuotaChangeRecord) TableName() string { return "quota_changes" }

// NodeAccountRecord is the GORM persistence model for node_accounts.
type NodeAccountRecord struct {
	NodeUID                string    `gorm:"column:node_uid;primaryKey"`
	PolicyVersion          int64     `gorm:"column:policy_version;not null;default:0"`
	LimitCPU               *int64    `gorm:"column:limit_cpu"`
	LimitMem               *int64    `gorm:"column:limit_mem"`
	LimitStorage           *int64    `gorm:"column:limit_storage"`
	LimitInstances         *int64    `gorm:"column:limit_instances"`
	LimitBackups           *int64    `gorm:"column:limit_backups"`
	LimitBackupStorage     *int64    `gorm:"column:limit_backup_storage"`
	AllocatedCPU           int64     `gorm:"column:allocated_cpu;not null;default:0"`
	AllocatedMem           int64     `gorm:"column:allocated_mem;not null;default:0"`
	AllocatedStorage       int64     `gorm:"column:allocated_storage;not null;default:0"`
	AllocatedInstances     int64     `gorm:"column:allocated_instances;not null;default:0"`
	AllocatedBackups       int64     `gorm:"column:allocated_backups;not null;default:0"`
	AllocatedBackupStorage int64     `gorm:"column:allocated_backup_storage;not null;default:0"`
	UpdatedAt              time.Time `gorm:"column:updated_at;not null;autoUpdateTime"`
}

func (NodeAccountRecord) TableName() string { return "node_accounts" }

// NodeReservationRecord is the GORM persistence model for node_reservations.
type NodeReservationRecord struct {
	AllocationID         string          `gorm:"column:allocation_id;primaryKey"`
	NodeUID              string          `gorm:"column:node_uid;not null"`
	TenantUID            string          `gorm:"column:tenant_uid;not null"`
	InstanceUID          string          `gorm:"column:instance_uid;not null"`
	InstanceName         string          `gorm:"column:instance_name;not null"`
	InitialIntent        []byte          `gorm:"column:initial_intent;type:jsonb"`
	IntentHash           string          `gorm:"column:intent_hash;not null;default:''"`
	AssignedPorts        []byte          `gorm:"column:assigned_ports;type:jsonb;not null;default:'[]'"`
	State                AllocationState `gorm:"column:state;not null"`
	CurrentCPU           int64           `gorm:"column:current_cpu;not null;default:0"`
	CurrentMem           int64           `gorm:"column:current_mem;not null;default:0"`
	CurrentStorage       int64           `gorm:"column:current_storage;not null;default:0"`
	CurrentInstances     int64           `gorm:"column:current_instances;not null;default:0"`
	CurrentBackups       int64           `gorm:"column:current_backups;not null;default:0"`
	CurrentBackupStorage int64           `gorm:"column:current_backup_storage;not null;default:0"`
	Version              int64           `gorm:"column:version;not null;default:1"`
	ResourceRevision     int64           `gorm:"column:resource_revision;not null;default:0"`
	CloseIntentID        string          `gorm:"column:close_intent_id;not null;default:''"`
	ChangePlanID         string          `gorm:"column:change_plan_id;not null;default:''"`
	ChangeRevision       int64           `gorm:"column:change_revision;not null;default:0"`
	UpdatedAt            time.Time       `gorm:"column:updated_at;not null;autoUpdateTime"`
}

func (NodeReservationRecord) TableName() string { return "node_reservations" }

// NodeOperationRecord is the GORM persistence model for node_operations.
type NodeOperationRecord struct {
	OperationID   string         `gorm:"column:operation_id;primaryKey"`
	AllocationID  string         `gorm:"column:allocation_id;not null"`
	Kind          Kind           `gorm:"column:kind;not null"`
	ChangePlanID  string         `gorm:"column:change_plan_id;not null;default:''"`
	CloseIntentID string         `gorm:"column:close_intent_id;not null;default:''"`
	RequestHash   string         `gorm:"column:request_hash;not null"`
	Command       []byte         `gorm:"column:command;type:jsonb;not null"`
	State         OperationState `gorm:"column:state;not null;default:'Accepted'"`
	Result        []byte         `gorm:"column:result;type:jsonb"`
	CreatedAt     time.Time      `gorm:"column:created_at;not null;autoCreateTime"`
	UpdatedAt     time.Time      `gorm:"column:updated_at;not null;autoUpdateTime"`
}

func (NodeOperationRecord) TableName() string { return "node_operations" }

// NodeChangeRecord is the GORM persistence model for node_changes.
type NodeChangeRecord struct {
	ChangeID      string    `gorm:"column:change_id;primaryKey"`
	AllocationID  string    `gorm:"column:allocation_id;not null"`
	RequestHash   string    `gorm:"column:request_hash;not null"`
	Plan          []byte    `gorm:"column:plan;type:jsonb;not null"`
	SourceVersion int64     `gorm:"column:source_version;not null"`
	CreatedAt     time.Time `gorm:"column:created_at;not null;autoCreateTime"`
}

func (NodeChangeRecord) TableName() string { return "node_changes" }

// NodePortRecord is the GORM persistence model for node_ports.
type NodePortRecord struct {
	NodeUID       string `gorm:"column:node_uid;primaryKey"`
	Protocol      string `gorm:"column:protocol;primaryKey"`
	PublishedPort int32  `gorm:"column:published_port;primaryKey"`
	AttemptID     string `gorm:"column:attempt_id;not null"`
}

func (NodePortRecord) TableName() string { return "node_ports" }

// GatewayRecord is the strongly-typed GORM model for the cluster-scoped gateways table.
// AllocatedPorts is a server-owned counter of gateway_ports rows, adjusted only by
// conditional additive/subtractive updates in the gateway domain transaction.
type GatewayRecord struct {
	Name            string              `gorm:"column:name;primaryKey"`
	UID             string              `gorm:"column:uid;unique;not null"`
	Provider        string              `gorm:"column:provider;not null"`
	Address         string              `gorm:"column:address;not null"`
	Region          string              `gorm:"column:region;not null;default:''"`
	PortRange       *GatewayPortRange   `gorm:"column:port_range;serializer:json;type:jsonb"`
	MaxPorts        *int32              `gorm:"column:max_ports"`
	AllocatedPorts  int64               `gorm:"column:allocated_ports;not null;default:0"`
	Parameters      map[string]string   `gorm:"column:parameters;serializer:json;type:jsonb;not null"`
	Relay           *GatewayRelayConfig `gorm:"column:relay;serializer:json;type:jsonb"`
	P2P             *GatewayP2PConfig   `gorm:"column:p2p;serializer:json;type:jsonb"`
	Disabled        bool                `gorm:"column:disabled;not null;default:false"`
	ResourceVersion int64               `gorm:"column:resource_version;not null;default:1"`
	Generation      int64               `gorm:"column:generation;not null;default:1"`
	CreatedAt       time.Time           `gorm:"column:created_at;not null"`
	DeletedAt       *time.Time          `gorm:"column:deleted_at"`
	Finalizers      []string            `gorm:"column:finalizers;serializer:json;type:jsonb;not null"`
	Labels          map[string]string   `gorm:"column:labels;serializer:json;type:jsonb;not null"`
	Annotations     map[string]string   `gorm:"column:annotations;serializer:json;type:jsonb;not null"`
}

func (GatewayRecord) TableName() string { return "gateways" }

// ExposureRecord is the strongly-typed GORM model for the tenant-scoped exposures table.
// ResourceVersion guards spec writes; StatusVersion guards status writes independently.
type ExposureRecord struct {
	Tenant          string            `gorm:"column:tenant;primaryKey"`
	Name            string            `gorm:"column:name;primaryKey"`
	UID             string            `gorm:"column:uid;unique;not null"`
	Spec            ExposureSpec      `gorm:"column:spec;serializer:json;type:jsonb;not null"`
	Status          ExposureStatus    `gorm:"column:status;serializer:json;type:jsonb;not null"`
	ResourceVersion int64             `gorm:"column:resource_version;not null;default:1"`
	StatusVersion   int64             `gorm:"column:status_version;not null;default:1"`
	Generation      int64             `gorm:"column:generation;not null;default:1"`
	CreatedAt       time.Time         `gorm:"column:created_at;not null"`
	Labels          map[string]string `gorm:"column:labels;serializer:json;type:jsonb;not null"`
	Annotations     map[string]string `gorm:"column:annotations;serializer:json;type:jsonb;not null"`
}

func (ExposureRecord) TableName() string { return "exposures" }

// GatewayPortRecord is the GORM persistence model for gateway_ports (public port ownership).
type GatewayPortRecord struct {
	GatewayUID    string `gorm:"column:gateway_uid;primaryKey"`
	Protocol      string `gorm:"column:protocol;primaryKey"`
	PublishedPort int32  `gorm:"column:published_port;primaryKey"`
	ExposureUID   string `gorm:"column:exposure_uid;not null"`
}

func (GatewayPortRecord) TableName() string { return "gateway_ports" }

// QuotaOrderRecord is the GORM persistence model for quota_orders.
type QuotaOrderRecord struct {
	ID            string       `gorm:"column:id;primaryKey"`
	TenantUID     string       `gorm:"column:tenant_uid;not null"`
	OrderKind     string       `gorm:"column:order_kind;not null"`
	PlanName      string       `gorm:"column:plan_name;not null"`
	Source        string       `gorm:"column:source;not null"`
	SourceRef     string       `gorm:"column:source_ref;not null;default:''"`
	Reason        string       `gorm:"column:reason;not null;default:''"`
	QuotaDelta    ResourceList `gorm:"column:quota_delta;serializer:json;type:jsonb;not null"`
	DurationDays  int          `gorm:"column:duration_days;not null"`
	AmountCents   int64        `gorm:"column:amount_cents;not null;default:0"`
	Currency      string       `gorm:"column:currency;not null;default:''"`
	State         string       `gorm:"column:state;not null;default:'Pending'"`
	PaidAt        *time.Time   `gorm:"column:paid_at"`
	ExpiresAt     *time.Time   `gorm:"column:expires_at"`
	AppliedAt     *time.Time   `gorm:"column:applied_at"`
	ExportedAt    *time.Time   `gorm:"column:exported_at"`
	PolicyVersion int64        `gorm:"column:policy_version;not null;default:0"`
	CreatedBy     string       `gorm:"column:created_by;not null;default:''"`
	CreatedAt     time.Time    `gorm:"column:created_at;not null;autoCreateTime"`
	UpdatedAt     time.Time    `gorm:"column:updated_at;not null;autoUpdateTime"`
}

func (QuotaOrderRecord) TableName() string { return "quota_orders" }

// QuotaRedeemCodeRecord is the GORM persistence model for quota_redeem_codes.
type QuotaRedeemCodeRecord struct {
	ID                  string     `gorm:"column:id;primaryKey"`
	CodeHash            string     `gorm:"column:code_hash;unique;not null"`
	CodeHint            string     `gorm:"column:code_hint;not null"`
	BatchName           string     `gorm:"column:batch_name;not null;default:''"`
	OrderKind           string     `gorm:"column:order_kind;not null"`
	PlanName            string     `gorm:"column:plan_name;not null"`
	DurationDays        int        `gorm:"column:duration_days;not null"`
	MaxRedemptions      int        `gorm:"column:max_redemptions;not null;default:1"`
	RedeemedCount       int        `gorm:"column:redeemed_count;not null;default:0"`
	RedeemedByTenantUID string     `gorm:"column:redeemed_by_tenant_uid;not null;default:''"`
	RedeemedOrderID     string     `gorm:"column:redeemed_order_id;not null;default:''"`
	RedeemedAt          *time.Time `gorm:"column:redeemed_at"`
	Disabled            bool       `gorm:"column:disabled;not null;default:false"`
	ExpiresAt           *time.Time `gorm:"column:expires_at"`
	CreatedBy           string     `gorm:"column:created_by;not null;default:''"`
	CreatedAt           time.Time  `gorm:"column:created_at;not null;autoCreateTime"`
}

func (QuotaRedeemCodeRecord) TableName() string { return "quota_redeem_codes" }

// EdgeNodeRecord is the GORM table model for tenant-scoped EdgeNode specs.
type EdgeNodeRecord struct {
	Tenant             string            `gorm:"column:tenant;primaryKey"`
	Name               string            `gorm:"column:name;primaryKey"`
	UID                string            `gorm:"column:uid;not null;uniqueIndex"`
	DisplayName        string            `gorm:"column:display_name;not null;default:''"`
	Platform           string            `gorm:"column:platform;not null;default:'desktop'"`
	AllowLobby         bool              `gorm:"column:allow_lobby;not null;default:false"`
	AllowRelay         bool              `gorm:"column:allow_relay;not null;default:false"`
	AllowRemoteControl bool              `gorm:"column:allow_remote_control;not null;default:false"`
	ResourceVersion    int64             `gorm:"column:resource_version;not null;default:1"`
	Generation         int64             `gorm:"column:generation;not null;default:1"`
	CreatedAt          time.Time         `gorm:"column:created_at;not null"`
	DeletedAt          *time.Time        `gorm:"column:deleted_at"`
	Labels             map[string]string `gorm:"column:labels;type:jsonb;serializer:json;not null;default:'{}'"`
	Annotations        map[string]string `gorm:"column:annotations;type:jsonb;serializer:json;not null;default:'{}'"`
}

func (EdgeNodeRecord) TableName() string { return "edge_nodes" }

// EdgeNodeStateRecord is the dedicated status child table decoupling statusVersion from resourceVersion.
type EdgeNodeStateRecord struct {
	Tenant            string               `gorm:"column:tenant;primaryKey"`
	Name              string               `gorm:"column:name;primaryKey"`
	Phase             string               `gorm:"column:phase;not null;default:'Offline'"`
	Connected         bool                 `gorm:"column:connected;not null;default:false"`
	ConnectionEpoch   int64                `gorm:"column:connection_epoch;not null;default:0"`
	ServerID          string               `gorm:"column:server_id;not null;default:''"`
	OS                string               `gorm:"column:os;not null;default:''"`
	Arch              string               `gorm:"column:arch;not null;default:''"`
	LastHeartbeatTime *time.Time           `gorm:"column:last_heartbeat_time"`
	Capabilities      EdgeCapabilities     `gorm:"column:capabilities;serializer:json;type:jsonb;not null"`
	Instances         []EdgeInstanceStatus `gorm:"column:instances;serializer:json;type:jsonb;not null"`
	StatusVersion     int64                `gorm:"column:status_version;not null;default:1"`
}

func (EdgeNodeStateRecord) TableName() string { return "edge_node_states" }

// RelayLeaseRecord is the GORM table model for tenant-scoped public relay port leases.
type RelayLeaseRecord struct {
	Tenant          string    `gorm:"column:tenant;primaryKey"`
	Name            string    `gorm:"column:name;primaryKey"`
	UID             string    `gorm:"column:uid;not null;uniqueIndex"`
	EdgeNodeName    string    `gorm:"column:edge_node_name;not null"`
	EdgeNodeUID     string    `gorm:"column:edge_node_uid;not null;default:''"`
	InstanceName    string    `gorm:"column:instance_name;not null"`
	Protocol        string    `gorm:"column:protocol;not null;uniqueIndex:idx_relay_host_proto_port"`
	LocalPort       int       `gorm:"column:local_port;not null"`
	GatewayName     string    `gorm:"column:gateway_name;not null;default:''"`
	RelayHost       string    `gorm:"column:relay_host;not null;uniqueIndex:idx_relay_host_proto_port"`
	RelayEndpoint   string    `gorm:"column:relay_endpoint;not null;default:''"`
	PublicPort      int       `gorm:"column:public_port;not null;uniqueIndex:idx_relay_host_proto_port"`
	MaxBandwidthBps int64     `gorm:"column:max_bandwidth_bps;not null;default:0"`
	MaxConnections  int       `gorm:"column:max_connections;not null;default:0"`
	ExpiresAt       time.Time `gorm:"column:expires_at;not null"`
	ResourceVersion int64     `gorm:"column:resource_version;not null;default:1"`
	CreatedAt       time.Time `gorm:"column:created_at;not null"`
}

func (RelayLeaseRecord) TableName() string { return "relay_leases" }

// LobbyRoomRecord is the GORM table model for PostgreSQL-backed online lobby rooms.
// Rooms remain visible while ExpiresAt > NOW() and are automatically renewed by EdgeNode heartbeats.
type LobbyRoomRecord struct {
	Name             string    `gorm:"column:name;primaryKey;size:128"`
	Title            string    `gorm:"column:title;not null;size:256"`
	AppName          string    `gorm:"column:app_name;not null;size:128;index"`
	AppDisplayName   string    `gorm:"column:app_display_name;not null;default:'';size:256"`
	OwnerUser        string    `gorm:"column:owner_user;not null;size:128;index"`
	HostDisplayName  string    `gorm:"column:host_display_name;not null;default:'';size:256"`
	Region           string    `gorm:"column:region;not null;default:'';size:64;index"`
	Protocol         string    `gorm:"column:protocol;not null;size:16"`
	Visibility       string    `gorm:"column:visibility;not null;default:'Public';size:32;index"`
	PlayersOnline    int       `gorm:"column:players_online;not null;default:0"`
	MaxPlayers       int       `gorm:"column:max_players;not null;default:10"`
	HasAccessCode    bool      `gorm:"column:has_access_code;not null;default:false;index"`
	AccessCodeHash   string    `gorm:"column:access_code_hash;type:text;not null;default:''"`
	HasGamePassword  bool      `gorm:"column:has_game_password;not null;default:false"`
	ModsJSON         string    `gorm:"column:mods_json;type:text;not null;default:''"`
	InvitedUsersJSON string    `gorm:"column:invited_users_json;type:text;not null;default:''"`
	PublicAddress    string    `gorm:"column:public_address;not null;default:'';size:256"`
	P2PJSON          string    `gorm:"column:p2p_json;type:text;not null;default:''"`
	ClientInstanceID string    `gorm:"column:client_instance_id;not null;default:'';size:128"`
	EdgeNodeUID      string    `gorm:"column:edge_node_uid;not null;default:'';size:64;index"`
	InstanceName     string    `gorm:"column:instance_name;not null;default:'';size:128;index"`
	ExpiresAt        time.Time `gorm:"column:expires_at;not null;index"`
	ResourceVersion  int64     `gorm:"column:resource_version;not null;default:1"`
	CreatedAt        time.Time `gorm:"column:created_at;not null"`
	UpdatedAt        time.Time `gorm:"column:updated_at;not null"`
}

func (LobbyRoomRecord) TableName() string { return "lobby_rooms" }

// SaveArchiveRecord is the GORM table model for tenant-scoped cloud save archives.
type SaveArchiveRecord struct {
	Tenant          string                 `gorm:"column:tenant;primaryKey"`
	Name            string                 `gorm:"column:name;primaryKey"`
	UID             string                 `gorm:"column:uid;not null;uniqueIndex"`
	DisplayName     string                 `gorm:"column:display_name;not null"`
	AppName         string                 `gorm:"column:app_name;not null;index:idx_save_archives_tenant_app"`
	AppDisplayName  string                 `gorm:"column:app_display_name;not null;default:''"`
	SourceKind      string                 `gorm:"column:source_kind;not null;default:'Upload'"`
	SourceName      string                 `gorm:"column:source_name;not null;default:''"`
	SourceNode      string                 `gorm:"column:source_node;not null;default:''"`
	FileName        string                 `gorm:"column:file_name;not null;default:''"`
	ObjectKey       string                 `gorm:"column:object_key;not null;default:''"`
	SizeBytes       int64                  `gorm:"column:size_bytes;not null;default:0"`
	ReservedBytes   int64                  `gorm:"column:reserved_bytes;not null;default:0"`
	SHA256          string                 `gorm:"column:sha256;not null;default:''"`
	Phase           string                 `gorm:"column:phase;not null;default:'Uploading';index:idx_save_archives_tenant_phase"`
	AllocationID    string                 `gorm:"column:allocation_id;not null;default:''"`
	Notes           string                 `gorm:"column:notes;not null;default:''"`
	CompletedAt     *time.Time             `gorm:"column:completed_at"`
	Summary         *SaveArchiveSummary    `gorm:"column:summary;type:jsonb;serializer:json"`
	Inspection      *SaveArchiveInspection `gorm:"column:inspection;type:jsonb;serializer:json"`
	ResourceVersion int64                  `gorm:"column:resource_version;not null;default:1"`
	CreatedAt       time.Time              `gorm:"column:created_at;not null"`
	Labels          map[string]string      `gorm:"column:labels;type:jsonb;serializer:json;not null;default:'{}'"`
	Annotations     map[string]string      `gorm:"column:annotations;type:jsonb;serializer:json;not null;default:'{}'"`
}

func (SaveArchiveRecord) TableName() string { return "save_archives" }

// TaskRecord is the GORM persistence model for core_tasks.
type TaskRecord struct {
	Tenant          string            `gorm:"column:tenant;primaryKey;default:''"`
	Name            string            `gorm:"column:name;primaryKey"`
	UID             string            `gorm:"column:uid;unique;not null"`
	Kind            string            `gorm:"column:kind;not null;index:idx_core_tasks_kind"`
	State           string            `gorm:"column:state;not null;default:'Active'"`
	CancelReason    string            `gorm:"column:cancel_reason;not null;default:''"`
	TargetKind      string            `gorm:"column:target_kind;not null;default:''"`
	TargetTenant    string            `gorm:"column:target_tenant;not null;default:''"`
	TargetName      string            `gorm:"column:target_name;not null;default:'';index:idx_core_tasks_target"`
	TargetSubTarget string            `gorm:"column:target_sub_target;not null;default:''"`
	RetryOf         string            `gorm:"column:retry_of;not null;default:''"`
	ResourceVersion int64             `gorm:"column:resource_version;not null;default:1"`
	Generation      int64             `gorm:"column:generation;not null;default:1"`
	CreatedAt       time.Time         `gorm:"column:created_at;not null;index:idx_core_tasks_created"`
	DeletedAt       *time.Time        `gorm:"column:deleted_at"`
	Finalizers      []string          `gorm:"column:finalizers;serializer:json;type:jsonb;not null;default:'[]'"`
	Labels          map[string]string `gorm:"column:labels;serializer:json;type:jsonb;not null;default:'{}'"`
	Annotations     map[string]string `gorm:"column:annotations;serializer:json;type:jsonb;not null;default:'{}'"`
}

func (TaskRecord) TableName() string { return "core_tasks" }

// TaskStateRecord is the GORM persistence model for core_task_states.
type TaskStateRecord struct {
	TaskUID            string             `gorm:"column:task_uid;primaryKey"`
	Version            int64              `gorm:"column:version;not null;default:1"`
	ObservedGeneration int64              `gorm:"column:observed_generation;not null;default:0"`
	Phase              string             `gorm:"column:phase;not null;default:'Pending';index:idx_core_task_states_phase"`
	Stage              string             `gorm:"column:stage;not null;default:''"`
	Progress           int32              `gorm:"column:progress;not null;default:0"`
	ProcessedBytes     int64              `gorm:"column:processed_bytes;not null;default:0"`
	TotalBytes         int64              `gorm:"column:total_bytes;not null;default:0"`
	SpeedBytesPerSec   int64              `gorm:"column:speed_bytes_per_sec;not null;default:0"`
	WorkerID           string             `gorm:"column:worker_id;not null;default:''"`
	LeaseUntil         *time.Time         `gorm:"column:lease_until"`
	StartedAt          *time.Time         `gorm:"column:started_at"`
	CancelRequestedAt  *time.Time         `gorm:"column:cancel_requested_at"`
	FinishedAt         *time.Time         `gorm:"column:finished_at"`
	ErrorCode          string             `gorm:"column:error_code;not null;default:''"`
	Message            string             `gorm:"column:message;not null;default:''"`
	ErrorDetail        string             `gorm:"column:error_detail;not null;default:''"`
	Conditions         []metav1.Condition `gorm:"column:conditions;serializer:json;type:jsonb;not null;default:'[]'"`
	UpdatedAt          time.Time          `gorm:"column:updated_at;not null"`
}

func (TaskStateRecord) TableName() string { return "core_task_states" }

// PlatformSettingRecord is the GORM persistence model for platform_settings.
type PlatformSettingRecord struct {
	Name            string            `gorm:"column:name;primaryKey"`
	UID             string            `gorm:"column:uid;unique;not null"`
	DataJSON        string            `gorm:"column:data_json;type:text;not null;default:'{}'"`
	EncryptedSecret string            `gorm:"column:encrypted_secret;type:text;not null;default:''"`
	UpdatedBy       string            `gorm:"column:updated_by;not null;default:''"`
	ResourceVersion int64             `gorm:"column:resource_version;not null;default:1"`
	CreatedAt       time.Time         `gorm:"column:created_at;not null"`
	UpdatedAt       time.Time         `gorm:"column:updated_at;not null"`
	Labels          map[string]string `gorm:"column:labels;serializer:json;type:jsonb;not null;default:'{}'"`
	Annotations     map[string]string `gorm:"column:annotations;serializer:json;type:jsonb;not null;default:'{}'"`
}

func (PlatformSettingRecord) TableName() string { return "platform_settings" }

// CloudBindingRecord is the strongly-typed GORM model for declarative CloudBinding specs (cloud_bindings).
type CloudBindingRecord struct {
	Name               string            `gorm:"column:name;primaryKey"`
	UID                string            `gorm:"column:uid;unique;not null"`
	CloudURL           string            `gorm:"column:cloud_url;not null"`
	DeviceName         string            `gorm:"column:device_name;not null;default:''"`
	AllowRemoteControl bool              `gorm:"column:allow_remote_control;not null;default:false"`
	AllowRelay         bool              `gorm:"column:allow_relay;not null;default:false"`
	AllowLobby         bool              `gorm:"column:allow_lobby;not null;default:false"`
	ResourceVersion    int64             `gorm:"column:resource_version;not null;default:1"`
	Generation         int64             `gorm:"column:generation;not null;default:1"`
	CreatedAt          time.Time         `gorm:"column:created_at;not null"`
	DeletedAt          *time.Time        `gorm:"column:deleted_at"`
	Finalizers         []string          `gorm:"column:finalizers;serializer:json;type:jsonb;not null"`
	Labels             map[string]string `gorm:"column:labels;serializer:json;type:jsonb;not null"`
	Annotations        map[string]string `gorm:"column:annotations;serializer:json;type:jsonb;not null"`
}

func (CloudBindingRecord) TableName() string { return "cloud_bindings" }

// CloudBindingStateRecord stores dynamic CloudBinding connection status and AES-256-GCM encrypted credentials.
type CloudBindingStateRecord struct {
	BindingUID              string             `gorm:"column:binding_uid;primaryKey"`
	Version                 int64              `gorm:"column:version;not null;default:1"`
	ObservedGeneration      int64              `gorm:"column:observed_generation;not null;default:0"`
	Phase                   string             `gorm:"column:phase;not null;default:'Pending'"`
	EdgeNodeUID             string             `gorm:"column:edge_node_uid;not null;default:''"`
	EdgeNodeName            string             `gorm:"column:edge_node_name;not null;default:''"`
	Tenant                  string             `gorm:"column:tenant;not null;default:''"`
	Username                string             `gorm:"column:username;not null;default:''"`
	VerificationURI         string             `gorm:"column:verification_uri;not null;default:''"`
	VerificationURIComplete string             `gorm:"column:verification_uri_complete;not null;default:''"`
	UserCode                string             `gorm:"column:user_code;not null;default:''"`
	ExpiresAt               *time.Time         `gorm:"column:expires_at"`
	LastHeartbeatAt         *time.Time         `gorm:"column:last_heartbeat_at"`
	Message                 string             `gorm:"column:message;not null;default:''"`
	EdgeTokenEnc            string             `gorm:"column:edge_token_enc;not null;default:''"`
	DeviceCodeEnc           string             `gorm:"column:device_code_enc;not null;default:''"`
	Conditions              []metav1.Condition `gorm:"column:conditions;serializer:json;type:jsonb;not null"`
	UpdatedAt               time.Time          `gorm:"column:updated_at;not null"`
}

func (CloudBindingStateRecord) TableName() string { return "cloud_binding_states" }
