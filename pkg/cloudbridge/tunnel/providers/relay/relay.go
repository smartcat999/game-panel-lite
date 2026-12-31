// Package relay implements the V1 unilateral outbound TCP/UDP relay tunnel driver.
// Zero TUN devices or admin privileges are required on host or client machines.
package relay

import (
	"context"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"strings"
	"sync"
	"time"

	"github.com/gorilla/websocket"

	"github.com/smartcat999/game-panel-cloud/pkg/cloudbridge/tunnel/driver"
)

const DriverName = "relay"

func init() {
	driver.Register(&relayDriver{})
}

type relayDriver struct{}

func (d *relayDriver) Name() string { return DriverName }

const (
	defaultDialTimeout   = 8 * time.Second
	wsClientReadTimeout  = 65 * time.Second
	wsClientWriteTimeout = 10 * time.Second
)

func (d *relayDriver) Open(ctx context.Context, spec driver.Spec) (driver.Session, error) {
	if strings.TrimSpace(spec.Endpoint) == "" || strings.TrimSpace(spec.TunnelToken) == "" || strings.TrimSpace(spec.LocalAddress) == "" {
		return nil, errors.New("endpoint, tunnelToken, and localAddress are required")
	}
	dialCtx, cancel := withDefaultDialTimeout(ctx, defaultDialTimeout)
	defer cancel()
	dialer := &websocket.Dialer{
		Proxy:            http.ProxyFromEnvironment,
		HandshakeTimeout: defaultDialTimeout,
		NetDialContext:   (&net.Dialer{Timeout: defaultDialTimeout, KeepAlive: 30 * time.Second}).DialContext,
	}
	hdr := http.Header{"Authorization": []string{"Bearer " + spec.TunnelToken}}
	ws, resp, err := dialer.DialContext(dialCtx, spec.Endpoint, hdr)
	if err != nil {
		return nil, enrichDialError(err, resp)
	}
	s := &session{
		spec:    spec,
		ws:      ws,
		streams: make(map[uint32]net.Conn),
		done:    make(chan struct{}),
	}
	go s.readLoop()
	go s.pingLoop()
	return s, nil
}

func withDefaultDialTimeout(ctx context.Context, timeout time.Duration) (context.Context, context.CancelFunc) {
	if deadline, ok := ctx.Deadline(); ok && time.Until(deadline) <= timeout {
		return ctx, func() {}
	}
	return context.WithTimeout(ctx, timeout)
}

func enrichDialError(err error, resp *http.Response) error {
	if resp == nil {
		return err
	}
	defer func() { _ = resp.Body.Close() }()
	raw, _ := io.ReadAll(io.LimitReader(resp.Body, 256))
	msg := strings.TrimSpace(string(raw))
	if msg == "" {
		return fmt.Errorf("%w (HTTP %d)", err, resp.StatusCode)
	}
	return fmt.Errorf("%w (HTTP %d: %s)", err, resp.StatusCode, msg)
}

type session struct {
	spec      driver.Spec
	ws        *websocket.Conn
	writeMu   sync.Mutex
	mu        sync.Mutex
	streams   map[uint32]net.Conn
	done      chan struct{}
	once      sync.Once
	closeCode int
	closeText string
}

func (s *session) PublicAddress() string { return s.spec.PublicAddress }
func (s *session) Done() <-chan struct{} { return s.done }

func (s *session) CloseReason() (int, string) {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.closeCode, s.closeText
}

func (s *session) recordCloseError(err error) {
	var ce *websocket.CloseError
	if !errors.As(err, &ce) {
		return
	}
	s.mu.Lock()
	s.closeCode = ce.Code
	s.closeText = ce.Text
	s.mu.Unlock()
}

func (s *session) Close() error {
	s.once.Do(func() {
		close(s.done)
		_ = s.ws.Close()
		s.mu.Lock()
		for id, c := range s.streams {
			_ = c.Close()
			delete(s.streams, id)
		}
		s.mu.Unlock()
	})
	return nil
}

func (s *session) writeFrame(frameType byte, streamID uint32, payload []byte) error {
	s.writeMu.Lock()
	defer s.writeMu.Unlock()
	_ = s.ws.SetWriteDeadline(time.Now().Add(wsClientWriteTimeout))
	return s.ws.WriteMessage(websocket.BinaryMessage, driver.EncodeFrame(frameType, streamID, payload))
}

func (s *session) pingLoop() {
	ticker := time.NewTicker(20 * time.Second)
	defer ticker.Stop()
	for {
		select {
		case <-s.done:
			return
		case <-ticker.C:
			if err := s.writeFrame(driver.FramePing, 0, nil); err != nil {
				_ = s.Close()
				return
			}
		}
	}
}

func (s *session) readLoop() {
	defer func() { _ = s.Close() }()
	for {
		_ = s.ws.SetReadDeadline(time.Now().Add(wsClientReadTimeout))
		mt, raw, err := s.ws.ReadMessage()
		if err != nil {
			s.recordCloseError(err)
			return
		}
		if mt != websocket.BinaryMessage {
			continue
		}
		ft, id, payload, err := driver.DecodeFrame(raw)
		if err != nil {
			continue
		}
		s.handleFrame(ft, id, payload)
	}
}

func (s *session) handleFrame(ft byte, id uint32, payload []byte) {
	switch ft {
	case driver.FrameOpen:
		s.openLocalStream(id)
	case driver.FrameData:
		s.mu.Lock()
		c := s.streams[id]
		s.mu.Unlock()
		if c == nil {
			c = s.openLocalStream(id)
		}
		if c != nil {
			if _, err := c.Write(payload); err != nil {
				s.closeLocalStream(id)
				_ = s.writeFrame(driver.FrameClose, id, nil)
			}
		}
	case driver.FrameClose:
		s.closeLocalStream(id)
	case driver.FramePing:
		_ = s.writeFrame(driver.FramePong, 0, nil)
	}
}

func (s *session) openLocalStream(id uint32) net.Conn {
	network := "tcp"
	if strings.EqualFold(s.spec.Protocol, "UDP") {
		network = "udp"
	}
	conn, err := net.DialTimeout(network, s.spec.LocalAddress, 5*time.Second)
	if err != nil {
		_ = s.writeFrame(driver.FrameClose, id, nil)
		return nil
	}
	s.mu.Lock()
	if old, exists := s.streams[id]; exists {
		_ = old.Close()
	}
	s.streams[id] = conn
	s.mu.Unlock()
	go s.pumpLocalToTunnel(id, conn)
	return conn
}

func (s *session) pumpLocalToTunnel(id uint32, conn net.Conn) {
	defer func() {
		s.closeLocalStream(id)
		_ = s.writeFrame(driver.FrameClose, id, nil)
	}()
	buf := make([]byte, 32*1024)
	for {
		n, err := conn.Read(buf)
		if n > 0 {
			if wErr := s.writeFrame(driver.FrameData, id, buf[:n]); wErr != nil {
				_ = s.Close()
				return
			}
		}
		if err != nil {
			return
		}
	}
}

func (s *session) closeLocalStream(id uint32) {
	s.mu.Lock()
	c, ok := s.streams[id]
	if ok {
		delete(s.streams, id)
	}
	s.mu.Unlock()
	if ok {
		_ = c.Close()
	}
}
