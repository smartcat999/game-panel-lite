package addonmirror

import (
	"context"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/url"
	"strings"
	"sync"
	"time"
)

const (
	probePerTargetTimeout = 8 * time.Second
	probeUserAgent        = "GamePanelCloud-ProxyProbe/1.0"
)

// ProbeTarget defines an upstream endpoint used to verify outbound or proxy reachability.
type ProbeTarget struct {
	Name string
	URL  string
}

// ProbeResult captures the outcome of probing a single upstream target.
type ProbeResult struct {
	Name       string
	URL        string
	OK         bool
	StatusCode int
	LatencyMs  int64
	Error      string
}

// DefaultProbeTargets returns representative upstream hosts (GitHub, GitHub release assets CDN, Modrinth).
func DefaultProbeTargets() []ProbeTarget {
	return []ProbeTarget{
		{Name: "GitHub", URL: "https://github.com"},
		{Name: "GitHub Assets", URL: "https://release-assets.githubusercontent.com"},
		{Name: "Modrinth", URL: "https://api.modrinth.com/v2"},
	}
}

// ValidateProxyURL validates an optional proxy URL (empty means direct connection).
func ValidateProxyURL(raw string) (string, error) {
	trimmed := strings.TrimSpace(raw)
	if trimmed == "" {
		return "", nil
	}
	u, err := url.Parse(trimmed)
	if err != nil {
		return "", fmt.Errorf("代理地址格式无效: %w", err)
	}
	scheme := strings.ToLower(u.Scheme)
	if scheme != "http" && scheme != "https" && scheme != "socks5" && scheme != "socks5h" {
		return "", fmt.Errorf("代理地址仅支持 http://、https://、socks5:// 或 socks5h://")
	}
	if strings.TrimSpace(u.Host) == "" {
		return "", fmt.Errorf("代理地址缺少主机和端口")
	}
	return trimmed, nil
}

// ProbeConnectivity tests reachability to targets using the same HTTP/proxy transport as artifact downloads.
func ProbeConnectivity(ctx context.Context, proxyURL string, targets []ProbeTarget) ([]ProbeResult, error) {
	cleanedProxy, err := ValidateProxyURL(proxyURL)
	if err != nil {
		return nil, err
	}
	if len(targets) == 0 {
		targets = DefaultProbeTargets()
	}
	svc := New(nil, Options{UpstreamProxyURL: cleanedProxy, Timeout: probePerTargetTimeout})
	cli := svc.DownloadHTTPClient()
	// Do not follow redirects during probe; receiving 3xx/4xx from target already proves tunnel + TLS reachability.
	cli.CheckRedirect = func(*http.Request, []*http.Request) error {
		return http.ErrUseLastResponse
	}
	results := make([]ProbeResult, len(targets))
	var wg sync.WaitGroup
	for i, target := range targets {
		wg.Add(1)
		go func(idx int, t ProbeTarget) {
			defer wg.Done()
			results[idx] = probeSingleTarget(ctx, cli, t)
		}(i, target)
	}
	wg.Wait()
	return results, nil
}

func probeSingleTarget(ctx context.Context, cli *http.Client, target ProbeTarget) ProbeResult {
	res := ProbeResult{Name: target.Name, URL: target.URL}
	tCtx, cancel := context.WithTimeout(ctx, probePerTargetTimeout)
	defer cancel()

	start := time.Now()
	req, err := http.NewRequestWithContext(tCtx, http.MethodHead, target.URL, nil)
	if err != nil {
		res.Error = err.Error()
		return res
	}
	req.Header.Set("User-Agent", probeUserAgent)

	resp, err := cli.Do(req)
	res.LatencyMs = time.Since(start).Milliseconds()
	if err != nil {
		res.Error = err.Error()
		return res
	}
	_, _ = io.Copy(io.Discard, io.LimitReader(resp.Body, 4096))
	_ = resp.Body.Close()
	res.StatusCode = resp.StatusCode
	// Any 2xx/3xx/4xx (e.g. 400/403/404 on CDN root) proves DNS + proxy tunnel + TLS reached the upstream host.
	if resp.StatusCode > 0 && resp.StatusCode < 500 {
		res.OK = true
		return res
	}
	res.Error = fmt.Sprintf("HTTP %d", resp.StatusCode)
	return res
}

// ClassifyProbeHint returns an actionable Chinese diagnostic hint when one or more probe targets fail.
func ClassifyProbeHint(proxyURL string, results []ProbeResult) string {
	var errs []string
	for _, r := range results {
		if !r.OK && strings.TrimSpace(r.Error) != "" {
			errs = append(errs, strings.ToLower(r.Error))
		}
	}
	if len(errs) == 0 {
		return ""
	}
	joined := strings.Join(errs, " | ")
	if strings.Contains(joined, "blocked loopback resolution") {
		return "检测到本机 DNS 污染（解析到回环地址），请在上方填写可用的 HTTP / SOCKS5 代理地址"
	}
	if strings.Contains(joined, "proxy authentication required") || strings.Contains(joined, "407") {
		return "代理服务器要求身份认证，请在地址中包含用户名密码（例如 http://user:pass@host:port）"
	}
	if isLoopbackProxyHost(proxyURL) {
		return "容器内 127.0.0.1 / localhost 指向容器自身而非宿主机，请改用宿主机内网或组网 IP（例如 http://192.168.1.10:7897）"
	}
	if strings.TrimSpace(proxyURL) != "" && (strings.Contains(joined, "connection refused") || strings.Contains(joined, "no route to host") || strings.Contains(joined, "deadline exceeded") || strings.Contains(joined, "timeout")) {
		return "无法连接代理服务器，请确认代理已启动、开启「允许局域网连接」且容器网络可访问该端口"
	}
	if strings.TrimSpace(proxyURL) == "" {
		return "直连上游失败，建议填写可用的 HTTP / SOCKS5 网络代理后重新测试"
	}
	return "部分上游通过该代理访问异常，请检查代理节点出站规则或更换出口节点"
}

func isLoopbackProxyHost(proxyURL string) bool {
	u, err := url.Parse(strings.TrimSpace(proxyURL))
	if err != nil || u == nil {
		return false
	}
	host := strings.ToLower(strings.TrimSpace(u.Hostname()))
	if host == "localhost" {
		return true
	}
	ip := net.ParseIP(host)
	return ip != nil && ip.IsLoopback()
}
