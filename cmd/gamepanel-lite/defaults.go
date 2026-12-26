package main

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"fmt"
	"net"
	"os"
	"path/filepath"
	"strings"

	corev1 "github.com/smartcat999/game-panel-cloud/pkg/apis/core/v1"
	"github.com/smartcat999/game-panel-cloud/pkg/apiserver"
	"github.com/smartcat999/game-panel-cloud/pkg/config"
	"github.com/smartcat999/game-panel-cloud/pkg/infra/s3"
	"github.com/smartcat999/game-panel-cloud/pkg/repo"
	nodedb "github.com/smartcat999/game-panel-cloud/pkg/repo/core/node"
	tenantdb "github.com/smartcat999/game-panel-cloud/pkg/repo/core/tenant"
)

const (
	defaultLiteNodeName = "local"
	legacyLiteNodeName  = "node-local-01"
)

func applyLiteProfile(cfg *config.Config) error {
	cfg.Edition = config.EditionLite
	cfg.Server.EnableController = true
	dataDir := resolveLiteDataDir(cfg)
	if err := os.MkdirAll(dataDir, 0o750); err != nil {
		return fmt.Errorf("create lite data dir %q: %w", dataDir, err)
	}
	if strings.TrimSpace(cfg.Cache.Driver) == "" {
		cfg.Cache.Driver = config.CacheDriverMemory
	}
	if strings.TrimSpace(cfg.MQ.Driver) == "" {
		cfg.MQ.Driver = config.MQDriverNATSEmbedded
		if strings.TrimSpace(cfg.MQ.StoreDir) == "" {
			cfg.MQ.StoreDir = filepath.Join(dataDir, "nats")
		}
	}
	if err := configureLiteS3(cfg, dataDir); err != nil {
		return err
	}
	if strings.TrimSpace(cfg.Observability.LocalMetricsDir) == "" {
		cfg.Observability.LocalMetricsDir = filepath.Join(dataDir, "metrics")
	}
	configureLiteLocalEndpoints(cfg)
	cfg.Default()
	config.Set(cfg)
	return cfg.Validate()
}

func resolveLiteDataDir(cfg *config.Config) string {
	if raw := strings.TrimSpace(os.Getenv("GP_LITE_DATA_DIR")); raw != "" {
		return raw
	}
	work := strings.TrimSpace(cfg.Agent.WorkDir)
	if work != "" && work != "/tmp/gamepanel/instances" {
		return filepath.Join(filepath.Dir(work), "lite-data")
	}
	return "/var/lib/gamepanel/lite-data"
}

func configureLiteS3(cfg *config.Config, dataDir string) error {
	if cfg.S3.IsConfigured() && !cfg.S3.Embedded {
		return nil
	}
	cfg.S3.Embedded = true
	if strings.TrimSpace(cfg.S3.EmbeddedDir) == "" {
		cfg.S3.EmbeddedDir = filepath.Join(dataDir, "objects")
	}
	if strings.TrimSpace(cfg.S3.EmbeddedAddr) == "" {
		cfg.S3.EmbeddedAddr = "127.0.0.1:8333"
	}
	if strings.TrimSpace(cfg.S3.AccessKey) == "" {
		cfg.S3.AccessKey = "gplite"
	}
	if strings.TrimSpace(cfg.S3.SecretKey) == "" {
		secret, err := loadOrCreateSecretFile(filepath.Join(dataDir, ".s3-secret"))
		if err != nil {
			return err
		}
		cfg.S3.SecretKey = secret
	}
	cfg.S3.Endpoint = "http://" + strings.TrimSpace(cfg.S3.EmbeddedAddr)
	if strings.TrimSpace(cfg.S3.PublicEndpoint) == "" {
		cfg.S3.PublicEndpoint = s3.ProxyPathPrefix
	}
	cfg.S3.UsePathStyle = true
	return nil
}

func configureLiteLocalEndpoints(cfg *config.Config) {
	port := "8080"
	if _, p, err := net.SplitHostPort(cfg.Server.Addr); err == nil && p != "" {
		port = p
	}
	localAPI := "http://127.0.0.1:" + port
	cfg.Agent.APIServerURL = localAPI
	cfg.Client.ServerURL = localAPI
	if strings.TrimSpace(os.Getenv("GP_AGENT_NODE_NAME")) == "" &&
		(cfg.Agent.NodeName == "" || cfg.Agent.NodeName == legacyLiteNodeName) {
		cfg.Agent.NodeName = defaultLiteNodeName
	}
	if strings.TrimSpace(cfg.Registry.WorkerToken) == "" {
		cfg.Registry.WorkerToken = cfg.Agent.Token
	}
	cfg.Client.Token = cfg.Registry.WorkerToken
}

func bootstrapLite(ctx context.Context, reg *repo.Registry, cfg *config.Config) error {
	adoptLegacyLiteNodeName(ctx, reg, cfg)
	if err := apiserver.Bootstrap(ctx, reg, cfg.Bootstrap.AdminUser, cfg.Bootstrap.AdminEmail, cfg.Bootstrap.AdminPassword); err != nil {
		return err
	}
	if cfg.Bootstrap.AdminUser == "" {
		return nil
	}
	tDB := tenantdb.NewDB(reg.Pool())
	t, err := tDB.Get(ctx, cfg.Bootstrap.AdminUser)
	if err != nil || t == nil || len(t.Spec.UnlimitedQuota) > 0 {
		return nil
	}
	t.Spec.UnlimitedQuota = []corev1.ResourceName{
		corev1.ResourceCPU,
		corev1.ResourceMemory,
		corev1.ResourceStorage,
		corev1.ResourceInstances,
		corev1.ResourceBackups,
		corev1.ResourceBackupStorage,
	}
	_, _ = tDB.Update(ctx, t)
	return nil
}

func adoptLegacyLiteNodeName(ctx context.Context, reg *repo.Registry, cfg *config.Config) {
	if strings.TrimSpace(os.Getenv("GP_AGENT_NODE_NAME")) != "" || cfg.Agent.NodeName != defaultLiteNodeName {
		return
	}
	nDB := nodedb.NewDB(reg.Pool())
	if existing, err := nDB.Get(ctx, defaultLiteNodeName); err == nil && existing != nil {
		return
	}
	if legacy, err := nDB.Get(ctx, legacyLiteNodeName); err == nil && legacy != nil {
		cfg.Agent.NodeName = legacyLiteNodeName
	}
}

func loadOrCreateSecretFile(path string) (string, error) {
	if data, err := os.ReadFile(path); err == nil {
		if trimmed := strings.TrimSpace(string(data)); len(trimmed) >= 16 {
			return trimmed, nil
		}
	}
	buf := make([]byte, 24)
	if _, err := rand.Read(buf); err != nil {
		return "", fmt.Errorf("generate lite secret: %w", err)
	}
	secret := hex.EncodeToString(buf)
	if err := os.WriteFile(path, []byte(secret+"\n"), 0o600); err != nil {
		return "", fmt.Errorf("persist lite secret %q: %w", path, err)
	}
	return secret, nil
}
