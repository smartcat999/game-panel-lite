package cloudbridge

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"net/url"
	"runtime"
	"strings"
	"sync"
	"time"

	"github.com/gorilla/websocket"
)

const (
	defaultHeartbeatInterval = 15 * time.Second
	maxTrackedOperations     = 256
	maxConcurrentTunnelCmds  = 16
	tunnelCommandTimeout     = 18 * time.Second
)

type inflightOp struct {
	done chan struct{}
	res  TunnelResponse
}

type operationCache struct {
	mu       sync.Mutex
	order    []string
	results  map[string]TunnelResponse
	inflight map[string]*inflightOp
}

func newOperationCache() *operationCache {
	return &operationCache{
		results:  make(map[string]TunnelResponse),
		inflight: make(map[string]*inflightOp),
	}
}

func (c *operationCache) do(ctx context.Context, req TunnelRequest, fn func() TunnelResponse) TunnelResponse {
	if req.OperationID == "" {
		return fn()
	}
	c.mu.Lock()
	if cached, ok := c.results[req.OperationID]; ok {
		c.mu.Unlock()
		cached.RequestID = req.RequestID
		return cached
	}
	if flight, ok := c.inflight[req.OperationID]; ok {
		c.mu.Unlock()
		return awaitInflightOp(ctx, req.RequestID, flight)
	}
	flight := &inflightOp{done: make(chan struct{})}
	c.inflight[req.OperationID] = flight
	c.mu.Unlock()

	res := fn()
	c.finishInflight(req.OperationID, flight, res)
	return res
}

func awaitInflightOp(ctx context.Context, requestID string, flight *inflightOp) TunnelResponse {
	select {
	case <-flight.done:
		res := flight.res
		res.RequestID = requestID
		return res
	case <-ctx.Done():
		return TunnelResponse{RequestID: requestID, Error: ctx.Err().Error()}
	}
}

func (c *operationCache) finishInflight(opID string, flight *inflightOp, res TunnelResponse) {
	c.mu.Lock()
	flight.res = res
	delete(c.inflight, opID)
	if res.OK {
		if _, exists := c.results[opID]; !exists {
			c.order = append(c.order, opID)
			if len(c.order) > maxTrackedOperations {
				delete(c.results, c.order[0])
				c.order = c.order[1:]
			}
		}
		c.results[opID] = res
	}
	close(flight.done)
	c.mu.Unlock()
}

// RunEdgeAgent runs the heartbeat reporter and optional reverse WebSocket control tunnel until ctx is canceled.
// When Capabilities().AllowRemoteControl is false, any active reverse tunnel is closed immediately.
func (c *Client) RunEdgeAgent(ctx context.Context, cfg EdgeAgentConfig, rt EdgeRuntime) error {
	if strings.TrimSpace(cfg.Tenant) == "" || strings.TrimSpace(cfg.EdgeNodeName) == "" || strings.TrimSpace(cfg.EdgeToken) == "" {
		return errors.New("tenant, edgeNodeName, and edgeToken are required")
	}
	if rt == nil {
		return errors.New("EdgeRuntime is required")
	}
	interval := cfg.HeartbeatInterval
	if interval <= 0 {
		interval = defaultHeartbeatInterval
	}
	capsFn := cfg.Capabilities
	if capsFn == nil {
		capsFn = func() EdgeCapabilities { return EdgeCapabilities{} }
	}
	ops := newOperationCache()
	var tunnelCancel context.CancelFunc
	var tunnelDone chan struct{}
	stopTunnel := func() {
		if tunnelCancel != nil {
			tunnelCancel()
			<-tunnelDone
			tunnelCancel = nil
			tunnelDone = nil
		}
	}
	defer stopTunnel()

	syncOnce := func() {
		caps := capsFn()
		c.pushHeartbeat(ctx, cfg, caps, rt)
		if caps.AllowRemoteControl && tunnelCancel == nil {
			tCtx, cancel := context.WithCancel(ctx)
			done := make(chan struct{})
			tunnelCancel = cancel
			tunnelDone = done
			go func() {
				defer close(done)
				c.serveTunnelLoop(tCtx, cfg, rt, ops)
			}()
		} else if !caps.AllowRemoteControl && tunnelCancel != nil {
			stopTunnel()
		}
	}

	syncOnce()
	ticker := time.NewTicker(interval)
	defer ticker.Stop()
	for {
		select {
		case <-ctx.Done():
			return ctx.Err()
		case <-ticker.C:
			syncOnce()
		}
	}
}

func (c *Client) pushHeartbeat(ctx context.Context, cfg EdgeAgentConfig, caps EdgeCapabilities, rt EdgeRuntime) {
	instances, err := rt.ListInstances(ctx)
	if err == nil {
		err = c.ReportEdgeNodeStatus(ctx, cfg.Tenant, cfg.EdgeNodeName, cfg.EdgeToken, EdgeNodeStatusBody{
			Phase:        EdgeNodePhaseOnline,
			OS:           runtime.GOOS,
			Arch:         runtime.GOARCH,
			Capabilities: caps,
			Instances:    instances,
		})
	}
	if cfg.OnHeartbeat != nil {
		cfg.OnHeartbeat(err)
	}
}

