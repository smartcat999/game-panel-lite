export interface ObjectMeta {
  name: string;
  tenant?: string;
  uid?: string;
  generation?: number;
  resourceVersion?: string;
  statusVersion?: string;
  creationTimestamp?: string;
  deletionTimestamp?: string;
  labels?: Record<string, string>;
  annotations?: Record<string, string>;
}

export interface KubeList<T> {
  metadata?: {
    continue?: string;
    totalCount?: number;
  };
  items?: T[];
}

export interface TenantQuota {
  cpu?: string;
  memory?: string;
  storage?: string;
  instances?: string;
  backups?: string;
  backupStorage?: string;
  relayTraffic?: string;
  relayBandwidth?: string;
  relayRooms?: string;
  p2pRooms?: string;
}

export interface TenantAlertRuleSpec {
  id: string;
  title: string;
  description: string;
  metric: string;
  threshold: number;
  forSeconds?: number;
  severity: "warning" | "critical";
  scope: string;
  enabled: boolean;
}

export interface TenantAlertChannelSpec {
  id: string;
  name: string;
  type: "feishu" | "dingtalk" | "wecom" | "slack" | "shoutrrr" | "webhook";
  url: string;
  secret?: string;
  consoleURL?: string;
  severity?: "all" | "critical";
  enabled: boolean;
  state?: "healthy" | "retrying" | "failed";
  retryCount?: number;
  lastDeliveryAt?: string;
  lastError?: string;
  nextRetryAt?: string;
}

export interface TenantAlertSilenceSpec {
  id: string;
  scope?: string;
  targetKind: "instances" | "nodes" | "gateways" | "*";
  targetName: string;
  ruleID?: string;
  reason?: string;
  createdBy?: string;
  startsAt?: string;
  expiresAt: string;
}

export type TenantBillingMode = "Manual" | "Subscription";

export interface TenantSubscriptionStatus {
  planName?: string;
  planDisplayName?: string;
  state?: "Trialing" | "Active" | "Grace" | "Suspended" | "None" | string;
  expiresAt?: string;
  graceUntil?: string;
  baseQuota?: TenantQuota;
  addonQuota?: TenantQuota;
  effectiveQuota?: TenantQuota;
  activeOrderIDs?: string[];
}

export interface TenantRelayQuotaStatus {
  period: string;
  tier: "free" | "vip" | string;
  usedBytes: number;
  limitBytes: number;
  trafficUnlimited?: boolean;
  maxBandwidthBps: number;
  bandwidthUnlimited?: boolean;
  maxLeases: number;
  roomsUnlimited?: boolean;
  p2pEnabled?: boolean;
  maxP2PRooms?: number;
  p2pUnlimited?: boolean;
  exhausted: boolean;
}

export interface Tenant {
  metadata: ObjectMeta;
  spec: {
    displayName?: string;
    type?: "Personal" | "Organization";
    locale?: "zh" | "en";
    billingMode?: TenantBillingMode;
    owner?: string;
    quota?: TenantQuota;
    unlimitedQuota?: string[];
    alertRules?: TenantAlertRuleSpec[];
    alertChannels?: TenantAlertChannelSpec[];
    platformAlertChannels?: TenantAlertChannelSpec[];
    alertSilences?: TenantAlertSilenceSpec[];
    platformAlertSilences?: TenantAlertSilenceSpec[];
  };
  status?: {
    observedGeneration?: number;
    phase?: string;
    usage?: TenantQuota;
    reserved?: TenantQuota;
    subscription?: TenantSubscriptionStatus;
    relay?: TenantRelayQuotaStatus;
  };
}

export interface ResourcePlanPrice {
  currency: string;
  amountCents: number;
  durationDays: number;
}

export interface ResourcePlanItem {
  metadata: ObjectMeta;
  displayName: string;
  description?: string;
  planKind: "Base" | "Addon" | string;
  quota: TenantQuota;
  sortOrder?: number;
  published: boolean;
  prices?: ResourcePlanPrice[];
}

export interface QuotaOrderItem {
  metadata: ObjectMeta;
  id: string;
  tenantUID: string;
  tenantName?: string;
  orderKind: "BasePlan" | "AddonPack" | string;
  planName: string;
  source: "Trial" | "Redeem" | "AdminGrant" | "Checkout" | string;
  sourceRef?: string;
  reason?: string;
  quotaDelta: TenantQuota;
  durationDays: number;
  amountCents: number;
  currency?: string;
  state: "Pending" | "Paid" | "Cancelled" | string;
  paidAt?: string;
  expiresAt?: string;
  appliedAt?: string;
  policyVersion?: number;
  createdBy?: string;
  createdAt?: string;
}

export interface RedeemCodeItem {
  metadata: ObjectMeta;
  id: string;
  codeHint: string;
  batchName?: string;
  orderKind: string;
  planName: string;
  durationDays: number;
  maxRedemptions: number;
  redeemedCount: number;
  redeemedByTenantUID?: string;
  redeemedOrderID?: string;
  redeemedAt?: string;
  disabled: boolean;
  expiresAt?: string;
  createdBy?: string;
  createdAt?: string;
}

export interface RedeemCodeBatchResponse {
  batchName?: string;
  orderKind: string;
  planName: string;
  durationDays: number;
  count: number;
  codes: Array<{ id: string; code: string; codeHint: string }>;
}

export interface QuotaPolicySnapshot {
  quota?: TenantQuota;
  unlimitedQuota?: string[];
  expiresAt?: string;
}

export interface QuotaPolicyChangeItem {
  metadata: ObjectMeta;
  changeKind: "Bootstrap" | "Subscription" | "AdminAdjust" | "Expiry" | string;
  fromVersion: number;
  toVersion: number;
  tenantResourceVersion: number;
  orderIDs?: string[];
  old: QuotaPolicySnapshot;
  target: QuotaPolicySnapshot;
}

