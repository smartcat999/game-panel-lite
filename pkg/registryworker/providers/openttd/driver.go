package openttd

import (
	"archive/tar"
	"archive/zip"
	"context"
	"fmt"
	"io"
	"net/http"
	"os"
	"path"
	"path/filepath"
	"strings"

	"github.com/xi2/xz"

	registryv1 "github.com/smartcat999/game-panel-cloud/pkg/apis/registry/v1"
	"github.com/smartcat999/game-panel-cloud/pkg/infra/addonmirror"
	"github.com/smartcat999/game-panel-cloud/pkg/registryworker/driver"
)

const (
	maxDecompressedBytes int64 = 1 << 30
	defaultOpenGFXURL          = "https://cdn.openttd.org/opengfx-releases/8.0/opengfx-8.0-all.zip"
	fallbackOpenGFXURL         = "https://cdn.openttd.org/opengfx-releases/7.1/opengfx-7.1-all.zip"
)

func init() {
	driver.RegisterSyncDriver(registryv1.UpstreamProviderOpenTTD, "*", newSyncDriver(""))
}

type syncDriver struct {
	openGFXURL string
}

func newSyncDriver(openGFXURL string) *syncDriver {
	return &syncDriver{openGFXURL: strings.TrimSpace(openGFXURL)}
}

func (*syncDriver) Name() string { return "openttd-bundle" }

func (d *syncDriver) Sync(ctx context.Context, req driver.SyncRequest) (*driver.BuiltPayload, error) {
	if req.Reporter != nil {
		req.Reporter.Stage(registryv1.ArtifactStageResolving, 3, "正在解析 OpenTTD 官方版本")
	}
	rel, err := req.Mirror.ResolveRelease(ctx, req.Source, addonmirror.ResolveReleaseRequest{
		Package:   req.Artifact.Spec.Package,
		Version:   req.Artifact.Spec.Version,
		SourceURL: req.Artifact.Spec.SourceURL,
	})
	if err != nil {
		return nil, err
	}
	if rel.Build != "" {
		if reused := req.Runtime.ReusableArtifactPayload(ctx, req.Reporter, req.Artifact, rel.Build, rel.PublishedAt, rel.UpstreamURL); reused != nil {
			return reused, nil
		}
	}
	stagingDir := filepath.Join(req.TmpDir, "openttd-bundle")
	if err := os.MkdirAll(stagingDir, 0o755); err != nil {
		return nil, err
	}
	client := req.Mirror.DownloadHTTPClient()
	if err := extractOpenTTDTarXZ(ctx, client, req.Reporter, rel.DownloadURL, stagingDir); err != nil {
		return nil, err
	}
	if err := d.stageOpenGFX(ctx, client, req.Reporter, req.TmpDir, stagingDir); err != nil {
		return nil, err
	}
	return packOpenTTDBundle(ctx, req, rel, stagingDir)
}

func extractOpenTTDTarXZ(ctx context.Context, client *http.Client, rep driver.Reporter, dlURL, stagingDir string) error {
	if rep != nil {
		rep.Stage(registryv1.ArtifactStageDownloading, 12, "正在下载并解压 OpenTTD 服务端")
	}
	httpReq, err := http.NewRequestWithContext(ctx, http.MethodGet, dlURL, nil)
	if err != nil {
		return err
	}
	httpReq.Header.Set("User-Agent", "GamePanel-RegistryWorker/1.0")
	resp, err := client.Do(httpReq)
	if err != nil {
		return fmt.Errorf("download OpenTTD %q: %w", dlURL, err)
	}
	defer func() { _ = resp.Body.Close() }()
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return fmt.Errorf("download OpenTTD %q returned HTTP %d", dlURL, resp.StatusCode)
	}
	xzr, err := xz.NewReader(resp.Body, 0)
	if err != nil {
		return fmt.Errorf("init OpenTTD xz reader: %w", err)
	}
	return unpackTarStripTopDir(io.LimitReader(xzr, maxDecompressedBytes), stagingDir)
}

func unpackTarStripTopDir(r io.Reader, dstDir string) error {
	tr := tar.NewReader(r)
	for {
		hdr, err := tr.Next()
		if err == io.EOF {
			return nil
		}
		if err != nil {
			return fmt.Errorf("read OpenTTD tar entry: %w", err)
		}
		rel := stripTopSegment(hdr.Name)
		if rel == "" {
			continue
		}
		if err := writeTarEntry(dstDir, rel, hdr, tr); err != nil {
			return err
		}
	}
}

func stripTopSegment(raw string) string {
	clean := path.Clean(strings.TrimLeft(strings.ReplaceAll(raw, "\\", "/"), "/"))
	if clean == "." || clean == "" || strings.HasPrefix(clean, "..") {
		return ""
	}
	if _, after, ok := strings.Cut(clean, "/"); ok {
		clean = after
	}
	clean = path.Clean(clean)
	if clean == "." || clean == "" || strings.HasPrefix(clean, "..") {
		return ""
	}
	return clean
}