func (c *Client) serveTunnelLoop(ctx context.Context, cfg EdgeAgentConfig, rt EdgeRuntime, ops *operationCache) {
	backoff := 500 * time.Millisecond
	for ctx.Err() == nil {
		err := c.runSingleTunnel(ctx, cfg, rt, ops)
		if ctx.Err() != nil {
			return
		}
		var apiErr *APIError
		if errors.As(err, &apiErr) && (apiErr.StatusCode == http.StatusUnauthorized || apiErr.StatusCode == http.StatusForbidden) {
			return
		}
		select {
		case <-ctx.Done():
			return
		case <-time.After(backoff):
		}
		if backoff < 10*time.Second {
			backoff *= 2
		}
	}
}

func (c *Client) runSingleTunnel(ctx context.Context, cfg EdgeAgentConfig, rt EdgeRuntime, ops *operationCache) error {
	wsURL, err := c.tunnelURL(cfg.Tenant, cfg.EdgeNodeName)
	if err != nil {
		return err
	}
	hdr := http.Header{"Authorization": []string{"Bearer " + cfg.EdgeToken}}
	conn, resp, err := websocket.DefaultDialer.DialContext(ctx, wsURL, hdr)
	if resp != nil && resp.Body != nil {
		defer func() { _ = resp.Body.Close() }()
	}
	if err != nil {
		if resp != nil {
			return &APIError{StatusCode: resp.StatusCode, Message: err.Error()}
		}
		return err
	}
	defer func() { _ = conn.Close() }()
	go func() {
		<-ctx.Done()
		_ = conn.Close()
	}()
	var writeMu sync.Mutex
	sem := make(chan struct{}, maxConcurrentTunnelCmds)
	for {
		var req TunnelRequest
		if err = conn.ReadJSON(&req); err != nil {
			return err
		}
		select {
		case sem <- struct{}{}:
		case <-ctx.Done():
			return ctx.Err()
		}
		go func(r TunnelRequest) {
			defer func() { <-sem }()
			cmdCtx, cancel := context.WithTimeout(ctx, tunnelCommandTimeout)
			defer cancel()
			respMsg := dispatchTunnelCommand(cmdCtx, r, rt, ops)
			writeMu.Lock()
			wErr := conn.WriteJSON(respMsg)
			writeMu.Unlock()
			if wErr != nil {
				_ = conn.Close()
			}
		}(req)
	}
}

func (c *Client) tunnelURL(tenant, edgeName string) (string, error) {
	u, err := url.Parse(c.baseURL)
	if err != nil {
		return "", err
	}
	switch u.Scheme {
	case "https":
		u.Scheme = "wss"
	case "http":
		u.Scheme = "ws"
	}
	u.Path = strings.TrimRight(u.Path, "/") + fmt.Sprintf("/apis/core.gamepanel.io/v1/tenants/%s/edgenodes/%s/tunnel",
		url.PathEscape(tenant), url.PathEscape(edgeName))
	return u.String(), nil
}

func dispatchTunnelCommand(ctx context.Context, req TunnelRequest, rt EdgeRuntime, ops *operationCache) TunnelResponse {
	if req.Command == TunnelCommandPing {
		return TunnelResponse{RequestID: req.RequestID, OK: true}
	}
	return ops.do(ctx, req, func() TunnelResponse {
		return executeTunnelCommand(ctx, req, rt)
	})
}

func executeTunnelCommand(ctx context.Context, req TunnelRequest, rt EdgeRuntime) TunnelResponse {
	switch req.Command {
	case TunnelCommandState:
		var body InstanceStateRequest
		if err := json.Unmarshal(req.Payload, &body); err != nil {
			return TunnelResponse{RequestID: req.RequestID, Error: err.Error()}
		}
		if body.OperationID == "" {
			body.OperationID = req.OperationID
		}
		if err := rt.UpdateInstanceState(ctx, body.InstanceName, body); err != nil {
			return TunnelResponse{RequestID: req.RequestID, Error: err.Error()}
		}
		return TunnelResponse{RequestID: req.RequestID, OK: true}
	case TunnelCommandLogs:
		var opts LogOptions
		if err := json.Unmarshal(req.Payload, &opts); err != nil {
			return TunnelResponse{RequestID: req.RequestID, Error: err.Error()}
		}
		out, err := rt.Logs(ctx, opts.InstanceName, opts)
		if err != nil {
			return TunnelResponse{RequestID: req.RequestID, Error: err.Error()}
		}
		raw, _ := json.Marshal(out)
		return TunnelResponse{RequestID: req.RequestID, OK: true, Payload: raw}
	case TunnelCommandBackup:
		var body BackupRequest
		if err := json.Unmarshal(req.Payload, &body); err != nil {
			return TunnelResponse{RequestID: req.RequestID, Error: err.Error()}
		}
		if body.OperationID == "" {
			body.OperationID = req.OperationID
		}
		out, err := rt.CreateBackup(ctx, body.InstanceName, body)
		if err != nil {
			return TunnelResponse{RequestID: req.RequestID, Error: err.Error()}
		}
		raw, _ := json.Marshal(out)
		return TunnelResponse{RequestID: req.RequestID, OK: true, Payload: raw}
	default:
		return TunnelResponse{RequestID: req.RequestID, Error: "unsupported tunnel command: " + req.Command}
	}
}