export interface ReclaimTenantResponse {
  tenant: string;
  reclaimedCount: number;
  reclaimedInstances?: string[];
}

export interface RuntimeClass {
  metadata: ObjectMeta;
  handler: string;
  isDefault?: boolean;
  parameters?: Record<string, string>;
  scheduling?: {
    nodeSelector?: Record<string, string>;
  };
}

export interface NodeAddress {
  type: string;
  address: string;
}

export interface NodeItem {
  metadata: ObjectMeta;
  spec?: {
    unschedulable?: boolean;
    internalIP?: string;
    externalIP?: string;
    gatewayName?: string;
    allowedApps?: string[];
    reserved?: Record<string, string>;
  };
  status?: {
    observedGeneration?: number;
    phase?: string;
    addresses?: NodeAddress[];
    capacity?: Record<string, string>;
    allocatable?: Record<string, string>;
    reserved?: Record<string, string>;
    usage?: {
      cpuMillicores?: number;
      memoryBytes?: number;
      storageBytes?: number;
      networkRxBytesPerSec?: number;
      networkTxBytesPerSec?: number;
    };
    cachedArtifacts?: string[];
    cachedBlobs?: string[];
    warmImages?: string[];
    lastHeartbeatTime?: string;
    runtimes?: Array<{ name: string; handler?: string; ready?: boolean; version?: string }>;
    conditions?: Array<{
      type: string;
      status: string;
      reason?: string;
      message?: string;
      lastTransitionTime?: string;
    }>;
  };
}

export interface NodeMetricSample {
  timestamp: string;
  cpuMillicores: number;
  memoryBytes: number;
  storageBytes: number;
  networkRxBytesPerSec?: number;
  networkTxBytesPerSec?: number;
}

export interface InstancePort {
  name?: string;
  protocol?: string;
  targetPort: number;
  publishedPort?: number;
}

export interface InstanceFile {
  path: string;
  content: string;
}

export interface InstanceSchedule {
  id: string;
  name: string;
  action: "command" | "restart" | "backup";
  command?: string;
  intervalMinutes?: number;
  dailyAt?: string;
  retainCount?: number;
  enabled: boolean;
  createdAt?: string;
  manualTriggerAt?: string;
}

export interface InstanceScheduleStatus {
  id: string;
  runID?: string;
  scheduledFor?: string;
  claimedAt?: string;
  lastRunAt?: string;
  lastResult?: "Running" | "Unknown" | "Succeeded" | "Warning" | "Failed" | string;
  lastOutput?: string;
  stage?: string;
  progress?: number;
  startedAt?: string;
  finishedAt?: string;
}

export interface ArtifactRef {
  repository: string;
  package: string;
  version: string;
  targetPath?: string;
}

export interface InstanceAddon {
  repository: string;
  package: string;
  version: string;
  title?: string;
  installMode?:
    | "flat_dir"
    | "tmod_latest"
    | "dst_local_mods"
    | "workshop_tree"
    | "bepinex"
    | "oxide"
    | "sml"
    | "cs2_plugin"
    | "cs2_workshop"
    | "7dtd_mod"
    | "palworld_mod"
    | "corekeeper_mod"
    | "unturned_workshop"
    | "gmod_workshop"
    | "ark_workshop"
    | "soulmask_workshop"
    | "conan_workshop"
    | "necesse_workshop"
    | "factorio_mod"
    | "vintagestory_mod"
    | "barotrauma_workshop"
    | "eco_mod"
    | "starbound_workshop"
    | "bohemia_workshop"
    | string;
  targetDir?: string;
  disabled?: boolean;
  config?: Record<string, string>;
}

export interface InstanceBackupAddon {
  repository?: string;
  package: string;
  version?: string;
  title?: string;
  installMode?: string;
  targetDir?: string;
  archivePath?: string;
  disabled?: boolean;
  configCount?: number;
  scopes?: string[];
}

export interface InstanceBackupSnapshot {
  capturedAt?: string;
  appName?: string;
  serverVersion?: string;
  configCount?: number;
  addonCount?: number;
  addons?: InstanceBackupAddon[];
}

export interface InstanceBackupSaveConfirmation {
  status?: "Confirmed" | "Unconfirmed" | string;
  expectedShards?: string[];
  confirmedShards?: string[];
  unconfirmedShards?: string[];
  warning?: string;
}

export interface InstanceBackupInspectionSummary {
  schemaVersion?: number;
  phase?: string;
  archiveFormat?: string;
  fileCount?: number;
  uncompressedBytes?: number;
  recommendedSource?: string;
  extractedAddons?: InstanceBackupAddon[];
}

export interface InstanceBackupRecord {
  uid?: string;
  operationID?: string;
  allocationID?: string;
  imported?: boolean;
  phase?:
    | "PendingQuota"
    | "Ready"
    | "Uploading"
    | "Unknown"
    | "Inspecting"
    | "InspectFailed"
    | "Completed"
    | "Restoring"
    | "Deleting"
    | string;
  reservedBytes?: number;
  path: string;
  sizeBytes?: number;
  sha256?: string;
  completedAt?: string;
  taskID?: string;
  stage?: string;
  progress?: number;
  processedBytes?: number;
  totalBytes?: number;
  speedBytesPerSec?: number;
  startedAt?: string;
  message?: string;
  lastRestoreTaskID?: string;
  lastRestoreResult?: "Running" | "Succeeded" | "Failed" | string;
  lastRestoreMessage?: string;
  lastRestoreAt?: string;
  restoreSourcePath?: string;
  restoreTargetPath?: string;
  restoreReplace?: boolean;
  saveConfirmation?: InstanceBackupSaveConfirmation;
  snapshot?: InstanceBackupSnapshot;
  inspection?: InstanceBackupInspectionSummary;
}

