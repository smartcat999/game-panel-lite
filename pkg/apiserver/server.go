package apiserver

import (
	"context"
	"crypto/subtle"
	"net/http"
	"strings"
	"time"

	iamv1 "github.com/smartcat999/game-panel-cloud/pkg/apis/iam/v1"
	registryv1 "github.com/smartcat999/game-panel-cloud/pkg/apis/registry/v1"
	"github.com/smartcat999/game-panel-cloud/pkg/apiserver/authentication"
	"github.com/smartcat999/game-panel-cloud/pkg/apiserver/authorization"
	"github.com/smartcat999/game-panel-cloud/pkg/apiserver/filters"
	"github.com/smartcat999/game-panel-cloud/pkg/apiserver/request"
	apiruntime "github.com/smartcat999/game-panel-cloud/pkg/apiserver/runtime"
	"github.com/smartcat999/game-panel-cloud/pkg/config"
	"github.com/smartcat999/game-panel-cloud/pkg/infra/cache"
	"github.com/smartcat999/game-panel-cloud/pkg/infra/log"
	"github.com/smartcat999/game-panel-cloud/pkg/infra/metrics"
	"github.com/smartcat999/game-panel-cloud/pkg/infra/mq"
	promclient "github.com/smartcat999/game-panel-cloud/pkg/infra/prometheus"
	drvruntime "github.com/smartcat999/game-panel-cloud/pkg/infra/runtime"
	"github.com/smartcat999/game-panel-cloud/pkg/infra/s3"
	_ "github.com/smartcat999/game-panel-cloud/pkg/kapis/core/v1"
	_ "github.com/smartcat999/game-panel-cloud/pkg/kapis/iam/v1"
	_ "github.com/smartcat999/game-panel-cloud/pkg/kapis/registry/v1"
	settingmodel "github.com/smartcat999/game-panel-cloud/pkg/models/core/setting"
	sessionmodel "github.com/smartcat999/game-panel-cloud/pkg/models/iam/session"
	tokenmodel "github.com/smartcat999/game-panel-cloud/pkg/models/registry/token"
	"github.com/smartcat999/game-panel-cloud/pkg/repo"
)

// ServerConfig is an alias for config.ServerConfig managed centrally in pkg/config.
type ServerConfig = config.ServerConfig

func NewServerConfig() *ServerConfig {
	return config.NewServerConfig()
}

// Server is the Kubernetes/KubeSphere-style declarative HTTP API Server.
type Server struct {
	srvCfg        *ServerConfig
	authCfg       *AuthConfig
	reg           *repo.Registry
	cache         cache.Interface
	mq            mq.Interface
	drivers       *drvruntime.Registry
	sessions      sessionmodel.Operator
	authenticator authentication.Request
	authorizer    authorization.Authorizer
	container     *apiruntime.Container
	handlerChain  http.Handler
}

func NewServer(srvCfg *ServerConfig, authCfg *AuthConfig, reg *repo.Registry, cacheStore cache.Interface, drivers *drvruntime.Registry, bus mq.Interface) *Server {
	if srvCfg == nil {
		srvCfg = &config.Get().Server
	}
	srvCfg.Default()
	if authCfg == nil {
		authCfg = &config.Get().Auth
	}
	authCfg.Default()
	if cacheStore != nil {
		cache.SetDefault(cacheStore)
		promclient.SetDefaultCache(cacheStore, 5*time.Second)
	}
	if reg != nil && reg.Pool() != nil {
		if err := settingmodel.ApplyAll(context.Background(), reg, authCfg); err != nil {
			log.Warn("failed to load runtime platform settings overrides", "error", err)
		}
	}
	sessions := sessionmodel.NewOperator(reg, cacheStore, authCfg)
	authn := newServerAuthenticator(sessions, reg)
	authz := authorization.NewUnionAuthorizer(
		authorization.NewPathAuthorizer(),
		authorization.NewRBACAuthorizer(reg, drivers, bus),
	)
	resolver := request.NewRequestInfoResolver()
	container := apiruntime.NewContainer(http.NewServeMux())
	s := &Server{
		srvCfg: srvCfg, authCfg: authCfg, reg: reg, cache: cacheStore, mq: bus, drivers: drivers,
		sessions: sessions, authenticator: authn, authorizer: authz, container: container,
	}
	s.installRoutes()
	s.handlerChain = DefaultBuildHandlerChain(s.withExternalRegistryProxy(s.container.ServeMux()), resolver, s.authenticator, s.authorizer, s.cache, s.mq, s.reg)
	return s
}

