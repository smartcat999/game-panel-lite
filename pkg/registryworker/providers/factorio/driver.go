package factorio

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

	"github.com/xi2/xz"

	registryv1 "github.com/smartcat999/game-panel-cloud/pkg/apis/registry/v1"
	"github.com/smartcat999/game-panel-cloud/pkg/infra/addonmirror"
	"github.com/smartcat999/game-panel-cloud/pkg/registryworker/driver"
)

const maxFactorioDecompressedBytes int64 = 4 << 30 // 4 GiB decompression ceiling against corrupted/bomb streams

func init() {
	driver.RegisterSyncDriver(registryv1.UpstreamProviderFactorio, "*", &syncDriver{})
}

type syncDriver struct{}

func (*syncDriver) Name() string { return "factorio-headless" }

func (d *syncDriver) Sync(ctx context.Context, req driver.SyncRequest) (*driver.BuiltPayload, error) {
	if req.Reporter != nil {
		req.Reporter.Stage(registryv1.ArtifactStageResolving, 3, "正在解析 Factorio 官方版本")
	}
	rel, err := req.Mirror.ResolveRelease(ctx, req.Source, addonmirror.ResolveReleaseRequest{
		Package:   req.Artifact.Spec.Package,
		Version:   req.Artifact.Spec.Version,
		SourceURL: req.Artifact.Spec.SourceURL,
	})
	if err != nil {
		return nil, err
	}
	if reused := reusePayloadIfMatch(ctx, req, rel); reused != nil {
		return reused, nil
	}
	dstPath := filepath.Join(req.TmpDir, rel.FileName)
	sizeBytes, shaHex, err := streamDownloadXZToTarGz(ctx, req, rel.DownloadURL, dstPath)
	if err != nil {
		return nil, err
	}
	return buildPayload(rel, dstPath, sizeBytes, shaHex), nil
}

func reusePayloadIfMatch(ctx context.Context, req driver.SyncRequest, rel *addonmirror.ResolvedRelease) *driver.BuiltPayload {
	if rel.Build == "" {
		return nil
	}
	return req.Runtime.ReusableArtifactPayload(ctx, req.Reporter, req.Artifact, rel.Build, rel.PublishedAt, rel.UpstreamURL)
}

func buildPayload(rel *addonmirror.ResolvedRelease, dstPath string, sizeBytes int64, shaHex string) *driver.BuiltPayload {
	return &driver.BuiltPayload{
		LocalPath:     dstPath,
		FileName:      rel.FileName,
		MediaType:     "application/gzip",
		ArchiveFormat: registryv1.ArchiveFormatTarGz,
		TargetPath:    ".",
		SizeBytes:     sizeBytes,
		SHA256Hex:     shaHex,
		Build:         rel.Build,
		UpstreamURL:   rel.UpstreamURL,
	}
}

func streamDownloadXZToTarGz(ctx context.Context, req driver.SyncRequest, dlURL, dstPath string) (int64, string, error) {
	if req.Reporter != nil {
		req.Reporter.Stage(registryv1.ArtifactStageDownloading, 10, "正在下载并流式转码 Factorio 服务端")
		req.Reporter.Logf("HTTP GET %s", dlURL)
	}
	httpReq, err := http.NewRequestWithContext(ctx, http.MethodGet, dlURL, nil)
	if err != nil {
		return 0, "", err
	}
	httpReq.Header.Set("User-Agent", "GamePanel-RegistryWorker/1.0")
	resp, err := req.Mirror.DownloadHTTPClient().Do(httpReq)
	if err != nil {
		return 0, "", fmt.Errorf("download %q: %w", dlURL, err)
	}
	defer func() { _ = resp.Body.Close() }()
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return 0, "", fmt.Errorf("download %q returned HTTP %d", dlURL, resp.StatusCode)
	}
	return transcodeXZStreamToGzip(resp.Body, dstPath, dlURL, req.Reporter, resp.ContentLength)
}

func transcodeXZStreamToGzip(src io.Reader, dstPath, dlURL string, rep driver.Reporter, contentLen int64) (int64, string, error) {
	return transcodeXZStreamToGzipWithLimit(src, dstPath, dlURL, rep, contentLen, maxFactorioDecompressedBytes)
}

func transcodeXZStreamToGzipWithLimit(src io.Reader, dstPath, dlURL string, rep driver.Reporter, contentLen, maxDecompressed int64) (int64, string, error) {
	pt := io.Discard
	if rep != nil {
		pt = &downloadProgressWriter{rep: rep, total: contentLen, speed: &driver.ByteSpeedTracker{}}
	}
	cr := &countingReader{r: io.TeeReader(src, pt)}
	xzReader, err := xz.NewReader(cr, 0)
	if err != nil {
		return 0, "", fmt.Errorf("init xz reader: %w", err)
	}
	f, err := os.Create(dstPath)
	if err != nil {
		return 0, "", err
	}
	closed := false
	defer func() {
		if !closed {
			_ = f.Close()
		}
	}()
	hasher := sha256.New()
	cw := &countingWriter{w: io.MultiWriter(f, hasher)}
	gzw := gzip.NewWriter(cw)
	copied, err := io.Copy(gzw, io.LimitReader(xzReader, maxDecompressed+1))
	if err != nil {
		_ = gzw.Close()
		return 0, "", fmt.Errorf("transcode %q: %w", dlURL, err)
	}
	if copied > maxDecompressed {
		_ = gzw.Close()
		return 0, "", fmt.Errorf("transcode %q: decompressed size exceeded %d bytes", dlURL, maxDecompressed)
	}
	if contentLen > 0 && cr.n != contentLen {
		_ = gzw.Close()
		return 0, "", fmt.Errorf("stream %q truncated: got %d of %d bytes", dlURL, cr.n, contentLen)
	}
	if err := gzw.Close(); err != nil {
		return 0, "", fmt.Errorf("finalize factorio tar.gz: %w", err)
	}
	if err := f.Sync(); err != nil {
		return 0, "", err
	}
	closed = true
	if err := f.Close(); err != nil {
		return 0, "", err
	}
	return cw.n, hex.EncodeToString(hasher.Sum(nil)), nil
}

type countingReader struct {
	r io.Reader
	n int64
}

func (c *countingReader) Read(p []byte) (int, error) {
	n, err := c.r.Read(p)
	c.n += int64(n)
	return n, err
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

type downloadProgressWriter struct {
	rep     driver.Reporter
	total   int64
	done    int64
	lastPct int32
	speed   *driver.ByteSpeedTracker
}

func (p *downloadProgressWriter) Write(b []byte) (int, error) {
	p.done += int64(len(b))
	spd := p.speed.Update(p.done)
	if p.total > 0 {
		pct := driver.ScalePercent(p.done, p.total, 10, 60)
		if pct > p.lastPct {
			p.lastPct = pct
			p.rep.Transfer(registryv1.ArtifactStageDownloading, pct, p.done, p.total, spd, fmt.Sprintf("正在下载并转码 Factorio %d%%", pct))
		}
	}
	return len(b), nil
}
