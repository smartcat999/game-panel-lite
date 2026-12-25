package main

import (
	"context"
	"errors"
	"fmt"
	"net/http"
	"os"
	"sync"
	"time"

	"github.com/smartcat999/game-panel-cloud/pkg/agent"
	"github.com/smartcat999/game-panel-cloud/pkg/apiserver"
	"github.com/smartcat999/game-panel-cloud/pkg/client"
	"github.com/smartcat999/game-panel-cloud/pkg/config"
	"github.com/smartcat999/game-panel-cloud/pkg/controller"
	"github.com/smartcat999/game-panel-cloud/pkg/infra/cache"
	"github.com/smartcat999/game-panel-cloud/pkg/infra/log"
	"github.com/smartcat999/game-panel-cloud/pkg/infra/mq"
	promclient "github.com/smartcat999/game-panel-cloud/pkg/infra/prometheus"
	"github.com/smartcat999/game-panel-cloud/pkg/infra/runtime"
	"github.com/smartcat999/game-panel-cloud/pkg/infra/s3"
	settingmodel "github.com/smartcat999/game-panel-cloud/pkg/models/core/setting"
	"github.com/smartcat999/game-panel-cloud/pkg/registryworker"
	"github.com/smartcat999/game-panel-cloud/pkg/repo"
)

func main() {
	cmd := config.NewCommand("gamepanel-lite", "GamePanel Lite single-host all-in-one control plane", runLite)
	cmd.AddCommand(newResetPasswordCommand())
	if err := cmd.Execute(); err != nil {
		log.Error("gamepanel-lite exited with error", "error", err)
		os.Exit(1)
	}
}

func runLite(ctx context.Context, cfg *config.Config) error {
	if err := applyLiteProfile(cfg); err != nil {
		return err
	}
	reg, closeDB, err := repo.Open(ctx, &cfg.Database)
	if err != nil {
		return err
	}
	defer closeDB()

	closeEmbedded, err := startLiteInfra(ctx, cfg, reg)
	if err != nil {
		return err
	}
	defer closeEmbedded()

	cacheStore, err := cache.Open(ctx, &cfg.Cache)
	if err != nil {
		return err
	}
	defer func() { _ = cacheStore.Close() }()

	mqBus, err := mq.Open(ctx, &cfg.MQ)
	if err != nil {
		return err
	}
	defer func() { _ = mqBus.Close() }()

	if err := bootstrapLite(ctx, reg, cfg); err != nil {
		return err
	}
	return runLiteServices(ctx, cfg, reg, cacheStore, mqBus)
}

func startLiteInfra(ctx context.Context, cfg *config.Config, reg *repo.Registry) (func(), error) {
	var cleanups []func()
	rollback := func() {
		for i := len(cleanups) - 1; i >= 0; i-- {
			cleanups[i]()
		}
	}
	if cfg.S3.Embedded {
		embS3, err := s3.StartEmbedded(ctx, &cfg.S3)
		if err != nil {
			return nil, fmt.Errorf("start embedded s3: %w", err)
		}
		cleanups = append(cleanups, func() { _ = embS3.Close() })
		s3.SetDefault(embS3.Client())
	}
	settingmodel.ResetBaseline()
	if err := settingmodel.ApplyAll(ctx, reg, &cfg.Auth); err != nil {
		log.Warn("gamepanel-lite: failed to load persisted settings overrides", "error", err)
	}
	closeMetrics, err := promclient.EnableLocalStorage(cfg.Observability.LocalMetricsDir, cfg.Observability.LocalMetricsRetention)
	if err != nil {
		rollback()
		return nil, fmt.Errorf("init local metrics storage: %w", err)
	}
	cleanups = append(cleanups, func() { _ = closeMetrics() })
	return rollback, nil
}

func runLiteServices(ctx context.Context, cfg *config.Config, reg *repo.Registry, cacheStore cache.Interface, mqBus mq.Interface) error {
	runCtx, cancel := context.WithCancel(ctx)
	defer cancel()

	mgr, err := controller.Setup(runCtx, reg, cacheStore, mqBus, cfg)
	if err != nil {
		return err
	}
	drivers := runtime.NewDefaultRegistry(cfg.Agent.WorkDir)
	srv := apiserver.NewServer(&cfg.Server, &cfg.Auth, reg, cacheStore, drivers, mqBus)

	var wg sync.WaitGroup
	errCh := make(chan error, 4)
	launch := func(name string, fn func() error) {
		wg.Add(1)
		go func() {
			defer wg.Done()
			if rErr := fn(); rErr != nil && !errors.Is(rErr, context.Canceled) {
				log.Error("lite component exited with error", "component", name, "error", rErr)
				errCh <- fmt.Errorf("%s: %w", name, rErr)
				cancel()
			}
		}()
	}

	launch("controller", func() error { return mgr.Run(runCtx) })
	launch("apiserver", func() error { return srv.Run(runCtx) })

	if err := waitLocalLivez(runCtx, cfg.Agent.APIServerURL); err != nil {
		cancel()
		wg.Wait()
		return err
	}
	ag := agent.NewAgent(&cfg.Agent, drivers)
	launch("node-agent", func() error { return ag.Run(runCtx) })

	if workerCli, err := client.NewRegistryWorkerFromConfig(cfg); err == nil {
		worker := registryworker.New(cfg, workerCli)
		launch("registry-worker", func() error { return worker.Run(runCtx) })
	} else {
		log.Warn("gamepanel-lite: skipping embedded registry-worker", "error", err)
	}

	var firstErr error
	select {
	case <-runCtx.Done():
	case firstErr = <-errCh:
	}
	cancel()
	wg.Wait()
	return firstErr
}

func waitLocalLivez(ctx context.Context, baseURL string) error {
	deadline := time.Now().Add(15 * time.Second)
	cli := &http.Client{Timeout: 500 * time.Millisecond}
	target := baseURL + "/livez"
	for time.Now().Before(deadline) {
		req, err := http.NewRequestWithContext(ctx, http.MethodGet, target, nil)
		if err != nil {
			return err
		}
		resp, err := cli.Do(req)
		if err == nil {
			_ = resp.Body.Close()
			if resp.StatusCode == http.StatusOK {
				return nil
			}
		}
		select {
		case <-ctx.Done():
			return ctx.Err()
		case <-time.After(50 * time.Millisecond):
		}
	}
	return fmt.Errorf("apiserver did not become live at %s", target)
}