func newServerAuthenticator(sessions sessionmodel.Operator, reg *repo.Registry) authentication.Request {
	regTokens := tokenmodel.NewOperator(reg)
	return authentication.NewUnionAuthenticator(
		authentication.NewBearerTokenAuthenticator(authentication.TokenVerifierFunc(func(ctx context.Context, rawToken string) (request.UserInfo, error) {
			if strings.HasPrefix(rawToken, registryv1.TokenPrefix) {
				return verifyRegistryToken(ctx, regTokens, rawToken)
			}
			p, err := sessions.Verify(ctx, rawToken)
			if err == nil {
				return request.UserInfo{
					SessionID: p.SessionID, Kind: p.Kind, Name: p.Name, Tenant: p.Tenant, UID: p.UID, OwnerUser: p.OwnerUser,
					Groups: []string{request.GroupAuthenticated},
				}, nil
			}
			if info, ok := matchStaticToken(rawToken); ok {
				return info, nil
			}
			return request.UserInfo{}, err
		})),
		authentication.NewAnonymousAuthenticator(),
	)
}

func verifyRegistryToken(ctx context.Context, op tokenmodel.Operator, rawToken string) (request.UserInfo, error) {
	tok, err := op.Verify(ctx, rawToken)
	if err != nil {
		return request.UserInfo{}, err
	}
	scopes := make([]string, 0, len(tok.Scopes))
	for _, s := range tok.Scopes {
		scopes = append(scopes, string(s))
	}
	return request.UserInfo{
		SessionID:           tok.Metadata.UID,
		Kind:                iamv1.SubjectKindRegistryToken,
		Name:                tok.Metadata.Name,
		UID:                 tok.Metadata.UID,
		Groups:              []string{request.GroupAuthenticated},
		RegistryScopes:      scopes,
		RegistryRepos:       append([]string(nil), tok.Repositories...),
		RegistryPullThrough: tok.AllowPullThrough,
	}, nil
}

func matchStaticToken(rawToken string) (request.UserInfo, bool) {
	agentToken := strings.TrimSpace(config.Get().Agent.Token)
	if agentToken != "" && subtle.ConstantTimeCompare([]byte(rawToken), []byte(agentToken)) == 1 {
		return request.UserInfo{SessionID: "agent-static-token", Kind: request.KindNode, Name: iamv1.PrincipalNodeAgent, Groups: []string{request.GroupAuthenticated}}, true
	}
	workerToken := strings.TrimSpace(config.Get().Registry.WorkerToken)
	if workerToken != "" && subtle.ConstantTimeCompare([]byte(rawToken), []byte(workerToken)) == 1 {
		return request.UserInfo{SessionID: "registry-worker-static-token", Kind: request.KindSystem, Name: registryv1.PrincipalRegistryWorker, Groups: []string{request.GroupAuthenticated}}, true
	}
	return request.UserInfo{}, false
}

// DefaultBuildHandlerChain wraps the API mux with Kubernetes/KubeSphere-style HTTP filters
// (PanicRecovery -> MaxRequestBodyBytes -> RequestInfo -> Authentication -> RateLimit -> AuditLog -> RequestLog -> Authorization -> Mux).
func DefaultBuildHandlerChain(
	apiHandler http.Handler,
	resolver request.RequestInfoResolver,
	authn authentication.Request,
	authz authorization.Authorizer,
	cacheStores ...any,
) http.Handler {
	var cacheStore cache.Interface
	var bus mq.Interface
	var reg *repo.Registry
	for _, dep := range cacheStores {
		switch v := dep.(type) {
		case cache.Interface:
			cacheStore = v
		case mq.Interface:
			bus = v
		case *repo.Registry:
			reg = v
		}
	}
	handler := apiHandler
	handler = filters.WithAuthorization(handler, authz)
	handler = filters.WithRequestLog(handler)
	if bus != nil || reg != nil {
		handler = filters.WithAuditLog(handler, bus, reg)
	}
	handler = filters.WithDistributedRateLimit(handler, cacheStore)
	handler = filters.WithAuthentication(handler, authn)
	handler = filters.WithRequestInfo(handler, resolver)
	handler = filters.WithMaxRequestBodyBytes(handler, filters.DefaultMaxRequestBodyBytes)
	handler = filters.WithPanicRecovery(handler)
	return handler
}

func (s *Server) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	if strings.HasPrefix(r.URL.Path, s3.ProxyPathPrefix+"/") {
		ServeS3Proxy(w, r)
		return
	}
	s.handlerChain.ServeHTTP(w, r)
}