export interface InstanceItem {
  metadata: ObjectMeta;
  spec: {
    runtimeClassName?: string;
    nodeName?: string;
    state?: "Running" | "Stopped";
    image?: string;
    command?: string[];
    args?: string[];
    workingDir?: string;
    serverArtifact?: ArtifactRef;
    addons?: InstanceAddon[];
    /** apiserver models env as a plain map (InstanceSpec.Env map[string]string). */
    env?: Record<string, string>;
    files?: InstanceFile[];
    ports?: InstancePort[];
    resources?: {
      requests?: Record<string, string>;
      limits?: Record<string, string>;
    };
    backupPolicy?: {
      enabled?: boolean;
      intervalHours?: number;
      retentionCount?: number;
      subtree?: string;
      anchorFiles?: string[];
      replaceOnRestore?: boolean;
      backupRequiresStop?: boolean;
      preBackupCommand?: string;
      postBackupCommand?: string;
      consoleDelivery?: string;
    };
    schedules?: InstanceSchedule[];
    metrics?: AppMetricSpec[];
  };
  status?: {
    observedGeneration?: number;
    phase?: string;
    runtimeID?: string;
    startedAt?: string;
    message?: string;
    endpoint?: {
      hostIP?: string;
      ports?: InstancePort[];
    };
    usage?: {
      cpuMillicores?: number;
      memoryBytes?: number;
      storageBytes?: number;
      networkRxBytesPerSec?: number;
      networkTxBytesPerSec?: number;
      customMetrics?: InstanceCustomMetric[];
    };
    backups?: InstanceBackupRecord[];
    scheduleStatuses?: InstanceScheduleStatus[];
    resourceControl?: {
      stage?: string;
      suspended?: boolean;
      approvedResources?: Record<string, string>;
      initialResources?: Record<string, string>;
    };
    conditions?: Array<{
      type: string;
      status: string;
      reason?: string;
      message?: string;
      lastTransitionTime?: string;
    }>;
  };
}

export interface UserItem {
  metadata: ObjectMeta;
  spec: {
    email?: string;
    displayName?: string;
    state?: string;
  };
}

export interface UserMessageItem {
  metadata: ObjectMeta;
  category: "system" | "alert" | "member" | "backup" | "quota" | string;
  title: string;
  content: string;
  workspace?: string;
  actionUrl?: string;
  actionLabel?: string;
  read: boolean;
  timestamp: string;
}

export interface PolicyRule {
  apiGroups?: string[];
  resources?: string[];
  verbs?: string[];
  resourceNames?: string[];
}

export interface GlobalRoleItem {
  metadata: ObjectMeta;
  description?: string;
  rules?: PolicyRule[];
}

export interface GlobalRoleBindingItem {
  metadata: ObjectMeta;
  roleRef: { name: string };
  subjects?: Array<{ kind: string; name: string }>;
}

export interface FileEntry {
  name: string;
  path?: string;
  isDir?: boolean;
  size?: number;
  modTime?: string;
}

export interface AuditEventItem {
  metadata: ObjectMeta;
  actor: string;
  verb: string;
  apiGroup?: string;
  resource: string;
  subresource?: string;
  resourceName?: string;
  action?: string;
  targetName?: string;
  attributes?: Record<string, string>;
  statusCode: number;
  clientIP?: string;
  requestID?: string;
  timestamp: string;
}

export interface AlertItem {
  metadata: ObjectMeta;
  title: string;
  summary: string;
  severity: "critical" | "warning";
  state: "firing" | "resolved";
  scope: "platform" | "tenant";
  resource: string;
  targetName: string;
  value?: string;
  condition?: string;
  startsAt: string;
  silenced?: boolean;
  silencedUntil?: string;
  silenceID?: string;
}

export interface PlatformLogEntry {
  metadata: ObjectMeta;
  timestamp: string;
  level: string;
  service: string;
  message: string;
  fields?: Record<string, string>;
}

export interface AppConfigOption {
  value: string;
  label: string;
  labelEn?: string;
}

export interface AppConfigField {
  name: string;
  label: string;
  labelEn?: string;
  type: "text" | "password" | "number" | "select" | "boolean";
  group?: string;
  required?: boolean;
  default?: string;
  min?: number;
  max?: number;
  step?: number;
  options?: AppConfigOption[];
  optionsSource?: "addon_maps" | string;
  help?: string;
  helpEn?: string;
  envKey?: string;
  fileTarget?: string;
}

export interface AppConfigPreset {
  id: string;
  name: string;
  description?: string;
  values: Record<string, string>;
}

export interface AppFileTemplate {
  path: string;
  content: string;
}

export interface AppConsoleParam {
  name: string;
  label: string;
  type?: "text" | "number" | "select";
  defaultValue?: string;
  options?: AppConfigOption[];
  optionsSource?: "addon_maps" | string;
}

export interface AppConsoleAction {
  id: string;
  title: string;
  group?: string;
  command: string;
  starred?: boolean;
  danger?: boolean;
  params?: AppConsoleParam[];
}

export interface AppConsoleTarget {
  id: string;
  label: string;
  format?: string;
  enabledField?: string;
}

export interface AppStoragePolicy {
  backupSubtree?: string;
  replaceOnRestore?: boolean;
  backupRequiresStop?: boolean;
  preBackupCommand?: string;
  postBackupCommand?: string;
  regeneratePaths?: string[];
}

