package forge

import (
	"bufio"
	"bytes"
	"context"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"time"

	registryv1 "github.com/smartcat999/game-panel-cloud/pkg/apis/registry/v1"
	"github.com/smartcat999/game-panel-cloud/pkg/config"
	"github.com/smartcat999/game-panel-cloud/pkg/infra/addonmirror"
	"github.com/smartcat999/game-panel-cloud/pkg/registryworker/driver"
)

const (
	installerTimeout     = 10 * time.Minute
	maxInstallerAttempts = 2
)

type installerRunner func(ctx context.Context, installerJar, stagingDir, proxyURL string, rep driver.Reporter) error

func init() {
	driver.RegisterSyncDriver(registryv1.UpstreamProviderForge, "*", newBundleDriver(nil))
}

type bundleDriver struct {
	runInstaller installerRunner
}

func newBundleDriver(runner installerRunner) *bundleDriver {
	if runner == nil {
		runner = runForgeInstaller
	}
	return &bundleDriver{runInstaller: runner}
}

func (*bundleDriver) Name() string { return "forge-bundle" }

func (d *bundleDriver) Sync(ctx context.Context, req driver.SyncRequest) (*driver.BuiltPayload, error) {
	if req.Reporter != nil {
		req.Reporter.Stage(registryv1.ArtifactStageResolving, 3, "正在解析 Minecraft Forge 服务端版本")
	}
	rel, err := req.Mirror.ResolveRelease(ctx, req.Source, addonmirror.ResolveReleaseRequest{
		Package:   req.Artifact.Spec.Package,
		Version:   req.Artifact.Spec.Version,
		SourceURL: req.Artifact.Spec.SourceURL,
	})
	if err != nil {
		return nil, err
	}
	if reused := tryReuseCachedPayload(ctx, req, rel); reused != nil {
		return reused, nil
	}
	installerPath, err := downloadInstallerJar(ctx, req, rel)
	if err != nil {
		return nil, err
	}
	stagingDir := filepath.Join(req.TmpDir, "forge-bundle")
	if err := os.MkdirAll(stagingDir, 0o755); err != nil {
		return nil, err
	}
	if req.Reporter != nil {
		req.Reporter.Stage(registryv1.ArtifactStageArchiving, 45, "正在构建 Minecraft Forge 服务端运行时")
	}
	proxyURL := resolveProxyURL(req.Upstream)
	if err := d.runInstaller(ctx, installerPath, stagingDir, proxyURL, req.Reporter); err != nil {
		return nil, err
	}
	if err := finalizeForgeDir(stagingDir); err != nil {
		return nil, err
	}
	return packForgeBundle(ctx, req, rel, stagingDir)
}

func tryReuseCachedPayload(ctx context.Context, req driver.SyncRequest, rel *addonmirror.ResolvedRelease) *driver.BuiltPayload {
	if rel.Build == "" {
		return nil
	}
	reused := req.Runtime.ReusableArtifactPayload(ctx, req.Reporter, req.Artifact, rel.Build, rel.PublishedAt, rel.UpstreamURL)
	if reused == nil {
		return nil
	}
	reused.GameVersions = driver.FirstSlice(rel.GameVersions, req.Artifact.Spec.GameVersions)
	reused.Loaders = driver.FirstSlice(rel.Loaders, req.Artifact.Spec.Loaders)
	return reused
}

func downloadInstallerJar(ctx context.Context, req driver.SyncRequest, rel *addonmirror.ResolvedRelease) (string, error) {
	if req.Reporter != nil {
		req.Reporter.Stage(registryv1.ArtifactStageDownloading, 10, "正在下载 Minecraft Forge 安装器")
	}
	dstPath := filepath.Join(req.TmpDir, "forge-installer.jar")
	client := req.Mirror.DownloadHTTPClient()
	urls := driver.CollectCandidateURLs(rel.DownloadURL, rel.FallbackDownloadURLs)
	var lastErr error
	for _, u := range urls {
		if err := fetchFile(ctx, client, u, dstPath); err == nil {
			return dstPath, nil
		} else {
			lastErr = err
		}
	}
	return "", fmt.Errorf("download Forge installer: %w", lastErr)
}

func fetchFile(ctx context.Context, client *http.Client, rawURL, dstPath string) error {
	httpReq, err := http.NewRequestWithContext(ctx, http.MethodGet, rawURL, nil)
	if err != nil {
		return err
	}
	httpReq.Header.Set("User-Agent", "GamePanel-RegistryWorker/1.0")
	resp, err := client.Do(httpReq)
	if err != nil {
		return err
	}
	defer func() { _ = resp.Body.Close() }()
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return fmt.Errorf("HTTP %d from %s", resp.StatusCode, rawURL)
	}
	f, err := os.Create(dstPath)
	if err != nil {
		return err
	}
	_, cErr := io.Copy(f, io.LimitReader(resp.Body, 256<<20))
	closeErr := f.Close()
	if cErr != nil {
		return cErr
	}
	return closeErr
}

func resolveProxyURL(up *registryv1.Upstream) string {
	if up != nil && strings.TrimSpace(up.ProxyURL) != "" {
		return strings.TrimSpace(up.ProxyURL)
	}
	cfg := config.Get()
	if p := strings.TrimSpace(cfg.Registry.UpstreamProxyURL); p != "" {
		return p
	}
	return strings.TrimSpace(cfg.AddonMirror.UpstreamProxyURL)
}

