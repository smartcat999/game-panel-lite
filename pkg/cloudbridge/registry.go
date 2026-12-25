package cloudbridge

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"time"
)

const (
	ArtifactPhasePending = "Pending"
	ArtifactPhaseSyncing = "Syncing"
	ArtifactPhaseReady   = "Ready"
	ArtifactPhaseFailed  = "Failed"
	LatestVersionAlias   = "latest"
)

// CloudAppAddonBinding describes an App's addon repository metadata returned by Cloud.
type CloudAppAddonBinding struct {
	Repository  string `json:"repository"`
	InstallMode string `json:"installMode,omitempty"`
	TargetDir   string `json:"targetDir,omitempty"`
}

// CloudAppServerBinding describes an App's server artifact repository metadata returned by Cloud.
type CloudAppServerBinding struct {
	Repository string `json:"repository"`
	Package    string `json:"package,omitempty"`
}

// CloudAppSummary holds the minimal catalog fields Desktop needs from core.gamepanel.io/v1/apps.
type CloudAppSummary struct {
	Metadata struct {
		Name string `json:"name"`
	} `json:"metadata"`
	DisplayName   string                 `json:"displayName,omitempty"`
	AddonBinding  *CloudAppAddonBinding  `json:"addonBinding,omitempty"`
	ServerBinding *CloudAppServerBinding `json:"serverBinding,omitempty"`
}

// CloudPackage describes a discoverable package/mod entry in registry.gamepanel.io/v1.
type CloudPackage struct {
	Metadata struct {
		Name string `json:"name"`
	} `json:"metadata"`
	Repository        string   `json:"repository"`
	Package           string   `json:"package"`
	Title             string   `json:"title"`
	Summary           string   `json:"summary,omitempty"`
	Description       string   `json:"description,omitempty"`
	Author            string   `json:"author,omitempty"`
	IconURL           string   `json:"iconUrl,omitempty"`
	SourceURL         string   `json:"sourceUrl,omitempty"`
	Downloads         int64    `json:"downloads,omitempty"`
	LatestVersion     string   `json:"latestVersion,omitempty"`
	AvailableVersions []string `json:"availableVersions,omitempty"`
	UpdatedAt         string   `json:"updatedAt,omitempty"`
	Tags              []string `json:"tags,omitempty"`
}

// CloudPackageSearchRequest configures a Cloud Registry package catalog query.
type CloudPackageSearchRequest struct {
	Repository string
	Query      string
	Sort       string
	Resolve    string
	Limit      int
	Offset     int
}

// CloudPackagePage represents a paginated list of packages from registry.gamepanel.io/v1/packages.
type CloudPackagePage struct {
	Metadata struct {
		TotalCount int `json:"totalCount"`
	} `json:"metadata"`
	Items []CloudPackage `json:"items"`
}

// CloudBlobDescriptor identifies a content-addressed payload stored in Cloud Registry.
type CloudBlobDescriptor struct {
	Digest        string `json:"digest"`
	SizeBytes     int64  `json:"sizeBytes"`
	ArchiveFormat string `json:"archiveFormat,omitempty"`
	FileName      string `json:"fileName,omitempty"`
}

// CloudArtifact describes a versioned artifact in registry.gamepanel.io/v1/artifacts.
type CloudArtifact struct {
	Metadata struct {
		Name string `json:"name"`
	} `json:"metadata"`
	Spec struct {
		Repository    string               `json:"repository"`
		Package       string               `json:"package"`
		Version       string               `json:"version"`
		ArchiveFormat string               `json:"archiveFormat,omitempty"`
		Descriptor    *CloudBlobDescriptor `json:"descriptor,omitempty"`
	} `json:"spec"`
	Status struct {
		Phase      string               `json:"phase"`
		Progress   int32                `json:"progress,omitempty"`
		Message    string               `json:"message,omitempty"`
		Descriptor *CloudBlobDescriptor `json:"descriptor,omitempty"`
	} `json:"status"`
}

// Descriptor returns the effective blob descriptor from Status (falling back to Spec).
func (a *CloudArtifact) Descriptor() *CloudBlobDescriptor {
	if a == nil {
		return nil
	}
	if a.Status.Descriptor != nil && strings.TrimSpace(a.Status.Descriptor.Digest) != "" {
		return a.Status.Descriptor
	}
	if a.Spec.Descriptor != nil && strings.TrimSpace(a.Spec.Descriptor.Digest) != "" {
		return a.Spec.Descriptor
	}
	return nil
}