func (s *Server) Sessions() sessionmodel.Operator {
	return s.sessions
}

func (s *Server) MQ() mq.Interface {
	return s.mq
}

// Run starts the HTTP server using its internal ServerConfig and shuts down gracefully when ctx is cancelled.
func (s *Server) Run(ctx context.Context) error {
	if s.reg != nil && s.reg.Pool() != nil {
		go settingmodel.WatchAndSync(ctx, s.reg, s.mq, s.authCfg)
	}
	httpServer := &http.Server{
		Addr:         s.srvCfg.Addr,
		Handler:      s,
		ReadTimeout:  s.srvCfg.ReadTimeout,
		WriteTimeout: s.srvCfg.WriteTimeout,
	}

	go func() {
		<-ctx.Done()
		shutdownCtx, cancel := context.WithTimeout(context.Background(), s.srvCfg.ShutdownTimeout)
		defer cancel()
		_ = httpServer.Shutdown(shutdownCtx)
	}()

	log.Info("starting apiserver", "addr", s.srvCfg.Addr)
	if err := httpServer.ListenAndServe(); err != nil && err != http.ErrServerClosed {
		return err
	}
	return nil
}

func (s *Server) installRoutes() {
	mux := s.container.ServeMux()
	livenessHandler := func(w http.ResponseWriter, _ *http.Request) {
		apiruntime.WriteJSON(w, http.StatusOK, map[string]string{"status": "ok"})
	}
	mux.HandleFunc("GET /healthz", livenessHandler)
	mux.HandleFunc("GET /livez", livenessHandler)
	mux.HandleFunc("GET /readyz", s.handleReadyz)
	mux.HandleFunc("GET "+CapabilitiesPath, handleCapabilities)
	mux.Handle("GET /metrics", metrics.Handler())

	apiruntime.InstallAll(apiruntime.Dependencies{
		DB:             s.reg,
		Cache:          s.cache,
		MQ:             s.mq,
		Drivers:        s.drivers,
		Sessions:       s.sessions,
		CanI:           s.canI,
		CanITenant:     s.canITenant,
		EdgeNodeBinder: buildEdgeNodeBinder(s.reg, s.cache, s.sessions),
	}, s.container)

	openAPISpec := s.container.BuildOpenAPISpec()
	mux.HandleFunc("GET /openapi/v3", func(w http.ResponseWriter, _ *http.Request) {
		apiruntime.WriteJSON(w, http.StatusOK, openAPISpec)
	})
}

// canI runs the full authorizer chain for the caller on ctx against a synthetic resource request.
func (s *Server) canI(ctx context.Context, apiGroup, resource, verb, name string) bool {
	u, ok := request.UserFrom(ctx)
	if !ok || u.IsAnonymous() {
		return false
	}
	decision, _, err := s.authorizer.Authorize(ctx, authorization.AttributesRecord{
		User:              u,
		IsResourceRequest: true,
		Verb:              verb,
		APIGroup:          apiGroup,
		APIVersion:        "v1",
		Resource:          resource,
		Name:              name,
	})
	return err == nil && decision == authorization.DecisionAllow
}

func (s *Server) canITenant(ctx context.Context, tenant, apiGroup, resource, verb, name string) bool {
	u, ok := request.UserFrom(ctx)
	if !ok || u.IsAnonymous() {
		return false
	}
	decision, _, err := s.authorizer.Authorize(ctx, authorization.AttributesRecord{
		User:              u,
		IsResourceRequest: true,
		Verb:              verb,
		APIGroup:          apiGroup,
		APIVersion:        "v1",
		Tenant:            tenant,
		Resource:          resource,
		Name:              name,
	})
	return err == nil && decision == authorization.DecisionAllow
}

func (s *Server) handleReadyz(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	checks := map[string]string{
		"storage": "ok",
		"cache":   "ok",
		"mq":      "ok",
	}
	ready := true
	if err := s.reg.Ping(ctx); err != nil {
		checks["storage"] = err.Error()
		ready = false
	}
	if err := s.cache.Ping(ctx); err != nil {
		checks["cache"] = err.Error()
		ready = false
	}
	if err := s.mq.Ping(ctx); err != nil {
		checks["mq"] = err.Error()
		ready = false
	}
	status := http.StatusOK
	state := "ready"
	if !ready {
		status = http.StatusServiceUnavailable
		state = "not_ready"
	}
	apiruntime.WriteJSON(w, status, map[string]any{
		"status": state,
		"checks": checks,
	})
}
