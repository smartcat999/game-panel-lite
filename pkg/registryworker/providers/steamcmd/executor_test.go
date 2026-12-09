//go:build unix

package steamcmd

import (
	"context"
	"errors"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"syscall"
	"testing"
	"time"

	"github.com/smartcat999/game-panel-cloud/pkg/registryworker/driver"
)

func TestRunKillsProcessGroupOnContextCancel(t *testing.T) {
	tmp := t.TempDir()
	pidFile := filepath.Join(tmp, "child.pid")
	script := filepath.Join(tmp, "fake-steamcmd.sh")
	body := "#!/bin/sh\nsleep 30 &\nchild=$!\nprintf '%s\\n' \"$child\" > \"" + pidFile + "\"\necho ready\nwait \"$child\"\n"
	if err := os.WriteFile(script, []byte(body), 0o755); err != nil {
		t.Fatalf("write script: %v", err)
	}

	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()

	runner := &execSteamRunner{bin: script, workDir: tmp}
	start := time.Now()
	err := runner.Run(ctx, filepath.Join(tmp, "install"), nil, driver.SteamHooks{
		OnLine: func(line string) {
			if strings.TrimSpace(line) == "ready" {
				cancel()
			}
		},
	})
	elapsed := time.Since(start)
	if err == nil {
		t.Fatal("expected cancelled Run to return error")
	}
	if elapsed >= 3*time.Second {
		t.Fatalf("expected process group cancel to return quickly, took %v", elapsed)
	}
	assertChildProcessDead(t, pidFile)
}

func assertChildProcessDead(t *testing.T, pidFile string) {
	t.Helper()
	raw, err := os.ReadFile(pidFile)
	if err != nil {
		t.Fatalf("read child pid file: %v", err)
	}
	pid, err := strconv.Atoi(strings.TrimSpace(string(raw)))
	if err != nil || pid <= 0 {
		t.Fatalf("invalid child pid %q: %v", string(raw), err)
	}
	deadline := time.Now().Add(2 * time.Second)
	for time.Now().Before(deadline) {
		if killErr := syscall.Kill(pid, 0); errors.Is(killErr, syscall.ESRCH) {
			return
		}
		time.Sleep(25 * time.Millisecond)
	}
	t.Fatalf("expected child process %d to be terminated with SIGKILL", pid)
}

func TestBuildLoginArgsFailClosedAndAuthenticated(t *testing.T) {
	anon := &execSteamRunner{}
	args, err := anon.buildLoginArgs(false)
	if err != nil || len(args) != 2 || args[0] != "+login" || args[1] != "anonymous" {
		t.Fatalf("unexpected anonymous login args: %v err=%v", args, err)
	}
	if _, err := anon.buildLoginArgs(true); !errors.Is(err, driver.ErrSteamLoginRequired) {
		t.Fatalf("expected ErrSteamLoginRequired when username empty, got %v", err)
	}
	authedNoPass := &execSteamRunner{username: "botuser"}
	args, err = authedNoPass.buildLoginArgs(true)
	if err != nil || len(args) != 2 || args[1] != "botuser" {
		t.Fatalf("unexpected username-only login args: %v err=%v", args, err)
	}
}

func TestRunAuthenticatedUsesRunscriptAndRedactsPassword(t *testing.T) {
	tmp := t.TempDir()
	argvFile := filepath.Join(tmp, "argv.txt")
	scriptCopy := filepath.Join(tmp, "script-copy.txt")
	modeFile := filepath.Join(tmp, "mode.txt")
	fakeBin := filepath.Join(tmp, "fake-steamcmd.sh")
	body := "#!/bin/sh\n" +
		"printf '%s\\n' \"$@\" > \"" + argvFile + "\"\n" +
		"if [ \"$1\" = \"+runscript\" ] && [ -f \"$2\" ]; then\n" +
		"  cp \"$2\" \"" + scriptCopy + "\"\n" +
		"  ls -ld \"$2\" > \"" + modeFile + "\"\n" +
		"fi\n" +
		"echo 'Logging in user botuser with secret-pw-123'\n"
	if err := os.WriteFile(fakeBin, []byte(body), 0o755); err != nil {
		t.Fatalf("write fake steamcmd: %v", err)
	}

	var lines []string
	runner := &execSteamRunner{bin: fakeBin, workDir: tmp, username: "botuser", password: "secret-pw-123"}
	err := runner.Run(context.Background(), filepath.Join(tmp, "install"), []string{"+app_update", "2394010", "validate"}, driver.SteamHooks{
		LoginRequired: true,
		OnLine:        func(line string) { lines = append(lines, line) },
	})
	if err != nil {
		t.Fatalf("Run failed: %v", err)
	}

	rawArgv, err := os.ReadFile(argvFile)
	if err != nil {
		t.Fatalf("read argv: %v", err)
	}
	if strings.Contains(string(rawArgv), "secret-pw-123") {
		t.Fatalf("password leaked into process argv: %q", string(rawArgv))
	}
	argvLines := strings.Split(strings.TrimSpace(string(rawArgv)), "\n")
	if len(argvLines) != 2 || argvLines[0] != "+runscript" {
		t.Fatalf("expected +runscript invocation, got %v", argvLines)
	}
	if _, err := os.Stat(argvLines[1]); !os.IsNotExist(err) {
		t.Fatalf("expected temporary runscript %q to be deleted after Run", argvLines[1])
	}

	copied, err := os.ReadFile(scriptCopy)
	if err != nil {
		t.Fatalf("read copied runscript: %v", err)
	}
	if !strings.Contains(string(copied), "login botuser secret-pw-123\n") || !strings.Contains(string(copied), "app_update 2394010 validate\n") {
		t.Fatalf("unexpected runscript contents:\n%s", string(copied))
	}
	modeRaw, _ := os.ReadFile(modeFile)
	if !strings.HasPrefix(strings.TrimSpace(string(modeRaw)), "-rw-------") {
		t.Fatalf("expected 0600 permissions on runscript, got %q", strings.TrimSpace(string(modeRaw)))
	}
	if len(lines) != 1 || strings.Contains(lines[0], "secret-pw-123") || !strings.Contains(lines[0], "[REDACTED]") {
		t.Fatalf("expected password redacted in output lines, got %v", lines)
	}
}
