package cloudbridge

import (
	"context"
	"net/http"
	"net/url"
	"path"
	"strings"
	"time"
)

type rawCloudInstance struct {
	Metadata struct {
		Name   string            `json:"name"`
		Tenant string            `json:"tenant"`
		Labels map[string]string `json:"labels"`
	} `json:"metadata"`
	Spec struct {
		AppName string `json:"appName"`
	} `json:"spec"`
	Status struct {
		Phase   string `json:"phase"`
		Backups []struct {
			Path      string    `json:"path"`
			SizeBytes int64     `json:"sizeBytes"`
			Phase     string    `json:"phase"`
			CreatedAt time.Time `json:"createdAt"`
			Imported  bool      `json:"imported"`
		} `json:"backups"`
	} `json:"status"`
}

// ListTenantCloudInstances lists Cloud servers and their completed backups inside a tenant.
func (c *Client) ListTenantCloudInstances(ctx context.Context, tenant, bearer string) ([]CloudInstanceSummary, error) {
	var list struct {
		Items []rawCloudInstance `json:"items"`
	}
	endpoint := "/apis/core.gamepanel.io/v1/tenants/" + url.PathEscape(tenant) + "/instances"
	if err := c.doJSON(ctx, http.MethodGet, endpoint, bearer, nil, &list); err != nil {
		return nil, err
	}
	out := make([]CloudInstanceSummary, 0, len(list.Items))
	for _, item := range list.Items {
		out = append(out, mapRawCloudInstance(item, tenant))
	}
	return out, nil
}

func mapRawCloudInstance(item rawCloudInstance, fallbackTenant string) CloudInstanceSummary {
	tenant := strings.TrimSpace(item.Metadata.Tenant)
	if tenant == "" {
		tenant = fallbackTenant
	}
	backups := make([]CloudInstanceBackup, 0, len(item.Status.Backups))
	for _, b := range item.Status.Backups {
		if b.Path == "" {
			continue
		}
		if b.Phase != "" && !strings.EqualFold(b.Phase, "Completed") {
			continue
		}
		createdAt := ""
		if !b.CreatedAt.IsZero() {
			createdAt = b.CreatedAt.UTC().Format(time.RFC3339)
		}
		backups = append(backups, CloudInstanceBackup{
			Name:      path.Base(b.Path),
			Path:      b.Path,
			SizeBytes: b.SizeBytes,
			Phase:     b.Phase,
			CreatedAt: createdAt,
			Imported:  b.Imported,
		})
	}
	appName := strings.TrimSpace(item.Spec.AppName)
	if appName == "" {
		appName = strings.TrimSpace(item.Metadata.Labels[labelInstanceApp])
	}
	return CloudInstanceSummary{
		Name:    item.Metadata.Name,
		Tenant:  tenant,
		AppName: appName,
		Phase:   strings.TrimSpace(item.Status.Phase),
		Backups: backups,
	}
}

// RequestCloudBackupDownload requests a short-lived S3 presigned GET URL for a Cloud backup archive.
func (c *Client) RequestCloudBackupDownload(ctx context.Context, tenant, instanceName, backupPath, bearer string) (*CloudBackupTransfer, error) {
	return c.postCloudBackupFileAction(ctx, tenant, instanceName, bearer, map[string]any{
		"action": "download_backup",
		"path":   backupPath,
	})
}

// RequestCloudBackupUpload initiates or polls a direct S3 presigned PUT backup upload on Cloud.
func (c *Client) RequestCloudBackupUpload(ctx context.Context, tenant, instanceName, fileName, operationID string, sizeBytes int64, bearer string) (*CloudBackupTransfer, error) {
	payload := map[string]any{
		"action": "upload_backup",
		"path":   fileName,
	}
	if sizeBytes > 0 {
		payload["sizeBytes"] = sizeBytes
	}
	if strings.TrimSpace(operationID) != "" {
		payload["operationId"] = strings.TrimSpace(operationID)
	}
	return c.postCloudBackupFileAction(ctx, tenant, instanceName, bearer, payload)
}

// CompleteCloudBackupUpload finalizes an uploaded archive on Cloud so it is settled and inspected.
func (c *Client) CompleteCloudBackupUpload(ctx context.Context, tenant, instanceName, operationID, bearer string) (*CloudBackupTransfer, error) {
	return c.postCloudBackupFileAction(ctx, tenant, instanceName, bearer, map[string]any{
		"action":      "complete_upload_backup",
		"operationId": operationID,
	})
}

