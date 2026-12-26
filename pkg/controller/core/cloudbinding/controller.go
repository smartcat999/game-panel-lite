package cloudbinding

import (
	"context"
	"errors"
	"fmt"
	"net/http"
	"net/url"
	"strings"
	"sync"
	"time"

	corev1 "github.com/smartcat999/game-panel-cloud/pkg/apis/core/v1"
	metav1 "github.com/smartcat999/game-panel-cloud/pkg/apis/meta/v1"
	"github.com/smartcat999/game-panel-cloud/pkg/cloudbridge"
	"github.com/smartcat999/game-panel-cloud/pkg/config"
	ctrlruntime "github.com/smartcat999/game-panel-cloud/pkg/controller/runtime"
	"github.com/smartcat999/game-panel-cloud/pkg/infra/db"
	"github.com/smartcat999/game-panel-cloud/pkg/infra/log"
	"github.com/smartcat999/game-panel-cloud/pkg/infra/mq"
	"github.com/smartcat999/game-panel-cloud/pkg/repo"
	cbrepo "github.com/smartcat999/game-panel-cloud/pkg/repo/core/cloudbinding"
)

const (
	defaultPollInterval      = 3 * time.Second
	defaultHeartbeatInterval = 15 * time.Second
	heartbeatWriteThrottle   = 30 * time.Second
	deviceAuthStartTimeout   = 8 * time.Second
	maxPollLifetime          = 15 * time.Minute
	defaultEdgeDeviceName    = "gamepanel-lite"
)

func init() {
	ctrlruntime.Register(newController())
}

type bindingStore interface {
	List(ctx context.Context, opts db.ListOptions) (*metav1.List[*corev1.CloudBinding], error)
	Get(ctx context.Context, name string) (*corev1.CloudBinding, error)
	UpdateStatus(ctx context.Context, in *corev1.CloudBinding) (*corev1.CloudBinding, error)
	SaveCredentials(ctx context.Context, bindingUID, secret string, creds cbrepo.Credentials) error
	LoadCredentials(ctx context.Context, bindingUID, secret string) (cbrepo.Credentials, error)
}

type activeWorker struct {
	key    string
	cancel context.CancelFunc
}

type Controller struct {
	mu                sync.Mutex
	pollers           map[string]*activeWorker
	agents            map[string]*activeWorker
	clientFactory     func(baseURL string) *cloudbridge.Client
	runtimeFactory    func(reg *repo.Registry, bus mq.Interface) cloudbridge.EdgeRuntime
	secretFn          func() string
	pollInterval      time.Duration
	heartbeatInterval time.Duration
	heartbeatThrottle time.Duration
}

func newController() *Controller {
	return &Controller{
		pollers: make(map[string]*activeWorker),
		agents:  make(map[string]*activeWorker),
		clientFactory: func(baseURL string) *cloudbridge.Client {
			return cloudbridge.NewClient(baseURL)
		},
		runtimeFactory:    newLiteEdgeRuntime,
		secretFn:          defaultEncryptionSecret,
		pollInterval:      defaultPollInterval,
		heartbeatInterval: defaultHeartbeatInterval,
		heartbeatThrottle: heartbeatWriteThrottle,
	}
}

func defaultEncryptionSecret() string {
	if cfg := config.Get(); cfg != nil && strings.TrimSpace(cfg.Auth.JWTSecret) != "" {
		return cfg.Auth.JWTSecret
	}
	return "dev-secret-change-me"
}

func (c *Controller) Name() string  { return "08-cloudbinding-lifecycle" }
func (c *Controller) Topic() string { return mq.TopicCloudBinding }

func (c *Controller) Resync(ctx context.Context, reg *repo.Registry, _ *ctrlruntime.Config) ([]mq.Event, error) {
	store := cbrepo.NewDB(reg.Pool())
	return c.resyncWithStore(ctx, store)
}