export interface AppMetricItemAction {
  id: string;
  title: string;
  command: string;
  danger?: boolean;
}

export interface AppMetricSpec {
  id: string;
  label: string;
  unit?: string;
  mode: "regex_value" | "regex_count" | "log_delta" | string;
  source?: "stdin_log" | "exec" | "file" | string;
  filePath?: string;
  probeCommand?: string;
  intervalSec?: number;
  pattern?: string;
  incPattern?: string;
  decPattern?: string;
  resetPattern?: string;
  maxConfigKey?: string;
  maxValue?: string;
  itemPattern?: string;
  bindParam?: string;
  quickActionIds?: string[];
  itemActions?: AppMetricItemAction[];
}

export interface InstanceCustomMetric {
  id: string;
  label: string;
  unit?: string;
  value: number;
  display: string;
  max?: string;
  items?: string[];
  bindParam?: string;
  quickActionIds?: string[];
  itemActions?: AppMetricItemAction[];
}

export interface AppServerBinding {
  repository: string;
  package: string;
  targetPath?: string;
}

export interface AppAddonBinding {
  repository: string;
  installMode:
    | "flat_dir"
    | "tmod_latest"
    | "dst_local_mods"
    | "workshop_tree"
    | "bepinex"
    | "oxide"
    | "sml"
    | "cs2_plugin"
    | "cs2_workshop"
    | "7dtd_mod"
    | "palworld_mod"
    | "corekeeper_mod"
    | "unturned_workshop"
    | "gmod_workshop"
    | "ark_workshop"
    | "soulmask_workshop"
    | "conan_workshop"
    | "necesse_workshop"
    | "factorio_mod"
    | "vintagestory_mod"
    | "barotrauma_workshop"
    | "eco_mod"
    | "starbound_workshop"
    | "bohemia_workshop"
    | string;
  targetDir: string;
  label?: string;
  additional?: AppAddonBinding[];
}

export interface AppItem {
  metadata: ObjectMeta;
  displayName: string;
  tagline?: string;
  summary?: string;
  category?: string;
  coverImage?: string;
  image: string;
  imageTemplate?: string;
  versions?: string[];
  recommendedVersion?: string;
  serverBinding?: AppServerBinding;
  addonBinding?: AppAddonBinding;
  runtimeClassName?: string;
  preStartCommand?: string;
  startupCommand?: string;
  preStopCommand?: string;
  command?: string[];
  workingDir?: string;
  ports?: InstancePort[];
  env?: Record<string, string>;
  recommendedPlan?: string;
  resources?: Record<string, string>;
  configSchema?: AppConfigField[];
  configPresets?: AppConfigPreset[];
  fileTemplates?: AppFileTemplate[];
  consoleDelivery?: string;
  consoleTargets?: AppConsoleTarget[];
  consoleActions?: AppConsoleAction[];
  storagePolicy?: AppStoragePolicy;
  metrics?: AppMetricSpec[];
  capabilities?: string[];
  published: boolean;
  builtIn?: boolean;
}

export type PrewarmJobPhase = "Pending" | "Running" | "Succeeded" | "Failed" | string;

export interface PrewarmNodeStatus {
  nodeName: string;
  phase: PrewarmJobPhase;
  message?: string;
  completedAt?: string;
}

export interface PrewarmJobItem {
  metadata: ObjectMeta;
  spec: {
    nodeNames?: string[];
    nodeSelector?: Record<string, string>;
    artifacts?: ArtifactRef[];
    images?: string[];
  };
  status?: {
    observedGeneration?: number;
    phase?: PrewarmJobPhase;
    targetNodes?: number;
    readyNodes?: number;
    failedNodes?: number;
    nodes?: PrewarmNodeStatus[];
    conditions?: Array<{
      type: string;
      status: string;
      reason?: string;
      message?: string;
      lastTransitionTime?: string;
    }>;
  };
}

export interface CoreTask {
  metadata: ObjectMeta;
  spec: {
    kind: "Backup" | "Restore" | "Schedule" | "Prewarm" | string;
    state: "Active" | "Cancelled" | string;
    cancelReason?: string;
    targetRef: {
      kind: string;
      name: string;
      subTarget?: string;
    };
    retryOf?: string;
  };
  status?: {
    observedGeneration?: number;
    phase?: "Pending" | "Running" | "Cancelling" | "Cancelled" | "Succeeded" | "Failed" | string;
    stage?: string;
    progress?: number;
    processedBytes?: number;
    totalBytes?: number;
    speedBytesPerSec?: number;
    workerID?: string;
    leaseUntil?: string;
    startedAt?: string;
    cancelRequestedAt?: string;
    finishedAt?: string;
    errorCode?: string;
    message?: string;
    errorDetail?: string;
  };
}

// -------------------------------------------- registry.gamepanel.io/v1 types

export interface RegistryUpstream {
  metadata: ObjectMeta;
  provider:
    | "papermc"
    | "purpur"
    | "vanilla"
    | "fabricmc"
    | "neoforge"
    | "forge"
    | "openttd"
    | "factorio"
    | "factoriomods"
    | "vintagestorymods"
    | "mindustrymods"
    | "modrinth"
    | "thunderstore"
    | "umod"
    | "ficsit"
    | "cs2plugins"
    | "sevendaysmods"
    | "modio"
    | "steam"
    | "http"
    | string;
  endpoint?: string;
  proxyURL?: string;
  steamAppId?: number;
  modrinthLoader?: string;
  modrinthProjectType?: string;
  apiKey?: string;
  rateLimitRps?: number;
}

export interface RegistryRepositoryRetentionPolicy {
  maxVersionsPerPackage?: number;
  maxAgeDays?: number;
}

