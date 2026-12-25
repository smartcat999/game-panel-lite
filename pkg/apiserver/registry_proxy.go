package apiserver

import (
	"bytes"
	"context"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httputil"
	"net/url"
	"strings"
	"time"

	registryv1 "github.com/smartcat999/game-panel-cloud/pkg/apis/registry/v1"
	apiruntime "github.com/smartcat999/game-panel-cloud/pkg/apiserver/runtime"
	settingmodel "github.com/smartcat999/game-panel-cloud/pkg/models/core/setting"
	"github.com/smartcat999/game-panel-cloud/pkg/repo"
	repositorydb "github.com/smartcat999/game-panel-cloud/pkg/repo/registry/repository"
)

const (
	registryV1PathPrefix        = "/apis/" + registryv1.GroupVersion + "/"
	externalRegistryProxyHeader = "X-GamePanel-Registry-Proxy"
	maxProxyPeekBodyBytes       = 1 << 20
)

var externalRegistryTransport = &http.Transport{
	MaxIdleConns:          64,
	IdleConnTimeout:       90 * time.Second,
	TLSHandshakeTimeout:   10 * time.Second,
	ResponseHeaderTimeout: 30 * time.Second,
}

func (s *Server) withExternalRegistryProxy(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if !strings.HasPrefix(r.URL.Path, registryV1PathPrefix) {
			next.ServeHTTP(w, r)
			return
		}
		enabled, endpoint, bearer, err := settingmodel.ResolveExternalRegistry(r.Context(), s.reg, s.authCfg)
		if !enabled {
			next.ServeHTTP(w, r)
			return
		}
		subPath := strings.TrimPrefix(r.URL.Path, registryV1PathPrefix)
		if shouldHandleLocallyInExternalMode(r.Context(), s.reg, r, subPath) {
			next.ServeHTTP(w, r)
			return
		}
		if r.Method != http.MethodGet && r.Method != http.MethodHead {
			apiruntime.WriteError(w, http.StatusForbidden, "当前已接入外部镜像站，远程只读资源不支持本地修改")
			return
		}
		if isArtifactLogSubpath(subPath) {
			apiruntime.WriteError(w, http.StatusNotFound, "外部镜像站不开放上游同步日志")
			return
		}
		if strings.TrimSpace(r.Header.Get(externalRegistryProxyHeader)) != "" {
			apiruntime.WriteError(w, http.StatusLoopDetected, "检测到外部镜像站代理循环，请检查镜像站地址是否指向当前服务")
			return
		}
		if err != nil || strings.TrimSpace(endpoint) == "" {
			msg := "外部镜像站未就绪"
			if err != nil {
				msg = err.Error()
			}
			apiruntime.WriteError(w, http.StatusServiceUnavailable, msg)
			return
		}
		serveExternalRegistryProxy(w, r, endpoint, bearer)
	})
}

func shouldHandleLocallyInExternalMode(ctx context.Context, reg *repo.Registry, r *http.Request, subPath string) bool {
	resource, name := splitRegistrySubpath(subPath)
	switch resource {
	case registryv1.ResourceTokens, registryv1.ResourceTasks, registryv1.ResourceUpstreams, registryv1.ResourceReplicationPolicies, registryv1.ResourceBlobUploads:
		return true
	case registryv1.ResourceBlobs:
		return r.Method != http.MethodGet && r.Method != http.MethodHead
	case registryv1.ResourceRepositories:
		if r.Method == http.MethodPost {
			return true
		}
		return name != "" && isLocalHostedRepo(ctx, reg, name)
	case registryv1.ResourcePackages:
		return isLocalHostedPackageRequest(ctx, reg, r, name)
	case registryv1.ResourceArtifacts:
		return isLocalHostedArtifactRequest(ctx, reg, r, name)
	default:
		return false
	}
}

func isLocalHostedPackageRequest(ctx context.Context, reg *repo.Registry, r *http.Request, name string) bool {
	if repoName := strings.TrimSpace(r.URL.Query().Get("repository")); repoName != "" {
		return isLocalHostedRepo(ctx, reg, repoName)
	}
	if repoName, _, err := registryv1.ParsePackageName(name); err == nil {
		return isLocalHostedRepo(ctx, reg, repoName)
	}
	if r.Method == http.MethodPost && name == "" {
		return isLocalHostedRepo(ctx, reg, peekCreateTargetRepo(r, false))
	}
	return false
}

