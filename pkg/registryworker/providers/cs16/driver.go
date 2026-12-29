package cs16

import (
	"compress/gzip"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"fmt"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"strings"

	"github.com/xi2/xz"

	registryv1 "github.com/smartcat999/game-panel-cloud/pkg/apis/registry/v1"
	"github.com/smartcat999/game-panel-cloud/pkg/infra/addonmirror"
	"github.com/smartcat999/game-panel-cloud/pkg/registryworker/driver"
)

const maxDecompressedBytes int64 = 512 << 20 // 512 MiB safety ceiling for CS 1.6 plugin archives

func init() {
	driver.RegisterSyncDriver(registryv1.UpstreamProviderCS16Plugins, "*", &syncDriver{})
}

type syncDriver struct{}

func (*syncDriver) Name() string { return "cs16-plugins" }

func (d *syncDriver) Sync(ctx context.Context, req driver.SyncRequest) (*driver.BuiltPayload, error) {
	if req.Reporter != nil {
		req.Reporter.Stage(registryv1.ArtifactStageResolving, 3, "正在解析 CS 1.6 插件版本")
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
			reused.Dependencies = driver.MergeDeps(rel.Dependencies, reused.Dependencies)
			reused.Changelog = driver.FirstStr(rel.Changelog, reused.Changelog)
			return reused, nil
		}
	}
	if strings.HasSuffix(strings.ToLower(rel.DownloadURL), ".tar.xz") {
		return downloadAndTranscodeXZ(ctx, req, rel)
	}
	return req.Runtime.DownloadHTTPPayload(ctx, req.Reporter, req.Mirror, req.Artifact, rel, req.TmpDir)
}

func downloadAndTranscodeXZ(ctx context.Context, req driver.SyncRequest, rel *addonmirror.ResolvedRelease) (*driver.BuiltPayload, error) {
	if req.Reporter != nil {
		req.Reporter.Stage(registryv1.ArtifactStageDownloading, 12, "正在下载并转码插件包")
		req.Reporter.Logf("HTTP GET %s", rel.DownloadURL)
	}
	httpReq, err := http.NewRequestWithContext(ctx, http.MethodGet, rel.DownloadURL, nil)
	if err != nil {
		return nil, err
	}
	httpReq.Header.Set("User-Agent", "GamePanel-RegistryWorker/1.0")
	resp, err := req.Mirror.DownloadHTTPClient().Do(httpReq)
	if err != nil {
		return nil, fmt.Errorf("download %q: %w", rel.DownloadURL, err)
	}
	defer func() { _ = resp.Body.Close() }()
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return nil, fmt.Errorf("download %q returned HTTP %d", rel.DownloadURL, resp.StatusCode)
	}
	outName := strings.TrimSuffix(rel.FileName, ".tar.xz") + ".tar.gz"
	dstPath := filepath.Join(req.TmpDir, outName)
	sizeBytes, shaHex, err := transcodeXZToTarGz(resp.Body, dstPath)
	if err != nil {
		return nil, err
	}
	return &driver.BuiltPayload{
		LocalPath:     dstPath,
		FileName:      outName,
		MediaType:     "application/gzip",
		ArchiveFormat: registryv1.ArchiveFormatTarGz,
		TargetPath:    driver.FirstStr(rel.TargetPath, "cstrike/addons"),
		SizeBytes:     sizeBytes,
		SHA256Hex:     shaHex,
		Build:         rel.Build,
		PublishedAt:   rel.PublishedAt,
		UpstreamURL:   rel.UpstreamURL,
		Dependencies:  driver.MergeDeps(rel.Dependencies, nil),
		Changelog:     rel.Changelog,
	}, nil
}

func transcodeXZToTarGz(src io.Reader, dstPath string) (int64, string, error) {
	xzr, err := xz.NewReader(src, 0)
	if err != nil {
		return 0, "", fmt.Errorf("init xz reader: %w", err)
	}
	out, err := os.Create(dstPath)
	if err != nil {
		return 0, "", err
	}
	h := sha256.New()
	cw := &countingWriter{w: io.MultiWriter(out, h)}
	gz := gzip.NewWriter(cw)
	n, copyErr := io.Copy(gz, io.LimitReader(xzr, maxDecompressedBytes+1))
	closeErr := gz.Close()
	fileCloseErr := out.Close()
	if copyErr != nil {
		_ = os.Remove(dstPath)
		return 0, "", fmt.Errorf("transcode xz stream: %w", copyErr)
	}
	if n > maxDecompressedBytes {
		_ = os.Remove(dstPath)
		return 0, "", fmt.Errorf("decompressed archive exceeds %d bytes", maxDecompressedBytes)
	}
	if closeErr != nil || fileCloseErr != nil {
		_ = os.Remove(dstPath)
		return 0, "", fmt.Errorf("finalize tar.gz: %v %v", closeErr, fileCloseErr)
	}
	return cw.n, hex.EncodeToString(h.Sum(nil)), nil
}

type countingWriter struct {
	w io.Writer
	n int64
}

func (c *countingWriter) Write(p []byte) (int, error) {
	n, err := c.w.Write(p)
	c.n += int64(n)
	return n, err
}
