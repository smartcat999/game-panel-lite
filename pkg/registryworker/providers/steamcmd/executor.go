package steamcmd

import (
	"bufio"
	"context"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"sync"

	"github.com/smartcat999/game-panel-cloud/pkg/config"
	"github.com/smartcat999/game-panel-cloud/pkg/registryworker/driver"
)

func init() {
	driver.RegisterSteamExecutor(driver.DefaultSteamExecutorDriver, func(cfg config.RegistryConfig) driver.SteamExecutor {
		return &execSteamRunner{
			bin:      cfg.SteamCMDBin,
			workDir:  cfg.WorkerWorkDir,
			proxyURL: cfg.UpstreamProxyURL,
			username: strings.TrimSpace(cfg.SteamCMDUsername),
			password: strings.TrimSpace(cfg.SteamCMDPassword),
		}
	})
}

type execSteamRunner struct {
	mu       sync.Mutex
	bin      string
	workDir  string
	proxyURL string
	username string
	password string
}

func (r *execSteamRunner) Run(ctx context.Context, installDir string, args []string, hooks driver.SteamHooks) error {
	if !r.mu.TryLock() {
		if hooks.OnWait != nil {
			hooks.OnWait()
		}
		r.mu.Lock()
	}
	defer r.mu.Unlock()
	if err := ctx.Err(); err != nil {
		return err
	}
	if hooks.OnAcquired != nil {
		hooks.OnAcquired()
	}

	runtimeDir := filepath.Join(r.workDir, ".steamcmd")
	homeDir := filepath.Join(r.workDir, ".steam-home")
	_ = os.MkdirAll(runtimeDir, 0o755)
	_ = os.MkdirAll(homeDir, 0o755)
	_ = os.MkdirAll(installDir, 0o755)

	loginArgs, err := r.buildLoginArgs(hooks.LoginRequired)
	if err != nil {
		return err
	}
	fullArgs := append([]string{"+force_install_dir", installDir}, loginArgs...)
	fullArgs = append(fullArgs, args...)
	fullArgs = append(fullArgs, "+quit")
	cmd := exec.CommandContext(ctx, r.bin, fullArgs...)
	configureProcessGroup(cmd)
	cmd.Env = r.buildCmdEnv(homeDir, runtimeDir)
	stdout, err := cmd.StdoutPipe()
	if err != nil {
		return err
	}
	cmd.Stderr = cmd.Stdout
	if err := cmd.Start(); err != nil {
		return err
	}
	scanner := bufio.NewScanner(stdout)
	for scanner.Scan() {
		if hooks.OnLine != nil {
			hooks.OnLine(scanner.Text())
		}
	}
	return cmd.Wait()
}

func (r *execSteamRunner) buildLoginArgs(loginRequired bool) ([]string, error) {
	if !loginRequired {
		return []string{"+login", "anonymous"}, nil
	}
	if strings.TrimSpace(r.username) == "" {
		return nil, fmt.Errorf("%w: 请在 registry-worker 配置拥有该游戏的 Steam 账号（GP_REGISTRY_STEAMCMD_USERNAME / GP_REGISTRY_STEAMCMD_PASSWORD）", driver.ErrSteamLoginRequired)
	}
	if strings.TrimSpace(r.password) != "" {
		return []string{"+login", r.username, r.password}, nil
	}
	return []string{"+login", r.username}, nil
}

func (r *execSteamRunner) buildCmdEnv(homeDir, runtimeDir string) []string {
	env := []string{
		"PATH=" + os.Getenv("PATH"),
		"HOME=" + homeDir,
		"STEAMCMD_RUNTIME_DIR=" + runtimeDir,
		"STEAMCMD_HOME_DIR=" + homeDir,
	}
	if p := strings.TrimSpace(r.proxyURL); p != "" {
		env = append(env, "HTTP_PROXY="+p, "HTTPS_PROXY="+p, "http_proxy="+p, "https_proxy="+p)
	}
	return env
}