export interface RegistryRepository {
  metadata: ObjectMeta;
  spec: {
    displayName?: string;
    description?: string;
    mode: "Hosted" | "Proxy" | "Virtual" | string;
    format:
      | "server_package"
      | "workshop_mod"
      | "modrinth_addon"
      | "thunderstore_mod"
      | "umod_plugin"
      | "ficsit_mod"
      | "cs2_plugin"
      | "sevendays_mod"
      | "modio_mod"
      | "factorio_mod"
      | "vintagestory_mod"
      | "mindustry_mod"
      | "generic"
      | string;
    upstreamName?: string;
    memberRepos?: string[];
    publicRead?: boolean;
    retentionPolicy?: RegistryRepositoryRetentionPolicy;
  };
  status?: {
    observedGeneration?: number;
    phase?: string;
    packageCount?: number;
    artifactCount?: number;
    storageBytes?: number;
    lastSyncedAt?: string;
  };
}

export interface RegistryPackageDependency {
  package: string;
  title?: string;
}

export interface AddonConfigOption {
  label: string;
  value: string;
  valueType?: "string" | "number" | "boolean";
  description?: string;
}

export interface AddonConfigField {
  name: string;
  label: string;
  description?: string;
  type: "boolean" | "number" | "select" | "text";
  default?: string;
  defaultType?: "string" | "number" | "boolean";
  min?: number;
  max?: number;
  step?: number;
  options?: AddonConfigOption[];
}

export interface RegistryPackage {
  metadata: ObjectMeta;
  repository: string;
  package: string;
  title: string;
  summary?: string;
  description?: string;
  author?: string;
  iconUrl?: string;
  galleryUrls?: string[];
  sourceUrl?: string;
  downloads?: number;
  sizeBytes?: number;
  latestVersion?: string;
  availableVersions?: string[];
  updatedAt?: string;
  tags?: string[];
  modIds?: string[];
  mapFolders?: string[];
  dependencies?: RegistryPackageDependency[];
  configSchema?: AddonConfigField[];
  cachedArtifacts?: RegistryArtifact[];
}

export interface RegistryInfoResponse {
  version: string;
  edition?: string;
  mode?: string;
  anonymousAccess?: string;
  authenticatedPullThrough?: string;
  authRequired?: boolean;
  callerAuthenticated?: boolean;
  callerPullThrough?: boolean;
  repositoryCount?: number;
  artifactCount?: number;
  cachedPackageCount?: number;
  totalSizeBytes?: number;
  cachedRepositories?: string[];
}

export interface RegistryBlobDescriptor {
  digest: string;
  sizeBytes: number;
  mediaType?: string;
  archiveFormat?: "raw" | "tar.gz" | "zip" | "jar" | "tmod" | string;
  fileName?: string;
}

export interface RegistryArtifact {
  metadata: ObjectMeta;
  spec: {
    repository: string;
    package: string;
    version: string;
    sourceURL?: string;
    archiveFormat?: string;
    targetPath?: string;
    gameVersions?: string[];
    loaders?: string[];
    descriptor?: RegistryBlobDescriptor;
  };
  status?: {
    observedGeneration?: number;
    phase?: "Pending" | "Syncing" | "Ready" | "Failed" | "Cancelled" | "Deleting" | string;
    stage?:
      | "Queued"
      | "Resolving"
      | "Downloading"
      | "Archiving"
      | "Uploading"
      | "Completed"
      | "Failed"
      | "Cancelled"
      | string;
    progress?: number;
    processedBytes?: number;
    totalBytes?: number;
    speedBytesPerSec?: number;
    startedAt?: string;
    build?: string;
    descriptor?: RegistryBlobDescriptor;
    modIds?: string[];
    mapFolders?: string[];
    dependencies?: RegistryPackageDependency[];
    configSchema?: AddonConfigField[];
    publishedAt?: string;
    changelog?: string;
    upstreamURL?: string;
    syncedAt?: string;
    activeTaskID?: string;
    latestTaskID?: string;
    message?: string;
    errorDetail?: string;
  };
}

export interface RegistryTask {
  metadata: ObjectMeta;
  spec: {
    kind: "ArtifactSync" | string;
    state: "Active" | "Cancelled" | string;
    cancelReason?: string;
    targetRef: {
      kind: string;
      name: string;
      repository?: string;
      package?: string;
      version?: string;
    };
    retryOf?: string;
  };
  status?: {
    observedGeneration?: number;
    phase?: "Pending" | "Running" | "Cancelling" | "Cancelled" | "Succeeded" | "Failed" | string;
    stage?: string;
    progress?: number;
    processedBytes?: number;
    totalBytes?: number;
    speedBytesPerSec?: number;
    workerID?: string;
    leaseUntil?: string;
    startedAt?: string;
    cancelRequestedAt?: string;
    finishedAt?: string;
    errorCode?: string;
    message?: string;
    errorDetail?: string;
  };
}

export interface RegistryBlob {
  metadata: ObjectMeta;
  digest: string;
  sizeBytes: number;
  mediaType?: string;
  objectKey: string;
  refCount: number;
}

export interface RegistryBlobUploadPart {
  partNumber: number;
  url?: string;
  etag?: string;
}

export interface RegistryBlobUpload {
  metadata: ObjectMeta;
  digest?: string;
  sizeBytes: number;
  mediaType?: string;
  fileName?: string;
  objectKey?: string;
  uploadID?: string;
  partSize?: number;
  parts?: RegistryBlobUploadPart[];
  presignedURL?: string;
  expiresAt?: string;
  uploadState?: string;
}