func (c *Client) postCloudBackupFileAction(ctx context.Context, tenant, instanceName, bearer string, payload any) (*CloudBackupTransfer, error) {
	endpoint := "/apis/core.gamepanel.io/v1/tenants/" + url.PathEscape(tenant) +
		"/instances/" + url.PathEscape(instanceName) + "/files"
	var out CloudBackupTransfer
	if err := c.doJSON(ctx, http.MethodPost, endpoint, bearer, payload, &out); err != nil {
		return nil, err
	}
	return &out, nil
}

type rawSaveArchive struct {
	Metadata struct {
		Name              string    `json:"name"`
		Tenant            string    `json:"tenant"`
		CreationTimestamp time.Time `json:"creationTimestamp"`
	} `json:"metadata"`
	DisplayName       string               `json:"displayName"`
	TenantDisplayName string               `json:"tenantDisplayName"`
	AppName           string               `json:"appName"`
	AppDisplayName    string               `json:"appDisplayName"`
	SourceKind        string               `json:"sourceKind"`
	SourceName        string               `json:"sourceName"`
	SourceNode        string               `json:"sourceNode"`
	FileName          string               `json:"fileName"`
	SizeBytes         int64                `json:"sizeBytes"`
	Phase             string               `json:"phase"`
	CompletedAt       *time.Time           `json:"completedAt"`
	Summary           *CloudSaveSummary    `json:"summary"`
	Inspection        *CloudSaveInspection `json:"inspection"`
	UploadURL         string               `json:"uploadURL"`
	DownloadURL       string               `json:"downloadURL"`
}

func mapRawSaveArchive(raw rawSaveArchive, fallbackTenant string) CloudSaveArchive {
	tenant := strings.TrimSpace(raw.Metadata.Tenant)
	if tenant == "" {
		tenant = fallbackTenant
	}
	createdAt := ""
	if !raw.Metadata.CreationTimestamp.IsZero() {
		createdAt = raw.Metadata.CreationTimestamp.UTC().Format(time.RFC3339)
	}
	completedAt := ""
	if raw.CompletedAt != nil && !raw.CompletedAt.IsZero() {
		completedAt = raw.CompletedAt.UTC().Format(time.RFC3339)
	}
	return CloudSaveArchive{
		Name:              raw.Metadata.Name,
		Tenant:            tenant,
		TenantDisplayName: strings.TrimSpace(raw.TenantDisplayName),
		DisplayName:       raw.DisplayName,
		AppName:           raw.AppName,
		AppDisplayName:    raw.AppDisplayName,
		SourceKind:        raw.SourceKind,
		SourceName:        raw.SourceName,
		SourceNode:        raw.SourceNode,
		FileName:          raw.FileName,
		SizeBytes:         raw.SizeBytes,
		Phase:             raw.Phase,
		CreatedAt:         createdAt,
		CompletedAt:       completedAt,
		Summary:           raw.Summary,
		Inspection:        raw.Inspection,
		UploadURL:         raw.UploadURL,
		DownloadURL:       raw.DownloadURL,
	}
}

// ListWritableSaveWorkspaces lists workspaces where the bound account can upload cloud saves.
func (c *Client) ListWritableSaveWorkspaces(ctx context.Context, bearer string) ([]CloudSaveWorkspace, error) {
	var list struct {
		Items []CloudSaveWorkspace `json:"items"`
	}
	endpoint := "/apis/core.gamepanel.io/v1/saves/workspaces"
	if err := c.doJSON(ctx, http.MethodGet, endpoint, bearer, nil, &list); err != nil {
		return nil, err
	}
	return list.Items, nil
}

// ListAccessibleSaves lists ready SaveArchives across all workspaces the bound account can access.
func (c *Client) ListAccessibleSaves(ctx context.Context, bearer string) ([]CloudSaveArchive, error) {
	var list struct {
		Items []rawSaveArchive `json:"items"`
	}
	endpoint := "/apis/core.gamepanel.io/v1/saves?fieldSelector=phase=Ready"
	if err := c.doJSON(ctx, http.MethodGet, endpoint, bearer, nil, &list); err != nil {
		return nil, err
	}
	out := make([]CloudSaveArchive, 0, len(list.Items))
	for _, item := range list.Items {
		out = append(out, mapRawSaveArchive(item, ""))
	}
	return out, nil
}