func writeTarEntry(dstDir, rel string, hdr *tar.Header, r io.Reader) error {
	target := filepath.Join(dstDir, filepath.FromSlash(rel))
	switch hdr.Typeflag {
	case tar.TypeDir:
		return os.MkdirAll(target, 0o755)
	case tar.TypeReg:
		if err := os.MkdirAll(filepath.Dir(target), 0o755); err != nil {
			return err
		}
		mode := os.FileMode(hdr.Mode) & 0o777
		if mode == 0 {
			mode = 0o644
		}
		f, err := os.OpenFile(target, os.O_CREATE|os.O_WRONLY|os.O_TRUNC, mode)
		if err != nil {
			return err
		}
		_, cErr := io.Copy(f, r)
		closeErr := f.Close()
		if cErr != nil {
			return cErr
		}
		return closeErr
	default:
		return nil
	}
}

func (d *syncDriver) stageOpenGFX(ctx context.Context, client *http.Client, rep driver.Reporter, tmpDir, stagingDir string) error {
	if rep != nil {
		rep.Stage(registryv1.ArtifactStageDownloading, 55, "正在同步 OpenGFX 基础图像集")
	}
	urls := []string{defaultOpenGFXURL, fallbackOpenGFXURL}
	if d.openGFXURL != "" {
		urls = []string{d.openGFXURL}
	}
	zipPath := filepath.Join(tmpDir, "opengfx.zip")
	var lastErr error
	for _, u := range urls {
		if err := downloadFile(ctx, client, u, zipPath); err == nil {
			lastErr = nil
			break
		} else {
			lastErr = err
		}
	}
	if lastErr != nil {
		return fmt.Errorf("download OpenGFX baseset: %w", lastErr)
	}
	return extractOpenGFXZip(zipPath, filepath.Join(stagingDir, "baseset"))
}

func downloadFile(ctx context.Context, client *http.Client, dlURL, dstPath string) error {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, dlURL, nil)
	if err != nil {
		return err
	}
	req.Header.Set("User-Agent", "GamePanel-RegistryWorker/1.0")
	resp, err := client.Do(req)
	if err != nil {
		return err
	}
	defer func() { _ = resp.Body.Close() }()
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return fmt.Errorf("HTTP %d from %s", resp.StatusCode, dlURL)
	}
	f, err := os.Create(dstPath)
	if err != nil {
		return err
	}
	_, cErr := io.Copy(f, io.LimitReader(resp.Body, 128<<20))
	closeErr := f.Close()
	if cErr != nil {
		return cErr
	}
	return closeErr
}

func extractOpenGFXZip(zipPath, basesetDir string) error {
	if err := os.MkdirAll(basesetDir, 0o755); err != nil {
		return err
	}
	zr, err := zip.OpenReader(zipPath)
	if err != nil {
		return fmt.Errorf("open OpenGFX zip: %w", err)
	}
	defer func() { _ = zr.Close() }()
	extracted := 0
	for _, f := range zr.File {
		if f.FileInfo().IsDir() {
			continue
		}
		base := filepath.Base(f.Name)
		low := strings.ToLower(base)
		if !strings.HasSuffix(low, ".tar") && !strings.HasSuffix(low, ".grf") && !strings.HasSuffix(low, ".obg") {
			continue
		}
		if err := extractZipEntry(f, filepath.Join(basesetDir, base)); err != nil {
			return err
		}
		extracted++
	}
	if extracted == 0 {
		return fmt.Errorf("OpenGFX zip contained no .tar/.grf/.obg baseset files")
	}
	return nil
}

func extractZipEntry(f *zip.File, dst string) error {
	rc, err := f.Open()
	if err != nil {
		return err
	}
	defer func() { _ = rc.Close() }()
	out, err := os.Create(dst)
	if err != nil {
		return err
	}
	_, cErr := io.Copy(out, io.LimitReader(rc, 128<<20))
	closeErr := out.Close()
	if cErr != nil {
		return cErr
	}
	return closeErr
}

func packOpenTTDBundle(ctx context.Context, req driver.SyncRequest, rel *addonmirror.ResolvedRelease, stagingDir string) (*driver.BuiltPayload, error) {
	if req.Reporter != nil {
		req.Reporter.Stage(registryv1.ArtifactStageArchiving, 80, "正在打包 OpenTTD 离线服务端")
	}
	archivePath := filepath.Join(req.TmpDir, filepath.Base(rel.FileName))
	sizeBytes, shaHex, err := driver.ArchiveTreeTarGzWithProgress(ctx, stagingDir, archivePath, req.Reporter)
	if err != nil {
		return nil, fmt.Errorf("archive OpenTTD bundle: %w", err)
	}
	return &driver.BuiltPayload{
		LocalPath:     archivePath,
		StagingDir:    stagingDir,
		FileName:      filepath.Base(rel.FileName),
		MediaType:     "application/gzip",
		ArchiveFormat: registryv1.ArchiveFormatTarGz,
		TargetPath:    ".",
		SizeBytes:     sizeBytes,
		SHA256Hex:     shaHex,
		Build:         rel.Build,
		UpstreamURL:   rel.UpstreamURL,
	}, nil
}