func (c *Controller) resyncWithStore(ctx context.Context, store bindingStore) ([]mq.Event, error) {
	list, err := store.List(ctx, db.ListOptions{SkipTotalCount: true})
	if err != nil {
		return nil, err
	}
	alive := make(map[string]bool, len(list.Items))
	var events []mq.Event
	for _, b := range list.Items {
		alive[b.Metadata.Name] = true
		if b.Status.Phase == corev1.CloudBindingPhaseDisconnected {
			c.stopAll(b.Metadata.Name)
			continue
		}
		ev := mq.NewEvent(mq.EventReconcile, corev1.GroupVersion, corev1.KindCloudBinding, "", b.Metadata.Name, b.Metadata.Generation, b.Metadata.ResourceVersion)
		ev.Topic = mq.TopicCloudBinding
		events = append(events, ev)
	}
	c.pruneOrphans(alive)
	return events, nil
}

func (c *Controller) Reconcile(ctx context.Context, reg *repo.Registry, bus mq.Interface, _ *ctrlruntime.Config, event mq.Event) error {
	store := cbrepo.NewDB(reg.Pool())
	return c.reconcileWithStore(ctx, store, reg, bus, event)
}

func (c *Controller) reconcileWithStore(ctx context.Context, store bindingStore, reg *repo.Registry, bus mq.Interface, event mq.Event) error {
	if event.Name == "" {
		return nil
	}
	if event.Type == mq.EventDeleted {
		c.stopAll(event.Name)
		return nil
	}
	b, err := store.Get(ctx, event.Name)
	if err != nil {
		if errors.Is(err, db.ErrNotFound) {
			c.stopAll(event.Name)
			return nil
		}
		return err
	}
	if b.Metadata.DeletionTimestamp != nil {
		c.stopAll(b.Metadata.Name)
		return nil
	}
	switch b.Status.Phase {
	case "", corev1.CloudBindingPhasePending:
		c.stopAgent(b.Metadata.Name)
		return c.startDeviceAuthorization(ctx, store, reg, bus, b)
	case corev1.CloudBindingPhaseAuthorizing:
		c.stopAgent(b.Metadata.Name)
		return c.pollDeviceAuthorization(ctx, store, reg, bus, b)
	case corev1.CloudBindingPhaseConnected, corev1.CloudBindingPhaseDegraded:
		c.stopPoller(b.Metadata.Name)
		return c.ensureEdgeAgent(ctx, store, reg, bus, b)
	case corev1.CloudBindingPhaseDisconnected:
		c.stopAll(b.Metadata.Name)
		return nil
	default:
		return nil
	}
}

func (c *Controller) startDeviceAuthorization(ctx context.Context, store bindingStore, reg *repo.Registry, bus mq.Interface, b *corev1.CloudBinding) error {
	deviceName := strings.TrimSpace(b.Spec.DeviceName)
	if deviceName == "" {
		deviceName = defaultEdgeDeviceName
	}
	authCtx, cancel := context.WithTimeout(ctx, deviceAuthStartTimeout)
	defer cancel()
	auth, err := c.clientFactory(b.Spec.CloudURL).CreateDeviceAuthorization(authCtx, cloudbridge.DeviceAuthorizationRequest{
		Scope:      cloudbridge.DeviceAuthScopeEdgeNode,
		DeviceName: deviceName,
		Platform:   "lite",
	})
	if err != nil {
		return c.markDisconnected(ctx, store, bus, b, formatDeviceAuthStartError(b.Spec.CloudURL, err))
	}
	if err := store.SaveCredentials(ctx, b.Metadata.UID, c.secretFn(), cbrepo.Credentials{DeviceCode: auth.Metadata.Name}); err != nil {
		return err
	}
	verifyURI, verifyComplete := normalizeVerificationURIs(b.Spec.CloudURL, auth)
	expiresAt := auth.ExpiresAt
	if expiresAt.IsZero() {
		expiresAt = time.Now().UTC().Add(10 * time.Minute)
	}
	b.Status.ObservedGeneration = b.Metadata.Generation
	b.Status.Phase = corev1.CloudBindingPhaseAuthorizing
	b.Status.VerificationURI = verifyURI
	b.Status.VerificationURIComplete = verifyComplete
	b.Status.UserCode = auth.UserCode
	b.Status.ExpiresAt = &expiresAt
	b.Status.Message = "请在浏览器打开 Cloud 授权页确认设备码"
	updated, err := store.UpdateStatus(ctx, b)
	if err != nil {
		return err
	}
	publishStateChanged(ctx, bus, updated)
	c.ensurePoller(store, reg, bus, updated, auth.IntervalSeconds)
	return nil
}

