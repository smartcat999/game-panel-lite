package log

import (
	"fmt"
	"strings"
	"sync"
	"time"

	"go.uber.org/zap/zapcore"
)

// Record represents one structured log entry captured by the opt-in in-memory ring buffer.
type Record struct {
	Timestamp time.Time
	Level     string
	Message   string
	Fields    map[string]string
}

var (
	ringMu  sync.RWMutex
	ringBuf *recentRing
)

type recentRing struct {
	mu      sync.Mutex
	cap     int
	entries []Record
}

func newRecentRing(capacity int) *recentRing {
	if capacity <= 0 {
		capacity = 200
	}
	return &recentRing{
		cap:     capacity,
		entries: make([]Record, 0, capacity),
	}
}

func (r *recentRing) append(rec Record) {
	r.mu.Lock()
	defer r.mu.Unlock()
	if len(r.entries) >= r.cap {
		copy(r.entries, r.entries[1:])
		r.entries[len(r.entries)-1] = rec
		return
	}
	r.entries = append(r.entries, rec)
}

func (r *recentRing) snapshot() []Record {
	r.mu.Lock()
	defer r.mu.Unlock()
	out := make([]Record, len(r.entries))
	for i, e := range r.entries {
		cp := e
		if len(e.Fields) > 0 {
			cp.Fields = make(map[string]string, len(e.Fields))
			for k, v := range e.Fields {
				cp.Fields[k] = v
			}
		}
		out[i] = cp
	}
	return out
}

// EnableRecentBuffer attaches an in-memory ring buffer to the global logger so data-plane
// services (such as relay-server) can include recent structured logs in periodic heartbeats.
func EnableRecentBuffer(capacity int) {
	ringMu.Lock()
	ringBuf = newRecentRing(capacity)
	ringMu.Unlock()
	rebuildLoggerWithRing()
}

// RecentRecords returns a copy of buffered log records in chronological order.
func RecentRecords() []Record {
	ringMu.RLock()
	buf := ringBuf
	ringMu.RUnlock()
	if buf == nil {
		return nil
	}
	return buf.snapshot()
}

type ringCore struct {
	zapcore.LevelEnabler
	ring   *recentRing
	fields map[string]string
}

func (c *ringCore) With(fields []zapcore.Field) zapcore.Core {
	merged := mergeFields(c.fields, fields)
	return &ringCore{LevelEnabler: c.LevelEnabler, ring: c.ring, fields: merged}
}

func (c *ringCore) Check(ent zapcore.Entry, ce *zapcore.CheckedEntry) *zapcore.CheckedEntry {
	if c.Enabled(ent.Level) {
		return ce.AddCore(ent, c)
	}
	return ce
}

func (c *ringCore) Write(ent zapcore.Entry, fields []zapcore.Field) error {
	if c.ring == nil {
		return nil
	}
	ts := ent.Time.UTC()
	if ts.IsZero() {
		ts = time.Now().UTC()
	}
	c.ring.append(Record{
		Timestamp: ts,
		Level:     strings.ToUpper(ent.Level.String()),
		Message:   strings.TrimSpace(ent.Message),
		Fields:    mergeFields(c.fields, fields),
	})
	return nil
}

func (c *ringCore) Sync() error { return nil }

func mergeFields(base map[string]string, fields []zapcore.Field) map[string]string {
	enc := zapcore.NewMapObjectEncoder()
	for _, f := range fields {
		f.AddTo(enc)
	}
	if len(base) == 0 && len(enc.Fields) == 0 {
		return nil
	}
	out := make(map[string]string, len(base)+len(enc.Fields))
	for k, v := range base {
		out[k] = v
	}
	for k, v := range enc.Fields {
		out[k] = fmt.Sprintf("%v", v)
	}
	return out
}