// ListTenantSaves lists ready SaveArchives in a tenant's Cloud Save Vault.
func (c *Client) ListTenantSaves(ctx context.Context, tenant, appName, bearer string) ([]CloudSaveArchive, error) {
	var list struct {
		Items []rawSaveArchive `json:"items"`
	}
	endpoint := "/apis/core.gamepanel.io/v1/tenants/" + url.PathEscape(tenant) + "/saves?fieldSelector=phase=Ready"
	if strings.TrimSpace(appName) != "" {
		endpoint += ",appName=" + url.QueryEscape(strings.TrimSpace(appName))
	}
	if err := c.doJSON(ctx, http.MethodGet, endpoint, bearer, nil, &list); err != nil {
		return nil, err
	}
	out := make([]CloudSaveArchive, 0, len(list.Items))
	for _, item := range list.Items {
		out = append(out, mapRawSaveArchive(item, tenant))
	}
	return out, nil
}

// CreateTenantSave reserves tenant backup quota and issues a presigned S3 upload URL in the Save Vault.
func (c *Client) CreateTenantSave(ctx context.Context, tenant string, req CreateCloudSaveRequest, bearer string) (*CloudSaveArchive, error) {
	var raw rawSaveArchive
	endpoint := "/apis/core.gamepanel.io/v1/tenants/" + url.PathEscape(tenant) + "/saves"
	if err := c.doJSON(ctx, http.MethodPost, endpoint, bearer, req, &raw); err != nil {
		return nil, err
	}
	mapped := mapRawSaveArchive(raw, tenant)
	return &mapped, nil
}

// CompleteTenantSave verifies the uploaded S3 archive and settles exact tenant backup quota.
func (c *Client) CompleteTenantSave(ctx context.Context, tenant, saveName, bearer string) (*CloudSaveArchive, error) {
	var raw rawSaveArchive
	endpoint := "/apis/core.gamepanel.io/v1/tenants/" + url.PathEscape(tenant) +
		"/saves/" + url.PathEscape(saveName) + "/complete"
	if err := c.doJSON(ctx, http.MethodPost, endpoint, bearer, map[string]any{}, &raw); err != nil {
		return nil, err
	}
	mapped := mapRawSaveArchive(raw, tenant)
	return &mapped, nil
}

// InspectTenantSave returns cached metadata or triggers lazy bounded background inspection.
func (c *Client) InspectTenantSave(ctx context.Context, tenant, saveName, bearer string) (*CloudSaveArchive, error) {
	var raw rawSaveArchive
	endpoint := "/apis/core.gamepanel.io/v1/tenants/" + url.PathEscape(tenant) +
		"/saves/" + url.PathEscape(saveName) + "?inspect=true"
	if err := c.doJSON(ctx, http.MethodGet, endpoint, bearer, nil, &raw); err != nil {
		return nil, err
	}
	mapped := mapRawSaveArchive(raw, tenant)
	return &mapped, nil
}

// GetTenantSaveDownloadURL fetches a short-lived presigned S3 GET URL for a ready SaveArchive.
func (c *Client) GetTenantSaveDownloadURL(ctx context.Context, tenant, saveName, bearer string) (*CloudSaveArchive, error) {
	var raw rawSaveArchive
	endpoint := "/apis/core.gamepanel.io/v1/tenants/" + url.PathEscape(tenant) +
		"/saves/" + url.PathEscape(saveName) + "/download"
	if err := c.doJSON(ctx, http.MethodGet, endpoint, bearer, nil, &raw); err != nil {
		return nil, err
	}
	mapped := mapRawSaveArchive(raw, tenant)
	return &mapped, nil
}

// DeleteTenantSave deletes a SaveArchive from the tenant Save Vault and refunds quota.
func (c *Client) DeleteTenantSave(ctx context.Context, tenant, saveName, bearer string) error {
	endpoint := "/apis/core.gamepanel.io/v1/tenants/" + url.PathEscape(tenant) +
		"/saves/" + url.PathEscape(saveName)
	return c.doJSON(ctx, http.MethodDelete, endpoint, bearer, nil, nil)
}