func (c *Controller) pollDeviceAuthorization(ctx context.Context, store bindingStore, reg *repo.Registry, bus mq.Interface, b *corev1.CloudBinding) error {
	if b.Status.ExpiresAt != nil && time.Now().UTC().After(*b.Status.ExpiresAt) {
		return c.markDisconnected(ctx, store, bus, b, "授权码已过期，请重新发起连接")
	}
	creds, err := store.LoadCredentials(ctx, b.Metadata.UID, c.secretFn())
	if err != nil || strings.TrimSpace(creds.DeviceCode) == "" {
		return c.markDisconnected(ctx, store, bus, b, "本地授权会话缺失，请重新发起连接")
	}
	auth, err := c.clientFactory(b.Spec.CloudURL).GetDeviceAuthorization(ctx, creds.DeviceCode)
	if err != nil {
		var apiErr *cloudbridge.APIError
		if errors.As(err, &apiErr) && (apiErr.StatusCode == http.StatusNotFound || apiErr.StatusCode == http.StatusGone) {
			return c.markDisconnected(ctx, store, bus, b, "授权会话不存在或已过期，请重新连接")
		}
		c.ensurePoller(store, reg, bus, b, 0)
		return nil
	}
	switch auth.Status {
	case cloudbridge.DeviceAuthStatusApproved:
		return c.completeAuthorization(ctx, store, reg, bus, b, auth)
	case cloudbridge.DeviceAuthStatusDenied:
		return c.markDisconnected(ctx, store, bus, b, "本次连接请求已在 Cloud 端被拒绝")
	case cloudbridge.DeviceAuthStatusExpired, cloudbridge.DeviceAuthStatusConsumed:
		return c.markDisconnected(ctx, store, bus, b, "授权码已过期或失效，请重新发起连接")
	default:
		c.ensurePoller(store, reg, bus, b, auth.IntervalSeconds)
		return nil
	}
}

func (c *Controller) completeAuthorization(ctx context.Context, store bindingStore, reg *repo.Registry, bus mq.Interface, b *corev1.CloudBinding, auth *cloudbridge.DeviceAuthorization) error {
	if auth.Session == nil || strings.TrimSpace(auth.Session.Token) == "" {
		return c.markDisconnected(ctx, store, bus, b, "Cloud 未返回有效的边缘节点凭证，请重试")
	}
	if err := store.SaveCredentials(ctx, b.Metadata.UID, c.secretFn(), cbrepo.Credentials{EdgeToken: auth.Session.Token}); err != nil {
		return err
	}
	now := time.Now().UTC()
	b.Status.ObservedGeneration = b.Metadata.Generation
	b.Status.Phase = corev1.CloudBindingPhaseConnected
	b.Status.EdgeNodeUID = auth.EdgeNodeUID
	b.Status.EdgeNodeName = firstNonEmpty(auth.EdgeNodeName, b.Spec.DeviceName, defaultEdgeDeviceName)
	b.Status.Tenant = firstNonEmpty(auth.Tenant, auth.Session.DefaultTenant)
	b.Status.Username = firstNonEmpty(auth.ApprovedBy, auth.Session.User)
	b.Status.VerificationURI = ""
	b.Status.VerificationURIComplete = ""
	b.Status.UserCode = ""
	b.Status.ExpiresAt = nil
	b.Status.LastHeartbeatAt = &now
	b.Status.Message = "已连接至 GamePanel Cloud"
	updated, err := store.UpdateStatus(ctx, b)
	if err != nil {
		return err
	}
	opCtx := context.WithoutCancel(ctx)
	c.stopPoller(b.Metadata.Name)
	publishStateChanged(opCtx, bus, updated)
	return c.ensureEdgeAgent(opCtx, store, reg, bus, updated)
}

