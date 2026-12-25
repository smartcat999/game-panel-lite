package agent

import (
	"context"
	"errors"
	"fmt"
	"io"
	"os"
	"sync"
	"sync/atomic"
	"time"

	"github.com/smartcat999/game-panel-cloud/pkg/client"
	"github.com/smartcat999/game-panel-cloud/pkg/infra/log"
)

const (
	defaultAsyncDownloadConcurrency = 4
	asyncBlobDownloadTimeout        = 45 * time.Minute
	asyncBlobErrorTTL               = 5 * time.Minute
)

type asyncBlobDownload struct {
	coord      string
	totalBytes int64
	downloaded atomic.Int64
	queued     atomic.Bool
	extracting atomic.Bool
	startedAt  time.Time

	mu   sync.Mutex
	done bool
	err  error
}

var (
	asyncBlobDownloads sync.Map // map[string]*asyncBlobDownload keyed by workDir+"|"+hexDigest
	asyncBlobSem       = make(chan struct{}, defaultAsyncDownloadConcurrency)
)

func isLocalArtifactReady(workDir string, meta *CachedArtifactMeta) bool {
	if meta == nil || meta.HexDigest == "" {
		return false
	}
	dstBlob := blobFilePath(workDir, meta.HexDigest)
	extractedDir := blobExtractedDir(workDir, meta.HexDigest)
	if isArchiveFormat(meta.ArchiveFormat) {
		return isValidLocalBlob(dstBlob, meta.SizeBytes) && isArchiveAlreadyExtracted(extractedDir)
	}
	return isValidLocalBlob(dstBlob, meta.SizeBytes)
}

func tryOfflineCachedArtifact(workDir, coord string) (*CachedArtifactMeta, bool) {
	meta, err := readCachedArtifactMeta(workDir, coord)
	if err != nil || meta == nil {
		return nil, false
	}
	if !isLocalArtifactReady(workDir, meta) {
		return nil, false
	}
	return meta, true
}

func isOfflineFallbackEligible(err error) bool {
	if err == nil || errors.Is(err, context.Canceled) {
		return false
	}
	if client.IsNotFound(err) || client.IsUnauthorized(err) || client.IsForbidden(err) {
		return false
	}
	return true
}

// ensureArtifactCachedNonBlocking starts a deduplicated, concurrency-bounded background download+extract
// when a Ready artifact's blob is not yet present locally, returning live progress on each reconcile tick.
func ensureArtifactCachedNonBlocking(
	ctx context.Context,
	workDir string,
	cli client.Interface,
	meta *CachedArtifactMeta,
	onComplete func(),
) (string, error) {
	if isLocalArtifactReady(workDir, meta) {
		return "", writeCachedArtifactMeta(workDir, meta)
	}
	key := workDir + "|" + meta.HexDigest
	if existing, ok := asyncBlobDownloads.Load(key); ok {
		dl := existing.(*asyncBlobDownload)
		return inspectAsyncDownload(key, dl)
	}
	dl := &asyncBlobDownload{
		coord:      meta.Coordinate,
		totalBytes: meta.SizeBytes,
		startedAt:  time.Now(),
	}
	dl.queued.Store(true)
	actual, loaded := asyncBlobDownloads.LoadOrStore(key, dl)
	if loaded {
		return inspectAsyncDownload(key, actual.(*asyncBlobDownload))
	}
	baseCtx := context.Background()
	if ctx != nil {
		baseCtx = context.WithoutCancel(ctx)
	}
	go runAsyncBlobDownload(baseCtx, key, dl, workDir, cli, meta, onComplete)
	return formatAsyncDownloadProgress(dl), nil
}

func inspectAsyncDownload(key string, dl *asyncBlobDownload) (string, error) {
	dl.mu.Lock()
	done, err := dl.done, dl.err
	dl.mu.Unlock()
	if done {
		asyncBlobDownloads.CompareAndDelete(key, dl)
		return "", err
	}
	return formatAsyncDownloadProgress(dl), nil
}

func runAsyncBlobDownload(baseCtx context.Context, key string, dl *asyncBlobDownload, workDir string, cli client.Interface, meta *CachedArtifactMeta, onComplete func()) {
	bgCtx, cancel := context.WithTimeout(baseCtx, asyncBlobDownloadTimeout)
	defer cancel()

	var err error
	select {
	case asyncBlobSem <- struct{}{}:
		dl.queued.Store(false)
		err = downloadAndExtractWithProgress(bgCtx, workDir, cli, meta, dl)
		<-asyncBlobSem
	case <-bgCtx.Done():
		err = bgCtx.Err()
	}
	if err == nil {
		err = writeCachedArtifactMeta(workDir, meta)
	}
	finishAsyncBlobDownload(key, dl, meta, err, onComplete)
}