// GetApp fetches a cluster-scoped App catalog entry so Desktop discovers repositories dynamically.
func (c *Client) GetApp(ctx context.Context, appName, bearer string) (*CloudAppSummary, error) {
	endpoint := "/apis/core.gamepanel.io/v1/apps/" + url.PathEscape(strings.TrimSpace(appName))
	var out CloudAppSummary
	if err := c.doJSON(ctx, http.MethodGet, endpoint, bearer, nil, &out); err != nil {
		return nil, err
	}
	return &out, nil
}

// SearchRegistryPackages queries a Cloud Registry proxy/hosted repository for packages.
func (c *Client) SearchRegistryPackages(ctx context.Context, req CloudPackageSearchRequest, bearer string) (*CloudPackagePage, error) {
	q := url.Values{}
	if v := strings.TrimSpace(req.Repository); v != "" {
		q.Set("repository", v)
	}
	if v := strings.TrimSpace(req.Query); v != "" {
		q.Set("q", v)
	}
	if v := strings.TrimSpace(req.Sort); v != "" {
		q.Set("sort", v)
	}
	if v := strings.TrimSpace(req.Resolve); v != "" {
		q.Set("resolve", v)
	}
	if req.Limit > 0 {
		q.Set("limit", strconv.Itoa(req.Limit))
	}
	if req.Offset > 0 {
		q.Set("offset", strconv.Itoa(req.Offset))
	}
	endpoint := "/apis/registry.gamepanel.io/v1/packages"
	if encoded := q.Encode(); encoded != "" {
		endpoint += "?" + encoded
	}
	var out CloudPackagePage
	if err := c.doJSON(ctx, http.MethodGet, endpoint, bearer, nil, &out); err != nil {
		return nil, err
	}
	return &out, nil
}

// GetRegistryPackage fetches a single package's metadata and version catalog from Cloud Registry.
func (c *Client) GetRegistryPackage(ctx context.Context, repository, pkgName, bearer string) (*CloudPackage, error) {
	coord := strings.TrimSpace(repository) + "." + strings.TrimSpace(pkgName)
	endpoint := "/apis/registry.gamepanel.io/v1/packages/" + url.PathEscape(coord)
	var out CloudPackage
	if err := c.doJSON(ctx, http.MethodGet, endpoint, bearer, nil, &out); err != nil {
		return nil, err
	}
	return &out, nil
}

// GetRegistryArtifact fetches (or triggers Harbor-style pull-through sync for) an Artifact coordinate.
func (c *Client) GetRegistryArtifact(ctx context.Context, coordinate, bearer string) (*CloudArtifact, error) {
	endpoint := "/apis/registry.gamepanel.io/v1/artifacts/" + url.PathEscape(strings.TrimSpace(coordinate))
	var out CloudArtifact
	if err := c.doJSON(ctx, http.MethodGet, endpoint, bearer, nil, &out); err != nil {
		return nil, err
	}
	return &out, nil
}

// WaitRegistryArtifact triggers pull-through sync and polls until the artifact reaches Ready or Failed.
func (c *Client) WaitRegistryArtifact(ctx context.Context, coordinate, bearer string, pollInterval time.Duration) (*CloudArtifact, error) {
	if pollInterval <= 0 {
		pollInterval = 2 * time.Second
	}
	for {
		art, err := c.GetRegistryArtifact(ctx, coordinate, bearer)
		if err != nil {
			return nil, err
		}
		switch art.Status.Phase {
		case ArtifactPhaseReady:
			return art, nil
		case ArtifactPhaseFailed:
			msg := strings.TrimSpace(art.Status.Message)
			if msg == "" {
				msg = "registry artifact sync failed"
			}
			return art, errors.New(msg)
		case ArtifactPhasePending, ArtifactPhaseSyncing, "":
		default:
			return art, fmt.Errorf("unexpected artifact phase %q", art.Status.Phase)
		}
		timer := time.NewTimer(pollInterval)
		select {
		case <-ctx.Done():
			timer.Stop()
			return nil, ctx.Err()
		case <-timer.C:
		}
	}
}