func (c *Controller) markDisconnected(ctx context.Context, store bindingStore, bus mq.Interface, b *corev1.CloudBinding, message string) error {
	opCtx := context.WithoutCancel(ctx)
	c.stopAll(b.Metadata.Name)
	_ = store.SaveCredentials(opCtx, b.Metadata.UID, c.secretFn(), cbrepo.Credentials{})
	b.Status.ObservedGeneration = b.Metadata.Generation
	b.Status.Phase = corev1.CloudBindingPhaseDisconnected
	b.Status.VerificationURI = ""
	b.Status.VerificationURIComplete = ""
	b.Status.UserCode = ""
	b.Status.ExpiresAt = nil
	b.Status.Message = message
	updated, err := store.UpdateStatus(opCtx, b)
	if err != nil {
		return err
	}
	publishStateChanged(opCtx, bus, updated)
	return nil
}

func (c *Controller) ensurePoller(store bindingStore, reg *repo.Registry, bus mq.Interface, b *corev1.CloudBinding, intervalSec int) {
	key := b.Metadata.UID
	interval := c.effectivePollInterval(intervalSec)

	c.mu.Lock()
	if cur, ok := c.pollers[b.Metadata.Name]; ok && cur.key == key {
		c.mu.Unlock()
		return
	}
	if cur, ok := c.pollers[b.Metadata.Name]; ok {
		cur.cancel()
	}
	pCtx, cancel := context.WithTimeout(context.Background(), maxPollLifetime)
	worker := &activeWorker{key: key, cancel: cancel}
	c.pollers[b.Metadata.Name] = worker
	c.mu.Unlock()

	go c.runPollerLoop(pCtx, worker, store, reg, bus, b.Metadata.Name, interval)
}

func (c *Controller) runPollerLoop(ctx context.Context, worker *activeWorker, store bindingStore, reg *repo.Registry, bus mq.Interface, name string, interval time.Duration) {
	defer c.clearPoller(name, worker)
	ticker := time.NewTicker(interval)
	defer ticker.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
			latest, err := store.Get(ctx, name)
			if err != nil || latest.Status.Phase != corev1.CloudBindingPhaseAuthorizing {
				return
			}
			_ = c.pollDeviceAuthorization(ctx, store, reg, bus, latest)
		}
	}
}

func (c *Controller) ensureEdgeAgent(ctx context.Context, store bindingStore, reg *repo.Registry, bus mq.Interface, b *corev1.CloudBinding) error {
	creds, err := store.LoadCredentials(ctx, b.Metadata.UID, c.secretFn())
	if err != nil || strings.TrimSpace(creds.EdgeToken) == "" {
		return c.markDisconnected(ctx, store, bus, b, "本地云端凭证缺失，请重新授权连接")
	}
	tenant := strings.TrimSpace(b.Status.Tenant)
	edgeName := firstNonEmpty(b.Status.EdgeNodeName, b.Spec.DeviceName, defaultEdgeDeviceName)
	if tenant == "" {
		return c.markDisconnected(ctx, store, bus, b, "绑定工作区信息不完整，请重新授权连接")
	}
	key := fmt.Sprintf("%s|%s|%s|%s", b.Metadata.UID, b.Spec.CloudURL, tenant, edgeName)

	c.mu.Lock()
	if cur, ok := c.agents[b.Metadata.Name]; ok && cur.key == key {
		c.mu.Unlock()
		return nil
	}
	if cur, ok := c.agents[b.Metadata.Name]; ok {
		cur.cancel()
	}
	agentCtx, cancel := context.WithCancel(context.Background())
	worker := &activeWorker{key: key, cancel: cancel}
	c.agents[b.Metadata.Name] = worker
	c.mu.Unlock()

	go c.runEdgeAgentLoop(agentCtx, worker, store, reg, bus, b, creds.EdgeToken, tenant, edgeName)
	return nil
}

func (c *Controller) runEdgeAgentLoop(ctx context.Context, worker *activeWorker, store bindingStore, reg *repo.Registry, bus mq.Interface, b *corev1.CloudBinding, token, tenant, edgeName string) {
	defer c.clearAgent(b.Metadata.Name, worker)
	var lastWrite time.Time
	client := c.clientFactory(b.Spec.CloudURL)
	rt := c.runtimeFactory(reg, bus)
	cfg := cloudbridge.EdgeAgentConfig{
		Tenant:            tenant,
		EdgeNodeName:      edgeName,
		EdgeToken:         token,
		HeartbeatInterval: c.heartbeatInterval,
		Capabilities:      c.capabilitiesReader(store, b),
		OnHeartbeat: func(hbErr error) {
			c.handleHeartbeatResult(ctx, store, bus, b.Metadata.Name, hbErr, &lastWrite)
		},
	}
	if err := client.RunEdgeAgent(ctx, cfg, rt); err != nil && !errors.Is(err, context.Canceled) {
		log.S().Warnf("cloudbinding edge agent stopped name=%s err=%v", b.Metadata.Name, err)
	}
}