export interface RegistryReplicationPolicy {
  metadata: ObjectMeta;
  repository: string;
  enabled: boolean;
  mode: "TrackReleases" | "TopPopular" | "ExplicitPackages" | string;
  intervalMinutes?: number;
  topN?: number;
  packages?: string[];
  gameVersion?: string;
  lastRunAt?: string;
  lastMessage?: string;
}

export interface InstanceMeteringItem {
  name: string;
  game?: string;
  runtimeClassName?: string;
  nodeName?: string;
  phase: string;
  cpu: string;
  memory: string;
  storage: string;
  runningHours: number;
  cpuCoreHours: number;
  memoryGiBHours: number;
  storageGiBHours: number;
  backupCount: number;
  backupBytes: number;
  startedAt?: string;
}

export interface MeteringCloudEventRecord {
  id: string;
  type: string;
  subject: string;
  timestamp: string;
  phase?: string;
  cpu?: string;
  memory?: string;
  storage?: string;
}

export interface TenantMeteringItem {
  metadata: ObjectMeta;
  displayName: string;
  type?: "Personal" | "Organization";
  owner?: string;
  window: string;
  phase?: string;
  activeInstances: number;
  totalInstances: number;
  allocatedCPU: string;
  allocatedMemory: string;
  allocatedStorage: string;
  quotaCPU: string;
  quotaMemory: string;
  quotaStorage: string;
  cpuCoreHours: number;
  memoryGiBHours: number;
  storageGiBHours: number;
  backupCount: number;
  backupStorageBytes: number;
  cloudEventsCount: number;
  instances?: InstanceMeteringItem[];
  recentCloudEvents?: MeteringCloudEventRecord[];
}

export type GatewayProvider = "direct" | "envoy" | "tencent-clb" | "aliyun-nlb" | string;

export interface GatewayPortRange {
  min: number;
  max: number;
}

export interface GatewayRelayRuntimeSummary {
  state?: "Connected" | "Disconnected" | string;
  peer?: string;
  activeLeases?: number;
  activeTcpConnections?: number;
  activeUdpSessions?: number;
  networkRxBytesPerSec?: number;
  networkTxBytesPerSec?: number;
  lastSeenTime?: string;
}

export interface GatewayRuntimeSummary {
  state?: "Connected" | "Disconnected" | "Degraded" | "Ready" | "Disabled" | string;
  connectedReplicas?: number;
  connectedPeers?: string[];
  snapshotVersion?: string;
  ackedVersion?: string;
  lastSyncError?: string;
  lastSeenTime?: string;
  networkRxBytesPerSec?: number;
  networkTxBytesPerSec?: number;
  activeTcpConnections?: number;
  activeUdpSessions?: number;
  udpDroppedDatagrams?: number;
  upstreamConnectFailures?: number;
  relay?: GatewayRelayRuntimeSummary;
}

export interface GatewayMetricSample {
  timestamp: string;
  networkRxBytesPerSec: number;
  networkTxBytesPerSec: number;
  activeTcpConnections: number;
  activeUdpSessions: number;
  udpDroppedDatagrams: number;
  upstreamConnectFailures: number;
}

export interface GatewayMetricsResponse {
  metadata: ObjectMeta;
  runtime?: GatewayRuntimeSummary;
  samples: GatewayMetricSample[];
}

export interface P2PSignalSample {
  timestamp: string;
  forwardedBytesPerSec: number;
  activeRooms: number;
  directRatePercent: number;
}

export interface P2PPeerTelemetry {
  name?: string;
  linkMode?: string;
  tunnelProto?: string;
  natType?: string;
  latencyMs?: number;
  lossRate?: number;
  rxBytesPerSec?: number;
  txBytesPerSec?: number;
}

export interface P2PActiveRoomItem {
  lobbyName?: string;
  title: string;
  ownerUser?: string;
  appDisplayName?: string;
  networkName: string;
  directPeers: number;
  relayPeers: number;
  avgLatencyMs?: number;
  lossRate?: number;
  createdAt?: string;
  peers?: P2PPeerTelemetry[];
  forwardedBytesPerSec: number;
  forwardedBytesTotal: number;
  queueFullTotal: number;
}

export interface GatewayProbeCheck {
  name: string;
  target: string;
  ok: boolean;
  latencyMs?: number;
  detail?: string;
}

export interface GatewayProbeResult {
  checkedAt: string;
  checks: GatewayProbeCheck[];
}

export interface GatewayP2PLogsResponse {
  updatedAt?: string;
  lines: string[];
}

export interface P2PAlertRuleStatus {
  id: string;
  title: string;
  healthy: boolean;
  message?: string;
}

export interface GatewayP2PMetricsResponse {
  metadata: ObjectMeta;
  healthy: boolean;
  draining?: boolean;
  nodeName?: string;
  address?: string;
  signalPort?: number;
  engineVersion?: string;
  uptimeSeconds?: number;
  activeRooms: number;
  onlinePeers: number;
  directPeers: number;
  relayPeers: number;
  directRatePercent: number;
  medianDirectLatencyMs?: number;
  processMemoryBytes?: number;
  processCpuPercent?: number;
  forwardedBytesPerSec: number;
  bandwidthLimitBytesPerSec?: number;
  todayForwardedBytes: number;
  queueFullTotal: number;
  lastSeenTime?: string;
  samples: P2PSignalSample[];
  rooms: P2PActiveRoomItem[];
  alerts: P2PAlertRuleStatus[];
}

export interface GatewayRelayConfig {
  enabled: boolean;
  draining?: boolean;
  endpoint?: string;
  portRange?: GatewayPortRange;
}

export interface GatewayP2PConfig {
  enabled: boolean;
  port?: number;
  draining?: boolean;
  relayMode?: "auto" | "coordinate-only" | string;
  bandwidthLimitMB?: number;
}