// DownloadRegistryBlob downloads a content-addressed blob from Cloud Registry (following 307 presigned
// S3 redirects without forwarding the Cloud Bearer token) and verifies its SHA-256 digest.
func (c *Client) DownloadRegistryBlob(ctx context.Context, digest, bearer, dstPath string) error {
	wantHex, err := parseSHA256DigestHex(digest)
	if err != nil {
		return err
	}
	dlURL, err := c.resolveBlobDownloadURL(ctx, digest, bearer)
	if err != nil {
		return err
	}
	return downloadAndVerifySHA256(ctx, c.httpClient, dlURL, wantHex, dstPath)
}

func (c *Client) resolveBlobDownloadURL(ctx context.Context, digest, bearer string) (string, error) {
	endpoint := c.baseURL + "/apis/registry.gamepanel.io/v1/blobs/" + url.PathEscape(strings.TrimSpace(digest))
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, endpoint, nil)
	if err != nil {
		return "", err
	}
	if bearer != "" {
		req.Header.Set("Authorization", "Bearer "+bearer)
	}
	noRedirect := &http.Client{
		Transport: c.httpClient.Transport,
		Timeout:   c.httpClient.Timeout,
		CheckRedirect: func(*http.Request, []*http.Request) error {
			return http.ErrUseLastResponse
		},
	}
	resp, err := noRedirect.Do(req)
	if err != nil {
		return "", err
	}
	defer resp.Body.Close()
	if resp.StatusCode == http.StatusTemporaryRedirect || resp.StatusCode == http.StatusFound {
		loc := strings.TrimSpace(resp.Header.Get("Location"))
		if loc == "" {
			return "", errors.New("registry blob redirect missing Location header")
		}
		if parsed, parseErr := url.Parse(loc); parseErr == nil && !parsed.IsAbs() {
			if base, bErr := url.Parse(c.baseURL); bErr == nil {
				loc = base.ResolveReference(parsed).String()
			}
		}
		return loc, nil
	}
	body, _ := io.ReadAll(io.LimitReader(resp.Body, 4096))
	return "", fmt.Errorf("registry blob status %d: %s", resp.StatusCode, strings.TrimSpace(string(body)))
}

func downloadAndVerifySHA256(ctx context.Context, hc *http.Client, rawURL, wantHex, dstPath string) error {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, rawURL, nil)
	if err != nil {
		return err
	}
	dlClient := &http.Client{Transport: hc.Transport, Timeout: 0}
	resp, err := dlClient.Do(req)
	if err != nil {
		return err
	}
	defer resp.Body.Close()
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		body, _ := io.ReadAll(io.LimitReader(resp.Body, 4096))
		return fmt.Errorf("blob download status %d: %s", resp.StatusCode, strings.TrimSpace(string(body)))
	}
	if err := os.MkdirAll(filepath.Dir(dstPath), 0755); err != nil {
		return err
	}
	tmpPath := dstPath + ".part"
	f, err := os.Create(tmpPath)
	if err != nil {
		return err
	}
	hasher := sha256.New()
	_, copyErr := io.Copy(io.MultiWriter(f, hasher), resp.Body)
	closeErr := f.Close()
	if copyErr != nil || closeErr != nil {
		_ = os.Remove(tmpPath)
		return errors.Join(copyErr, closeErr)
	}
	gotHex := hex.EncodeToString(hasher.Sum(nil))
	if gotHex != wantHex {
		_ = os.Remove(tmpPath)
		return fmt.Errorf("blob checksum mismatch: got %s, want %s", gotHex, wantHex)
	}
	return os.Rename(tmpPath, dstPath)
}

func parseSHA256DigestHex(digest string) (string, error) {
	trimmed := strings.ToLower(strings.TrimSpace(digest))
	hexPart, ok := strings.CutPrefix(trimmed, "sha256:")
	if !ok || len(hexPart) != 64 {
		return "", fmt.Errorf("invalid sha256 digest %q", digest)
	}
	if _, err := hex.DecodeString(hexPart); err != nil {
		return "", fmt.Errorf("invalid sha256 digest %q: %w", digest, err)
	}
	return hexPart, nil
}