func (c *Controller) capabilitiesReader(store bindingStore, initial *corev1.CloudBinding) func() cloudbridge.EdgeCapabilities {
	last := cloudbridge.EdgeCapabilities{
		AllowLobby:         initial.Spec.AllowLobby,
		AllowRelay:         initial.Spec.AllowRelay,
		AllowRemoteControl: initial.Spec.AllowRemoteControl,
	}
	return func() cloudbridge.EdgeCapabilities {
		readCtx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
		defer cancel()
		if cur, err := store.Get(readCtx, initial.Metadata.Name); err == nil && cur != nil {
			last = cloudbridge.EdgeCapabilities{
				AllowLobby:         cur.Spec.AllowLobby,
				AllowRelay:         cur.Spec.AllowRelay,
				AllowRemoteControl: cur.Spec.AllowRemoteControl,
			}
		}
		return last
	}
}

func (c *Controller) handleHeartbeatResult(ctx context.Context, store bindingStore, bus mq.Interface, name string, hbErr error, lastWrite *time.Time) {
	if ctx.Err() != nil {
		return
	}
	opCtx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	cur, err := store.Get(opCtx, name)
	if err != nil || cur == nil {
		return
	}
	now := time.Now().UTC()
	if hbErr != nil {
		var apiErr *cloudbridge.APIError
		if errors.As(hbErr, &apiErr) && (apiErr.StatusCode == http.StatusUnauthorized || apiErr.StatusCode == http.StatusForbidden) {
			_ = c.markDisconnected(opCtx, store, bus, cur, "Cloud 端授权已失效或被撤销，请重新连接")
			return
		}
		if cur.Status.Phase != corev1.CloudBindingPhaseDegraded || time.Since(*lastWrite) >= c.heartbeatThrottle {
			cur.Status.ObservedGeneration = cur.Metadata.Generation
			cur.Status.Phase = corev1.CloudBindingPhaseDegraded
			cur.Status.Message = fmt.Sprintf("云端心跳异常：%v", hbErr)
			if updated, uErr := store.UpdateStatus(opCtx, cur); uErr == nil {
				*lastWrite = now
				publishStateChanged(opCtx, bus, updated)
			}
		}
		return
	}
	if cur.Status.Phase != corev1.CloudBindingPhaseConnected || time.Since(*lastWrite) >= c.heartbeatThrottle {
		cur.Status.ObservedGeneration = cur.Metadata.Generation
		cur.Status.Phase = corev1.CloudBindingPhaseConnected
		cur.Status.LastHeartbeatAt = &now
		cur.Status.Message = "已连接至 GamePanel Cloud"
		if updated, uErr := store.UpdateStatus(opCtx, cur); uErr == nil {
			*lastWrite = now
			publishStateChanged(opCtx, bus, updated)
		}
	}
}

func (c *Controller) effectivePollInterval(intervalSec int) time.Duration {
	if c.pollInterval > 0 && c.pollInterval < time.Second {
		return c.pollInterval
	}
	if intervalSec >= 2 && intervalSec <= 30 {
		return time.Duration(intervalSec) * time.Second
	}
	if c.pollInterval > 0 {
		return c.pollInterval
	}
	return defaultPollInterval
}

func (c *Controller) stopPoller(name string) {
	c.mu.Lock()
	if w, ok := c.pollers[name]; ok {
		w.cancel()
		delete(c.pollers, name)
	}
	c.mu.Unlock()
}

func (c *Controller) stopAgent(name string) {
	c.mu.Lock()
	if w, ok := c.agents[name]; ok {
		w.cancel()
		delete(c.agents, name)
	}
	c.mu.Unlock()
}

