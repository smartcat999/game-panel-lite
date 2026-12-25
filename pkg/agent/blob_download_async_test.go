package agent

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"io"
	"sync/atomic"
	"testing"
	"time"

	registryv1 "github.com/smartcat999/game-panel-cloud/pkg/apis/registry/v1"
	"github.com/smartcat999/game-panel-cloud/pkg/client"
	registryclient "github.com/smartcat999/game-panel-cloud/pkg/client/typed/registry/v1"
)

type stubBlobClient struct {
	client.Interface
	blobs stubBlobsAPI
}

func (s stubBlobClient) RegistryV1() registryclient.RegistryV1Interface {
	return stubRegistryV1{blobs: s.blobs}
}

type stubRegistryV1 struct {
	registryclient.RegistryV1Interface
	blobs stubBlobsAPI
}

func (s stubRegistryV1) Blobs() registryclient.BlobInterface { return s.blobs }

type stubBlobsAPI struct {
	registryclient.BlobInterface
	payload []byte
	err     error
	delay   time.Duration
}

func (s stubBlobsAPI) Download(_ context.Context, _ string) (io.ReadCloser, error) {
	if s.delay > 0 {
		time.Sleep(s.delay)
	}
	if s.err != nil {
		return nil, s.err
	}
	return io.NopCloser(bytes.NewReader(s.payload)), nil
}

func TestEnsureArtifactCachedNonBlockingLifecycle(t *testing.T) {
	workDir := t.TempDir()
	payload := []byte("hello-registry-blob-payload")
	sum := sha256.Sum256(payload)
	hexDigest := hex.EncodeToString(sum[:])
	meta := &CachedArtifactMeta{
		Coordinate:    "demo.pkg.1.0",
		Digest:        "sha256:" + hexDigest,
		HexDigest:     hexDigest,
		SizeBytes:     int64(len(payload)),
		ArchiveFormat: registryv1.ArchiveFormatRaw,
	}

	var completed atomic.Bool
	cli := stubBlobClient{blobs: stubBlobsAPI{payload: payload, delay: 20 * time.Millisecond}}
	msg, err := ensureArtifactCachedNonBlocking(context.Background(), workDir, cli, meta, func() {
		completed.Store(true)
	})
	if err != nil || msg == "" {
		t.Fatalf("expected non-blocking progress message, got msg=%q err=%v", msg, err)
	}

	deadline := time.Now().Add(2 * time.Second)
	for !completed.Load() && time.Now().Before(deadline) {
		time.Sleep(10 * time.Millisecond)
	}
	if !completed.Load() {
		t.Fatalf("expected async blob download to invoke onComplete")
	}
	msg2, err := ensureArtifactCachedNonBlocking(context.Background(), workDir, cli, meta, nil)
	if err != nil || msg2 != "" {
		t.Fatalf("expected cached artifact ready after completion, got msg=%q err=%v", msg2, err)
	}
	if _, ok := tryOfflineCachedArtifact(workDir, meta.Coordinate); !ok {
		t.Fatalf("expected offline cached artifact meta to be ready")
	}
}

func TestEnsureArtifactCachedNonBlockingErrorAndCleanup(t *testing.T) {
	workDir := t.TempDir()
	hexDigest := "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"
	meta := &CachedArtifactMeta{
		Coordinate:    "demo.fail.1.0",
		Digest:        "sha256:" + hexDigest,
		HexDigest:     hexDigest,
		SizeBytes:     128,
		ArchiveFormat: registryv1.ArchiveFormatRaw,
	}
	boom := errors.New("upstream reset")
	var completed atomic.Bool
	cli := stubBlobClient{blobs: stubBlobsAPI{err: boom}}
	if _, err := ensureArtifactCachedNonBlocking(context.Background(), workDir, cli, meta, func() {
		completed.Store(true)
	}); err != nil {
		t.Fatalf("expected initial launch nil err, got %v", err)
	}
	deadline := time.Now().Add(2 * time.Second)
	for !completed.Load() && time.Now().Before(deadline) {
		time.Sleep(10 * time.Millisecond)
	}
	if _, err := ensureArtifactCachedNonBlocking(context.Background(), workDir, cli, meta, nil); !errors.Is(err, boom) {
		t.Fatalf("expected error %v on inspect after failure, got %v", boom, err)
	}
	if _, stillPresent := asyncBlobDownloads.Load(workDir + "|" + hexDigest); stillPresent {
		t.Fatalf("expected failed entry deleted after observation")
	}
	if isOfflineFallbackEligible(context.Canceled) {
		t.Fatalf("expected context.Canceled not eligible for offline fallback")
	}
}