func isLocalHostedArtifactRequest(ctx context.Context, reg *repo.Registry, r *http.Request, name string) bool {
	if repoName, _, _, err := registryv1.ParseArtifactName(name); err == nil {
		return isLocalHostedRepo(ctx, reg, repoName)
	}
	if r.Method == http.MethodPost && name == "" {
		return isLocalHostedRepo(ctx, reg, peekCreateTargetRepo(r, true))
	}
	return false
}

func peekCreateTargetRepo(r *http.Request, isArtifact bool) string {
	if r == nil || r.Body == nil {
		return ""
	}
	raw, err := io.ReadAll(io.LimitReader(r.Body, maxProxyPeekBodyBytes))
	if err != nil {
		return ""
	}
	r.Body = io.NopCloser(bytes.NewReader(raw))
	var payload struct {
		Metadata struct {
			Name string `json:"name"`
		} `json:"metadata"`
		Repository string `json:"repository"`
		Spec       struct {
			Repository string `json:"repository"`
		} `json:"spec"`
	}
	if json.Unmarshal(raw, &payload) != nil {
		return ""
	}
	if isArtifact {
		if repo := strings.TrimSpace(payload.Spec.Repository); repo != "" {
			return repo
		}
		repo, _, _, _ := registryv1.ParseArtifactName(payload.Metadata.Name)
		return repo
	}
	if repo := strings.TrimSpace(payload.Repository); repo != "" {
		return repo
	}
	repo, _, _ := registryv1.ParsePackageName(payload.Metadata.Name)
	return repo
}

func isLocalHostedRepo(ctx context.Context, reg *repo.Registry, repoName string) bool {
	if reg == nil || reg.Pool() == nil || strings.TrimSpace(repoName) == "" {
		return false
	}
	obj, err := repositorydb.NewDB(reg.Pool()).Get(ctx, strings.TrimSpace(repoName))
	return err == nil && obj != nil && obj.Spec.Mode == registryv1.RepositoryModeHosted
}

func splitRegistrySubpath(subPath string) (string, string) {
	trimmed := strings.Trim(subPath, "/")
	parts := strings.Split(trimmed, "/")
	if len(parts) == 0 {
		return "", ""
	}
	if len(parts) == 1 {
		return parts[0], ""
	}
	return parts[0], parts[1]
}

func isArtifactLogSubpath(subPath string) bool {
	parts := strings.Split(strings.Trim(subPath, "/"), "/")
	return len(parts) >= 3 && parts[0] == registryv1.ResourceArtifacts && parts[2] == registryv1.SubresourceLog
}

func serveExternalRegistryProxy(w http.ResponseWriter, r *http.Request, endpoint, bearer string) {
	target, err := url.Parse(strings.TrimRight(endpoint, "/"))
	if err != nil || target.Host == "" {
		apiruntime.WriteError(w, http.StatusBadGateway, "外部镜像站地址格式无效")
		return
	}
	proxy := &httputil.ReverseProxy{
		Transport:     externalRegistryTransport,
		FlushInterval: -1,
		Rewrite: func(pr *httputil.ProxyRequest) {
			pr.SetURL(target)
			pr.Out.Host = target.Host
			pr.Out.Header.Del("Authorization")
			pr.Out.Header.Del("Cookie")
			pr.Out.Header.Set(externalRegistryProxyHeader, "1")
			if bearer != "" {
				pr.Out.Header.Set("Authorization", "Bearer "+bearer)
			}
		},
		ModifyResponse: func(resp *http.Response) error {
			if resp.StatusCode == http.StatusTemporaryRedirect || resp.StatusCode == http.StatusFound {
				if loc := strings.TrimSpace(resp.Header.Get("Location")); strings.HasPrefix(loc, "/") {
					resp.Header.Set("Location", strings.TrimRight(endpoint, "/")+loc)
				}
			}
			return nil
		},
		ErrorHandler: func(rw http.ResponseWriter, _ *http.Request, pErr error) {
			apiruntime.WriteError(rw, http.StatusBadGateway, "无法访问外部镜像站："+pErr.Error())
		},
	}
	proxy.ServeHTTP(w, r)
}
