// Package driver defines the pure contract and thread-safe registry for pluggable
// game tunnel transport drivers (V1 unilateral relay; future P2P/DERP drivers).
package driver

import (
	"context"
	"encoding/binary"
	"errors"
	"fmt"
	"sort"
	"strings"
	"sync"
)

const (
	FrameOpen  byte = 1
	FrameData  byte = 2
	FrameClose byte = 3
	FramePing  byte = 4
	FramePong  byte = 5

	frameHeaderSize = 5

	// Canonical WebSocket close codes exchanged between relay-server and tunnel clients.
	CloseGoingAway      = 1001
	CloseSuperseded     = 4001
	CloseQuotaExhausted = 4002
	CloseRevoked        = 4003
)

// IsPermanentCloseCode reports whether a relay close code indicates a terminal
// condition where automatic reconnection should stop immediately.
func IsPermanentCloseCode(code int) bool {
	return code == CloseSuperseded || code == CloseQuotaExhausted || code == CloseRevoked
}

// CloseReasoner is optionally implemented by Session drivers that capture
// server-sent WebSocket close codes and reason text.
type CloseReasoner interface {
	CloseReason() (code int, text string)
}

var errInvalidFrame = errors.New("malformed relay binary frame")

// Spec describes the local game target and remote relay endpoint for a tunnel session.
type Spec struct {
	Endpoint      string
	TunnelToken   string
	Protocol      string // "TCP" | "UDP"
	LocalAddress  string // e.g. "127.0.0.1:25565"
	PublicAddress string // informational public host:port
}

// Session represents a live outbound game tunnel.
type Session interface {
	PublicAddress() string
	Done() <-chan struct{}
	Close() error
}

// Driver opens an outbound game tunnel according to Spec.
type Driver interface {
	Name() string
	Open(ctx context.Context, spec Spec) (Session, error)
}

var (
	mu      sync.RWMutex
	drivers = make(map[string]Driver)
)

// Register self-registers a tunnel driver implementation.
func Register(d Driver) {
	if d == nil {
		return
	}
	name := strings.ToLower(strings.TrimSpace(d.Name()))
	if name == "" {
		return
	}
	mu.Lock()
	drivers[name] = d
	mu.Unlock()
}

// Get retrieves a registered tunnel driver by name.
func Get(name string) (Driver, error) {
	mu.RLock()
	d, ok := drivers[strings.ToLower(strings.TrimSpace(name))]
	mu.RUnlock()
	if !ok {
		return nil, fmt.Errorf("unknown tunnel driver %q", name)
	}
	return d, nil
}

// Names returns all registered tunnel driver names in sorted order.
func Names() []string {
	mu.RLock()
	out := make([]string, 0, len(drivers))
	for k := range drivers {
		out = append(out, k)
	}
	mu.RUnlock()
	sort.Strings(out)
	return out
}

// EncodeFrame packs [1B type | 4B big-endian streamID | payload].
func EncodeFrame(frameType byte, streamID uint32, payload []byte) []byte {
	buf := make([]byte, frameHeaderSize+len(payload))
	buf[0] = frameType
	binary.BigEndian.PutUint32(buf[1:5], streamID)
	copy(buf[frameHeaderSize:], payload)
	return buf
}

// DecodeFrame unpacks a binary relay frame without copying payload.
func DecodeFrame(raw []byte) (frameType byte, streamID uint32, payload []byte, err error) {
	if len(raw) < frameHeaderSize {
		return 0, 0, nil, errInvalidFrame
	}
	return raw[0], binary.BigEndian.Uint32(raw[1:5]), raw[frameHeaderSize:], nil
}