func (c *Controller) stopAll(name string) {
	c.stopPoller(name)
	c.stopAgent(name)
}

func (c *Controller) clearPoller(name string, worker *activeWorker) {
	c.mu.Lock()
	if cur, ok := c.pollers[name]; ok && cur == worker {
		delete(c.pollers, name)
	}
	c.mu.Unlock()
}

func (c *Controller) clearAgent(name string, worker *activeWorker) {
	c.mu.Lock()
	if cur, ok := c.agents[name]; ok && cur == worker {
		delete(c.agents, name)
	}
	c.mu.Unlock()
}

func (c *Controller) pruneOrphans(alive map[string]bool) {
	c.mu.Lock()
	for name, w := range c.pollers {
		if !alive[name] {
			w.cancel()
			delete(c.pollers, name)
		}
	}
	for name, w := range c.agents {
		if !alive[name] {
			w.cancel()
			delete(c.agents, name)
		}
	}
	c.mu.Unlock()
}

func (c *Controller) shutdown() {
	c.pruneOrphans(map[string]bool{})
}

func normalizeVerificationURIs(cloudURL string, auth *cloudbridge.DeviceAuthorization) (string, string) {
	base := strings.TrimRight(strings.TrimSpace(cloudURL), "/")
	rawComplete := strings.TrimSpace(auth.VerificationURIComplete)
	rawURI := strings.TrimSpace(auth.VerificationURI)
	if rawComplete == "" {
		rawComplete = rawURI
	}
	complete := resolveCloudLink(base, rawComplete)
	if complete == "" {
		complete = fmt.Sprintf("%s/device?user_code=%s&device_code=%s",
			base, url.QueryEscape(auth.UserCode), url.QueryEscape(auth.Metadata.Name))
	}
	plain := complete
	if u, err := url.Parse(complete); err == nil {
		u.RawQuery = ""
		plain = u.String()
	}
	return plain, complete
}

func resolveCloudLink(base, raw string) string {
	if raw == "" {
		return ""
	}
	if strings.HasPrefix(raw, "http://") || strings.HasPrefix(raw, "https://") {
		return raw
	}
	if strings.HasPrefix(raw, "/") {
		return base + raw
	}
	return base + "/" + raw
}

func formatDeviceAuthStartError(cloudURL string, err error) string {
	var apiErr *cloudbridge.APIError
	if errors.As(err, &apiErr) {
		if apiErr.Message != "" {
			return fmt.Sprintf("Cloud（%s）拒绝授权请求（HTTP %d）：%s", cloudURL, apiErr.StatusCode, apiErr.Message)
		}
		return fmt.Sprintf("Cloud（%s）返回异常状态（HTTP %d），请确认地址为有效的 GamePanel Cloud 入口", cloudURL, apiErr.StatusCode)
	}
	msg := err.Error()
	switch {
	case errors.Is(err, context.DeadlineExceeded) || strings.Contains(msg, "Client.Timeout") || strings.Contains(msg, "i/o timeout"):
		return fmt.Sprintf("无法连接 %s（请求超时），请检查地址拼写、端口及网络连通性", cloudURL)
	case strings.Contains(msg, "connection refused"):
		return fmt.Sprintf("无法连接 %s（连接被拒绝），请确认目标 Cloud 服务与端口已启动", cloudURL)
	case strings.Contains(msg, "no such host"):
		return fmt.Sprintf("无法解析 %s 的域名，请检查 DNS 或 Cloud 地址是否正确", cloudURL)
	default:
		return fmt.Sprintf("请求 Cloud（%s）授权码失败：%v", cloudURL, err)
	}
}

func firstNonEmpty(vals ...string) string {
	for _, v := range vals {
		if s := strings.TrimSpace(v); s != "" {
			return s
		}
	}
	return ""
}

func publishStateChanged(ctx context.Context, bus mq.Interface, obj *corev1.CloudBinding) {
	if bus == nil || obj == nil {
		return
	}
	_ = bus.Publish(ctx, mq.TopicCloudBinding, mq.NewEvent(
		mq.EventStateChanged, corev1.GroupVersion, corev1.KindCloudBinding,
		"", obj.Metadata.Name, obj.Metadata.Generation, obj.Metadata.ResourceVersion,
	))
}