export interface GatewayItem {
  metadata: ObjectMeta;
  provider: GatewayProvider;
  address: string;
  region?: string;
  portRange?: GatewayPortRange;
  maxPorts?: number;
  parameters?: Record<string, string>;
  relay?: GatewayRelayConfig;
  p2p?: GatewayP2PConfig;
  disabled?: boolean;
  runtime?: GatewayRuntimeSummary;
}

export type ExposurePhase = "Pending" | "Programmed" | "Releasing" | "Failed" | string;

export interface ExposurePort {
  name: string;
  protocol: string;
  targetPort: number;
  nodePort: number;
  publishedPort: number;
}

export interface ExposureItem {
  metadata: ObjectMeta;
  spec: {
    instanceName: string;
    instanceUID: string;
    attemptID: string;
    nodeName: string;
    nodeUID: string;
    backendAddress: string;
    gatewayName: string;
    gatewayUID: string;
    provider: GatewayProvider;
    hostname?: string;
    ports: ExposurePort[];
  };
  status?: {
    observedGeneration?: number;
    phase?: ExposurePhase;
    host?: string;
    providerRefs?: Record<string, string>;
    dnsRecordRefs?: Record<string, string>;
    conditions?: Array<{
      type: string;
      status: string;
      reason?: string;
      message?: string;
      lastTransitionTime?: string;
    }>;
  };
}



export interface EdgeCapabilities {
  allowLobby: boolean;
  allowRelay: boolean;
  allowRemoteControl: boolean;
}

export interface EdgeInstancePort {
  name: string;
  port: number;
  protocol: string;
}

export interface EdgeInstanceStatus {
  name: string;
  displayName: string;
  appName: string;
  appDisplayName?: string;
  phase: "Running" | "Stopped" | "Starting" | "Stopping" | "Failed" | string;
  playersOnline: number;
  maxPlayers: number;
  ports?: EdgeInstancePort[];
  relayEnabled?: boolean;
  lobbyPublished?: boolean;
  lobbyTitle?: string;
}

export interface EdgeNodeItem {
  metadata: ObjectMeta;
  spec: {
    displayName?: string;
    platform?: "desktop" | "lite" | string;
    allowLobby?: boolean;
    allowRelay?: boolean;
    allowRemoteControl?: boolean;
  };
  status?: {
    phase?: "Online" | "Offline" | string;
    connected?: boolean;
    connectionEpoch?: number;
    serverId?: string;
    os?: string;
    arch?: string;
    lastHeartbeatTime?: string;
    capabilities?: EdgeCapabilities;
    instances?: EdgeInstanceStatus[];
  };
}

export interface EdgeNodeLogResult {
  runId: number;
  nextCursor: number;
  lines: string[];
}

export interface EdgeNodeBackupResult {
  backupId: string;
  sizeBytes?: number;
}

export interface RelayLeaseItem {
  metadata: ObjectMeta;
  edgeNodeName: string;
  edgeNodeUid?: string;
  instanceName: string;
  protocol: string;
  localPort: number;
  gatewayName?: string;
  relayHost?: string;
  relayEndpoint?: string;
  publicPort?: number;
  publicAddress?: string;
  maxBandwidthBps?: number;
  maxConnections?: number;
  expiresAt?: string;
}

export interface LobbyRoomItem {
  metadata: ObjectMeta;
  title: string;
  appName: string;
  appDisplayName?: string;
  ownerUser?: string;
  hostDisplayName?: string;
  region?: string;
  protocol?: string;
  playersOnline: number;
  maxPlayers: number;
  hasAccessCode: boolean;
  publicAddress?: string;
  expiresAt?: string;
}

export interface LobbyJoinResult {
  publicAddress: string;
  protocol: string;
  title: string;
  appName: string;
  notice?: string;
}

export interface DeviceAuthorizationItem {
  metadata: ObjectMeta;
  scope?: "user" | "edgenode" | string;
  deviceName?: string;
  platform?: string;
  userCode?: string;
  verificationUri?: string;
  intervalSeconds?: number;
  expiresAt?: string;
  status?: "Pending" | "Approved" | "Denied" | "Consumed" | "Expired" | string;
  approvedBy?: string;
  tenant?: string;
  edgeNodeName?: string;
  edgeNodeUid?: string;
}

export interface FriendshipItem {
  metadata: ObjectMeta;
  userA?: string;
  userB?: string;
  friendUser?: string;
}

export interface FriendRequestItem {
  metadata: ObjectMeta;
  fromUser?: string;
  toUser: string;
  note?: string;
  status?: "Pending" | "Accepted" | "Ignored" | string;
}

export interface SaveArchiveSummary {
  archiveFormat?: string;
  fileCount?: number;
  uncompressedBytes?: number;
  modCount?: number;
  configCount?: number;
  inspectPhase?: "Pending" | "Completed" | "Failed" | "Skipped" | string;
}

export interface SaveArchiveConfigItem {
  key: string;
  label?: string;
  group?: string;
  value?: string;
  secret?: boolean;
  hasValue?: boolean;
}

export interface SaveArchiveAddonItem {
  id?: string;
  name: string;
  version?: string;
  scope?: string;
}

export interface SaveArchiveInspection {
  phase?: "Pending" | "Completed" | "Failed" | "Skipped" | string;
  reason?: string;
  message?: string;
  inspectedAt?: string;
  archiveFormat?: string;
  fileCount?: number;
  uncompressedBytes?: number;
  archiveDirectories?: string[];
  configItems?: SaveArchiveConfigItem[];
  addons?: SaveArchiveAddonItem[];
}

