package mq

import (
	"context"
	"errors"
	"fmt"
	"os"
	"strings"
	"sync"
	"time"

	natsserver "github.com/nats-io/nats-server/v2/server"
	"github.com/nats-io/nats.go"

	"github.com/smartcat999/game-panel-cloud/pkg/config"
)

const (
	defaultEmbeddedNATSMaxMemory = 32 << 20
	defaultEmbeddedNATSMaxStore  = 256 << 20
	embeddedNATSReadyTimeout     = 10 * time.Second
)

func init() {
	Register(config.MQDriverNATSEmbedded, openEmbeddedNATS)
}

func openEmbeddedNATS(_ context.Context, cfg *Config) (Interface, error) {
	opts, tempDir, err := buildEmbeddedNATSOptions(cfg)
	if err != nil {
		return nil, err
	}
	ns, err := natsserver.NewServer(opts)
	if err != nil {
		cleanupDir(tempDir)
		return nil, fmt.Errorf("embedded nats init: %w", err)
	}
	go ns.Start()
	if !ns.ReadyForConnections(embeddedNATSReadyTimeout) {
		ns.Shutdown()
		ns.WaitForShutdown()
		cleanupDir(tempDir)
		return nil, errors.New("embedded nats failed to become ready before timeout")
	}
	nc, err := nats.Connect("", nats.InProcessServer(ns), nats.Name("gamepanel-mq-embedded"))
	if err != nil {
		ns.Shutdown()
		ns.WaitForShutdown()
		cleanupDir(tempDir)
		return nil, fmt.Errorf("embedded nats in-process connect: %w", err)
	}
	q := &embeddedNATSQueue{
		natsQueue: natsQueue{nc: nc, maxStreamBytes: opts.JetStreamMaxStore},
		ns:        ns,
		tempDir:   tempDir,
	}
	q.initJetStream()
	return q, nil
}

func buildEmbeddedNATSOptions(cfg *Config) (*natsserver.Options, string, error) {
	storeDir := ""
	maxMem := int64(defaultEmbeddedNATSMaxMemory)
	maxStore := int64(defaultEmbeddedNATSMaxStore)
	if cfg != nil {
		storeDir = strings.TrimSpace(cfg.StoreDir)
		if cfg.MaxMemoryBytes > 0 {
			maxMem = cfg.MaxMemoryBytes
		}
		if cfg.MaxStoreBytes > 0 {
			maxStore = cfg.MaxStoreBytes
		}
	}
	tempDir := ""
	if storeDir == "" {
		dir, err := os.MkdirTemp("", "gp-nats-*")
		if err != nil {
			return nil, "", fmt.Errorf("embedded nats temp store dir: %w", err)
		}
		storeDir = dir
		tempDir = dir
	} else if err := os.MkdirAll(storeDir, 0o750); err != nil {
		return nil, "", fmt.Errorf("embedded nats store dir %q: %w", storeDir, err)
	}
	return &natsserver.Options{
		ServerName:         "gamepanel-embedded-nats",
		DontListen:         true,
		NoLog:              true,
		NoSigs:             true,
		JetStream:          true,
		StoreDir:           storeDir,
		JetStreamMaxMemory: maxMem,
		JetStreamMaxStore:  maxStore,
	}, tempDir, nil
}

func cleanupDir(dir string) {
	if dir != "" {
		_ = os.RemoveAll(dir)
	}
}

type embeddedNATSQueue struct {
	natsQueue
	ns        *natsserver.Server
	tempDir   string
	closeOnce sync.Once
}

func (e *embeddedNATSQueue) Close() error {
	e.closeOnce.Do(func() {
		if e.nc != nil {
			e.nc.Close()
		}
		if e.ns != nil {
			e.ns.Shutdown()
			e.ns.WaitForShutdown()
		}
		cleanupDir(e.tempDir)
	})
	return nil
}
