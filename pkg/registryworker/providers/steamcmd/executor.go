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

	fullArgs, cleanup, err := r.buildExecArgs(runtimeDir, installDir, args, hooks.LoginRequired)
	if err != nil {
		return err
	}
	if cleanup != nil {
		defer cleanup()
	}
	cmd := exec.CommandContext(ctx, r.bin, fullArgs...)
	configureProcessGroup(cmd)
	cmd.Env = r.buildCmdEnv(homeDir, runtimeDir, hooks.ProxyURL)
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
			hooks.OnLine(r.redactOutputLine(scanner.Text()))
		}
	}
	return cmd.Wait()
}

func (r *execSteamRunner) buildExecArgs(runtimeDir, installDir string, args []string, loginRequired bool) ([]string, func(), error) {
	if loginRequired && strings.TrimSpace(r.password) != "" {
		scriptPath, err := r.writeLoginRunScript(runtimeDir, installDir, args)
		if err != nil {
			return nil, nil, err
		}
		return []string{"+runscript", scriptPath}, func() { _ = os.Remove(scriptPath) }, nil
	}
	loginArgs, err := r.buildLoginArgs(loginRequired)
	if err != nil {
		return nil, nil, err
	}
	fullArgs := append([]string{"+force_install_dir", installDir}, loginArgs...)
	fullArgs = append(fullArgs, args...)
	return append(fullArgs, "+quit"), nil, nil
}

func (r *execSteamRunner) buildLoginArgs(loginRequired bool) ([]string, error) {
	if !loginRequired {
		return []string{"+login", "anonymous"}, nil
	}
	if strings.TrimSpace(r.username) == "" {
		return nil, fmt.Errorf("%w: 请在 registry-worker 配置拥有该游戏的 Steam 账号（GP_REGISTRY_STEAMCMD_USERNAME / GP_REGISTRY_STEAMCMD_PASSWORD）", driver.ErrSteamLoginRequired)
	}
	return []string{"+login", strings.TrimSpace(r.username)}, nil
}

func (r *execSteamRunner) writeLoginRunScript(runtimeDir, installDir string, args []string) (string, error) {
	user := strings.TrimSpace(r.username)
	if user == "" {
		return "", fmt.Errorf("%w: 请在 registry-worker 配置拥有该游戏的 Steam 账号（GP_REGISTRY_STEAMCMD_USERNAME / GP_REGISTRY_STEAMCMD_PASSWORD）", driver.ErrSteamLoginRequired)
	}
	lines, err := formatRunScriptLines(installDir, user, r.password, args)
	if err != nil {
		return "", err
	}
	f, err := os.CreateTemp(runtimeDir, ".steam-runscript-*.txt")
	if err != nil {
		return "", fmt.Errorf("create steamcmd runscript: %w", err)
	}
	name := f.Name()
	if err := f.Chmod(0o600); err != nil {
		_ = f.Close()
		_ = os.Remove(name)
		return "", fmt.Errorf("chmod steamcmd runscript: %w", err)
	}
	if _, err := f.WriteString(strings.Join(lines, "\n") + "\n"); err != nil {
		_ = f.Close()
		_ = os.Remove(name)
		return "", fmt.Errorf("write steamcmd runscript: %w", err)
	}
	if err := f.Close(); err != nil {
		_ = os.Remove(name)
		return "", fmt.Errorf("close steamcmd runscript: %w", err)
	}
	return name, nil
}

func formatRunScriptLines(installDir, user, password string, args []string) ([]string, error) {
	qDir, err := quoteSteamScriptArg(installDir)
	if err != nil {
		return nil, err
	}
	qUser, err := quoteSteamScriptArg(user)
	if err != nil {
		return nil, err
	}
	qPass, err := quoteSteamScriptArg(password)
	if err != nil {
		return nil, err
	}
	lines := []string{
		"force_install_dir " + qDir,
		"login " + qUser + " " + qPass,
	}
	var cur []string
	for _, a := range args {
		if strings.HasPrefix(a, "+") {
			if len(cur) > 0 {
				lines = append(lines, strings.Join(cur, " "))
				cur = nil
			}
			a = strings.TrimPrefix(a, "+")
		}
		quoted, err := quoteSteamScriptArg(a)
		if err != nil {
			return nil, err
		}
		cur = append(cur, quoted)
	}
	if len(cur) > 0 {
		lines = append(lines, strings.Join(cur, " "))
	}
	return append(lines, "quit"), nil
}

func quoteSteamScriptArg(v string) (string, error) {
	if strings.ContainsAny(v, "\r\n\x00") {
		return "", fmt.Errorf("steamcmd argument contains control characters")
	}
	if v == "" || strings.ContainsAny(v, " \t\"\\") {
		escaped := strings.ReplaceAll(v, `\`, `\\`)
		escaped = strings.ReplaceAll(escaped, `"`, `\"`)
		return `"` + escaped + `"`, nil
	}
	return v, nil
}

func (r *execSteamRunner) redactOutputLine(line string) string {
	if r == nil || strings.TrimSpace(r.password) == "" {
		return line
	}
	return strings.ReplaceAll(line, r.password, "[REDACTED]")
}

func (r *execSteamRunner) buildCmdEnv(homeDir, runtimeDir, overrideProxy string) []string {
	env := []string{
		"PATH=" + os.Getenv("PATH"),
		"HOME=" + homeDir,
		"STEAMCMD_RUNTIME_DIR=" + runtimeDir,
		"STEAMCMD_HOME_DIR=" + homeDir,
	}
	p := strings.TrimSpace(overrideProxy)
	if p == "" {
		p = strings.TrimSpace(r.proxyURL)
	}
	if p != "" {
		env = append(env, "HTTP_PROXY="+p, "HTTPS_PROXY="+p, "http_proxy="+p, "https_proxy="+p)
	}
	return env
}