func finishAsyncBlobDownload(key string, dl *asyncBlobDownload, meta *CachedArtifactMeta, err error, onComplete func()) {
	dl.mu.Lock()
	dl.done = true
	dl.err = err
	dl.mu.Unlock()
	if err == nil {
		asyncBlobDownloads.CompareAndDelete(key, dl)
	} else {
		log.Warn("async blob download failed", "coord", meta.Coordinate, "digest", meta.Digest, "error", err)
		time.AfterFunc(asyncBlobErrorTTL, func() {
			asyncBlobDownloads.CompareAndDelete(key, dl)
		})
	}
	if onComplete != nil {
		onComplete()
	}
}

func downloadAndExtractWithProgress(ctx context.Context, workDir string, cli client.Interface, meta *CachedArtifactMeta, dl *asyncBlobDownload) error {
	mu := lockKey("blob:" + meta.HexDigest)
	mu.Lock()
	defer mu.Unlock()

	dstBlob := blobFilePath(workDir, meta.HexDigest)
	extractedDir := blobExtractedDir(workDir, meta.HexDigest)
	if isArchiveFormat(meta.ArchiveFormat) && isValidLocalBlob(dstBlob, meta.SizeBytes) && isArchiveAlreadyExtracted(extractedDir) {
		return nil
	}
	if !isVerifiedLocalBlob(dstBlob, meta.HexDigest, meta.SizeBytes) {
		_ = os.RemoveAll(extractedDir)
		_ = os.Remove(dstBlob)
		if err := downloadAndVerifyBlobWithProgress(ctx, cli, meta.Digest, meta.HexDigest, meta.SizeBytes, dstBlob, func(n int64) {
			dl.downloaded.Add(n)
		}); err != nil {
			return err
		}
	}
	if isArchiveFormat(meta.ArchiveFormat) {
		dl.extracting.Store(true)
		return ensureArchiveExtractedContext(ctx, dstBlob, extractedDir, meta.ArchiveFormat)
	}
	return nil
}

type blobProgressReader struct {
	r    io.Reader
	onFn func(int64)
}

func (p *blobProgressReader) Read(buf []byte) (int, error) {
	n, err := p.r.Read(buf)
	if n > 0 && p.onFn != nil {
		p.onFn(int64(n))
	}
	return n, err
}

func formatAsyncDownloadProgress(dl *asyncBlobDownload) string {
	if dl.extracting.Load() {
		return fmt.Sprintf("正在解压 %s", dl.coord)
	}
	if dl.queued.Load() {
		return fmt.Sprintf("等待下载 %s", dl.coord)
	}
	got := dl.downloaded.Load()
	if got <= 0 {
		return fmt.Sprintf("正在从镜像站下载 %s", dl.coord)
	}
	elapsed := time.Since(dl.startedAt).Seconds()
	speedPart := ""
	if elapsed >= 0.5 {
		bps := float64(got) / elapsed
		if bps > 0 {
			speedPart = " · " + formatByteRate(bps)
		}
	}
	if dl.totalBytes > 0 {
		pct := min(int(got*100/dl.totalBytes), 99)
		return fmt.Sprintf("正在下载 %s (%s / %s · %d%%%s)", dl.coord, formatByteSize(got), formatByteSize(dl.totalBytes), pct, speedPart)
	}
	return fmt.Sprintf("正在下载 %s (%s%s)", dl.coord, formatByteSize(got), speedPart)
}

func formatByteSize(b int64) string {
	const unit = 1024.0
	f := float64(b)
	switch {
	case f >= unit*unit*unit:
		return fmt.Sprintf("%.1f GB", f/(unit*unit*unit))
	case f >= unit*unit:
		return fmt.Sprintf("%.1f MB", f/(unit*unit))
	case f >= unit:
		return fmt.Sprintf("%.0f KB", f/unit)
	default:
		return fmt.Sprintf("%d B", b)
	}
}

func formatByteRate(bps float64) string {
	const unit = 1024.0
	switch {
	case bps >= unit*unit:
		return fmt.Sprintf("%.1f MB/s", bps/(unit*unit))
	case bps >= unit:
		return fmt.Sprintf("%.0f KB/s", bps/unit)
	default:
		return fmt.Sprintf("%.0f B/s", bps)
	}
}