func buildJVMProxyArgs(rawProxy string) []string {
	trimmed := strings.TrimSpace(rawProxy)
	if trimmed == "" {
		return nil
	}
	u, err := url.Parse(trimmed)
	if err != nil || u.Hostname() == "" {
		return nil
	}
	host, port := u.Hostname(), u.Port()
	switch strings.ToLower(u.Scheme) {
	case "socks5", "socks5h":
		args := []string{"-DsocksProxyHost=" + host}
		if port != "" {
			args = append(args, "-DsocksProxyPort="+port)
		}
		return args
	case "http", "https":
		args := []string{
			"-Dhttp.proxyHost=" + host,
			"-Dhttps.proxyHost=" + host,
			"-Dhttp.nonProxyHosts=localhost|127.0.0.1",
		}
		if port != "" {
			args = append(args, "-Dhttp.proxyPort="+port, "-Dhttps.proxyPort="+port)
		}
		return args
	default:
		return nil
	}
}

func runForgeInstaller(ctx context.Context, installerJar, stagingDir, proxyURL string, rep driver.Reporter) error {
	args := append([]string{"-Xmx1G"}, buildJVMProxyArgs(proxyURL)...)
	args = append(args, "-jar", installerJar, "--installServer", ".")
	var lastErr error
	for attempt := 1; attempt <= maxInstallerAttempts; attempt++ {
		if ctx.Err() != nil {
			return ctx.Err()
		}
		runCtx, cancel := context.WithTimeout(ctx, installerTimeout)
		cmd := exec.CommandContext(runCtx, "java", args...)
		cmd.Dir = stagingDir
		var outBuf bytes.Buffer
		cmd.Stdout = &outBuf
		cmd.Stderr = &outBuf
		err := cmd.Run()
		cancel()
		streamTailLogs(rep, outBuf.Bytes(), err != nil)
		if err == nil {
			return nil
		}
		lastErr = err
		if rep != nil && attempt < maxInstallerAttempts {
			rep.Logf("Forge 安装器尝试 %d/%d 失败，准备重试: %v", attempt, maxInstallerAttempts, err)
		}
	}
	return fmt.Errorf("forge installer failed: %w", lastErr)
}

func finalizeForgeDir(stagingDir string) error {
	found := false
	if argsPath := findUnixArgs(stagingDir); argsPath != "" {
		data, err := os.ReadFile(argsPath)
		if err != nil {
			return err
		}
		if err := os.WriteFile(filepath.Join(stagingDir, "forge-unix-args.txt"), data, 0o644); err != nil {
			return err
		}
		found = true
	}
	if shim := findForgeShim(stagingDir); shim != "" {
		found = true
	}
	if !found {
		return fmt.Errorf("forge installer produced neither unix_args.txt nor forge-*-shim.jar")
	}
	_ = os.Remove(filepath.Join(stagingDir, "run.bat"))
	cleanInstallerLogs(stagingDir)
	return nil
}

func findUnixArgs(stagingDir string) string {
	pattern := filepath.Join(stagingDir, "libraries", "net", "minecraftforge", "forge", "*", "unix_args.txt")
	if matches, _ := filepath.Glob(pattern); len(matches) > 0 {
		return matches[0]
	}
	return ""
}

func findForgeShim(stagingDir string) string {
	if matches, _ := filepath.Glob(filepath.Join(stagingDir, "forge-*-shim.jar")); len(matches) > 0 {
		return matches[0]
	}
	return ""
}

func cleanInstallerLogs(stagingDir string) {
	entries, _ := os.ReadDir(stagingDir)
	for _, ent := range entries {
		if !ent.IsDir() && strings.HasSuffix(strings.ToLower(ent.Name()), ".log") {
			_ = os.Remove(filepath.Join(stagingDir, ent.Name()))
		}
	}
}

func packForgeBundle(ctx context.Context, req driver.SyncRequest, rel *addonmirror.ResolvedRelease, stagingDir string) (*driver.BuiltPayload, error) {
	if req.Reporter != nil {
		req.Reporter.Stage(registryv1.ArtifactStageArchiving, 85, "正在打包 Minecraft Forge 离线服务端")
	}
	archivePath := filepath.Join(req.TmpDir, filepath.Base(rel.FileName))
	sizeBytes, shaHex, err := driver.ArchiveTreeTarGzWithProgress(ctx, stagingDir, archivePath, req.Reporter)
	if err != nil {
		return nil, fmt.Errorf("archive Forge bundle: %w", err)
	}
	return &driver.BuiltPayload{
		LocalPath:     archivePath,
		StagingDir:    stagingDir,
		FileName:      filepath.Base(rel.FileName),
		MediaType:     "application/gzip",
		ArchiveFormat: registryv1.ArchiveFormatTarGz,
		TargetPath:    ".",
		SizeBytes:     sizeBytes,
		SHA256Hex:     shaHex,
		Build:         rel.Build,
		GameVersions:  []string{rel.Version},
		Loaders:       []string{registryv1.ModrinthLoaderForge},
		PublishedAt:   rel.PublishedAt,
		UpstreamURL:   rel.UpstreamURL,
	}, nil
}

func streamTailLogs(rep driver.Reporter, raw []byte, failed bool) {
	if rep == nil || len(raw) == 0 {
		return
	}
	var lines []string
	sc := bufio.NewScanner(bytes.NewReader(raw))
	for sc.Scan() {
		if line := strings.TrimSpace(sc.Text()); line != "" {
			lines = append(lines, line)
		}
	}
	keep := 8
	if failed {
		keep = 25
	}
	if len(lines) > keep {
		lines = lines[len(lines)-keep:]
	}
	for _, line := range lines {
		rep.LogLine("[forge-installer] " + line)
	}
}