export interface SaveArchiveItem {
  metadata: ObjectMeta;
  displayName: string;
  tenantDisplayName?: string;
  appName: string;
  appDisplayName?: string;
  sourceKind: "DesktopRoom" | "CloudInstance" | "Upload" | string;
  sourceName?: string;
  sourceNode?: string;
  fileName?: string;
  objectKey?: string;
  sizeBytes: number;
  reservedBytes?: number;
  sha256?: string;
  phase: "Uploading" | "Ready" | "Failed" | string;
  notes?: string;
  completedAt?: string;
  summary?: SaveArchiveSummary;
  inspection?: SaveArchiveInspection;
  uploadURL?: string;
  downloadURL?: string;
  expiresAt?: string;
}

export interface StorageSettingSpec {
  mode?: "embedded" | "external" | "disabled" | string;
  endpoint?: string;
  publicEndpoint?: string;
  region?: string;
  bucket?: string;
  accessKey?: string;
  secretKey?: string;
  secretKeyConfigured?: boolean;
  secretKeyHint?: string;
  usePathStyle?: boolean;
  presignTTLSeconds?: number;
  embeddedAvailable?: boolean;
}

export interface ObservabilitySettingSpec {
  prometheusURL?: string;
  alertmanagerURL?: string;
  victoriaLogsURL?: string;
  auditLevel?: "Metadata" | "Request" | "RequestResponse" | string;
  localMetricsEnabled?: boolean;
}

export interface RegistrySettingSpec {
  mode?: "embedded" | "external" | string;
  endpoint?: string;
  authMode?: "none" | "token" | "cloudBinding" | string;
  token?: string;
  tokenConfigured?: boolean;
  tokenHint?: string;
  anonymousAccess?: "disabled" | "catalogOnly" | "cacheOnly" | "pullThrough" | string;
  authenticatedPullThrough?: "enabled" | "cacheOnly" | string;
}

export type RegistryTokenScope = "pull" | "push" | "admin";

export interface RegistryTokenItem {
  metadata: ObjectMeta;
  displayName?: string;
  tokenPrefix?: string;
  token?: string;
  scopes: RegistryTokenScope[];
  repositories?: string[];
  allowPullThrough?: boolean | null;
  disabled?: boolean;
  expiresAt?: string;
  lastUsedAt?: string;
  createdBy?: string;
}

export interface MailSettingSpec {
  provider?: "disabled" | "resend" | "smtp" | string;
  fromEmail?: string;
  fromName?: string;
  resendEndpoint?: string;
  smtpHost?: string;
  smtpPort?: number;
  smtpUsername?: string;
  smtpTLSMode?: "ssl" | "starttls" | "none" | string;
  secret?: string;
  secretConfigured?: boolean;
  secretHint?: string;
  testTo?: string;
  allowSelfRegister?: boolean;
}

export interface PlatformSettingItem {
  metadata: ObjectMeta;
  source?: "default" | "env" | "database" | string;
  locked?: boolean;
  storage?: StorageSettingSpec;
  observability?: ObservabilitySettingSpec;
  registry?: RegistrySettingSpec;
  mail?: MailSettingSpec;
  updatedBy?: string;
  updatedAt?: string;
}

export interface SettingProbeCheck {
  name: string;
  ok: boolean;
  message?: string;
  latencyMs?: number;
}

export interface PlatformSettingTestResult {
  ok: boolean;
  message?: string;
  latencyMs?: number;
  checks?: SettingProbeCheck[];
}

export type CloudBindingPhase = "Pending" | "Authorizing" | "Connected" | "Degraded" | "Disconnected";

export interface CloudBinding {
  metadata: ObjectMeta;
  spec: {
    cloudUrl: string;
    deviceName?: string;
    allowRemoteControl?: boolean;
    allowRelay?: boolean;
    allowLobby?: boolean;
  };
  status?: {
    observedGeneration?: number;
    phase?: CloudBindingPhase;
    edgeNodeUid?: string;
    edgeNodeName?: string;
    tenant?: string;
    username?: string;
    verificationUri?: string;
    verificationUriComplete?: string;
    userCode?: string;
    expiresAt?: string;
    lastHeartbeatAt?: string;
    message?: string;
  };
}

export interface ReleaseNote {
  version: string;
  tag?: string;
  date?: string;
  title?: string;
  summary?: string;
  highlights?: string[];
  releaseNotes?: string;
}

export interface ReleaseInfo {
  currentVersion: string;
  latestVersion: string;
  hasUpdate: boolean;
  title?: string;
  summary?: string;
  highlights?: string[];
  releaseNotes?: string;
  upgradeCommand?: string;
  changelogUrl: string;
  publishedAt?: string;
  recent?: ReleaseNote[];
}

export interface PlatformFeatureFlags {
  multiTenant: boolean;
  billing: boolean;
  gateways: boolean;
  prewarm: boolean;
  edgeNodes: boolean;
  lobby: boolean;
  observabilityStack: boolean;
  registry: boolean;
  saveArchives: boolean;
  alerts: boolean;
  cloudBinding?: boolean;
  releaseCheck?: boolean;
  emailAuth?: boolean;
  selfRegister?: boolean;
}

export interface PlatformCapabilities {
  edition: "cloud" | "lite" | string;
  registryMode?: "embedded" | "external" | string;
  features: PlatformFeatureFlags;
}

export const DEFAULT_PLATFORM_CAPABILITIES: PlatformCapabilities = {
  edition: "cloud",
  features: {
    multiTenant: true,
    billing: true,
    gateways: true,
    prewarm: true,
    edgeNodes: true,
    lobby: true,
    observabilityStack: true,
    registry: true,
    saveArchives: true,
    alerts: true,
    cloudBinding: false,
    releaseCheck: false,
    emailAuth: false,
    selfRegister: false,
  },
};
