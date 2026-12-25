package s3

import (
	"context"
	"errors"
	"fmt"
	"net"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"time"

	"github.com/versity/versitygw/backend/meta"
	"github.com/versity/versitygw/backend/posix"
	"github.com/versity/versitygw/embedgw"
)

const (
	defaultEmbeddedS3Addr      = "127.0.0.1:8333"
	embeddedS3ReadyTimeout     = 10 * time.Second
	embeddedS3DialPollInterval = 25 * time.Millisecond
)

var embeddedMu sync.Mutex

// EmbeddedServer wraps an in-process VersityGW POSIX S3 gateway for single-host deployments.
type EmbeddedServer struct {
	endpoint  string
	client    Interface
	cancel    context.CancelFunc
	done      chan error
	backend   *posix.Posix
	closeOnce sync.Once
	unlocked  bool
}

// StartEmbedded launches an embedded S3-compatible gateway backed by a local POSIX directory.
// Only one embedded gateway instance may run per process at a time.
func StartEmbedded(ctx context.Context, cfg *Config) (*EmbeddedServer, error) {
	norm, err := normalizeEmbeddedConfig(cfg)
	if err != nil {
		return nil, err
	}
	bucketsDir, metaDir, err := prepareEmbeddedDirs(norm.EmbeddedDir, norm.Bucket)
	if err != nil {
		return nil, err
	}
	embeddedMu.Lock()
	srv, err := launchEmbeddedServer(ctx, norm, bucketsDir, metaDir)
	if err != nil {
		embeddedMu.Unlock()
		return nil, err
	}
	return srv, nil
}

func normalizeEmbeddedConfig(cfg *Config) (Config, error) {
	var norm Config
	if cfg != nil {
		norm = *cfg
	}
	norm.Embedded = true
	norm.Default()
	if strings.TrimSpace(norm.EmbeddedAddr) == "" {
		norm.EmbeddedAddr = defaultEmbeddedS3Addr
	}
	if strings.TrimSpace(norm.EmbeddedDir) == "" {
		return norm, errors.New("s3.embeddedDir is required")
	}
	if strings.TrimSpace(norm.AccessKey) == "" || strings.TrimSpace(norm.SecretKey) == "" {
		return norm, errors.New("s3.accessKey and s3.secretKey are required for embedded s3")
	}
	norm.Endpoint = "http://" + strings.TrimSpace(norm.EmbeddedAddr)
	norm.UsePathStyle = true
	return norm, nil
}

func prepareEmbeddedDirs(baseDir, bucket string) (string, string, error) {
	bucketsDir := filepath.Join(baseDir, "buckets")
	metaDir := filepath.Join(baseDir, "meta")
	for _, dir := range []string{filepath.Join(bucketsDir, bucket), metaDir} {
		if err := os.MkdirAll(dir, 0o750); err != nil {
			return "", "", fmt.Errorf("create embedded s3 dir %q: %w", dir, err)
		}
	}
	return bucketsDir, metaDir, nil
}

func launchEmbeddedServer(ctx context.Context, cfg Config, bucketsDir, metaDir string) (*EmbeddedServer, error) {
	sidecar, err := meta.NewSideCar(metaDir)
	if err != nil {
		return nil, fmt.Errorf("init embedded s3 sidecar metadata: %w", err)
	}
	be, err := posix.New(bucketsDir, sidecar, posix.PosixOpts{
		ObjectLockMode:      posix.ObjectLockModeLocal,
		ValidateBucketNames: true,
		CopyObjectThreshold: 5 << 30,
	})
	if err != nil {
		return nil, fmt.Errorf("init embedded s3 posix backend: %w", err)
	}
	srvCtx, cancel := context.WithCancel(ctx)
	readyCh := make(chan struct{}, 1)
	doneCh := make(chan error, 1)
	gwCfg := &embedgw.Config{
		RootUserAccess:    cfg.AccessKey,
		RootUserSecret:    cfg.SecretKey,
		Region:            cfg.Region,
		AllowAnyRegion:    true,
		Ports:             []string{cfg.EmbeddedAddr},
		MaxConnections:    256,
		MaxRequests:       128,
		MultipartMaxParts: 10000,
		Quiet:             true,
		CORSAllowOrigin:   "*",
		OnServicesReady: func(embedgw.OpsServices) {
			select {
			case readyCh <- struct{}{}:
			default:
			}
		},
	}
	go func() {
		doneCh <- embedgw.RunVersityGW(srvCtx, be, gwCfg)
	}()
	if exited, err := waitEmbeddedReady(srvCtx, cfg.EmbeddedAddr, readyCh, doneCh); err != nil {
		cancel()
		if !exited {
			<-doneCh
		}
		be.Shutdown()
		return nil, err
	}
	return &EmbeddedServer{
		endpoint: cfg.Endpoint,
		client:   NewClient(&cfg, nil),
		cancel:   cancel,
		done:     doneCh,
		backend:  be,
	}, nil
}

func waitEmbeddedReady(ctx context.Context, addr string, readyCh <-chan struct{}, doneCh <-chan error) (bool, error) {
	timer := time.NewTimer(embeddedS3ReadyTimeout)
	defer timer.Stop()
	select {
	case err := <-doneCh:
		if err != nil {
			return true, fmt.Errorf("embedded s3 exited early: %w", err)
		}
		return true, errors.New("embedded s3 exited before becoming ready")
	case <-ctx.Done():
		return false, ctx.Err()
	case <-timer.C:
		return false, fmt.Errorf("embedded s3 did not become ready on %s within %s", addr, embeddedS3ReadyTimeout)
	case <-readyCh:
	}
	return false, waitTCPReachable(ctx, addr, embeddedS3ReadyTimeout)
}

func waitTCPReachable(ctx context.Context, addr string, timeout time.Duration) error {
	deadline := time.Now().Add(timeout)
	for time.Now().Before(deadline) {
		conn, err := net.DialTimeout("tcp", addr, 200*time.Millisecond)
		if err == nil {
			_ = conn.Close()
			return nil
		}
		select {
		case <-ctx.Done():
			return ctx.Err()
		case <-time.After(embeddedS3DialPollInterval):
		}
	}
	return fmt.Errorf("embedded s3 port %s did not accept connections", addr)
}

// Endpoint returns the internal HTTP endpoint of the embedded S3 gateway.
func (s *EmbeddedServer) Endpoint() string { return s.endpoint }

// Client returns an S3 Interface pre-configured for the embedded gateway.
func (s *EmbeddedServer) Client() Interface { return s.client }

// Close gracefully stops the embedded gateway and releases its process-wide lock.
func (s *EmbeddedServer) Close() error {
	var runErr error
	s.closeOnce.Do(func() {
		s.cancel()
		if err := <-s.done; err != nil && !errors.Is(err, context.Canceled) {
			runErr = err
		}
		if s.backend != nil {
			s.backend.Shutdown()
		}
		if !s.unlocked {
			s.unlocked = true
			embeddedMu.Unlock()
		}
	})
	return runErr
}
