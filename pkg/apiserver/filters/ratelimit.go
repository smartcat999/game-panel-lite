package filters

import (
	"fmt"
	"math"
	"net/http"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/go-redis/redis_rate/v10"
	"github.com/redis/go-redis/v9"
	"golang.org/x/time/rate"

	iamv1 "github.com/smartcat999/game-panel-cloud/pkg/apis/iam/v1"
	"github.com/smartcat999/game-panel-cloud/pkg/apiserver/request"
	apiruntime "github.com/smartcat999/game-panel-cloud/pkg/apiserver/runtime"
	"github.com/smartcat999/game-panel-cloud/pkg/infra/cache"
)

const (
	memRateIdleTTL       = 10 * time.Minute
	memRateSweepInterval = time.Minute
	memRateMaxKeys       = 4096
)

type redisClientProvider interface {
	RedisClient() *redis.Client
}

type memRateEntry struct {
	limiter  *rate.Limiter
	perMin   int
	burst    int
	lastSeen time.Time
}

type memoryRateLimiter struct {
	mu        sync.Mutex
	entries   map[string]*memRateEntry
	lastSweep time.Time
}

func newMemoryRateLimiter() *memoryRateLimiter {
	return &memoryRateLimiter{entries: make(map[string]*memRateEntry)}
}

func (m *memoryRateLimiter) allow(key string, perMin, burst int, now time.Time) (bool, time.Duration) {
	m.mu.Lock()
	defer m.mu.Unlock()
	m.sweepLocked(now)
	entry, ok := m.entries[key]
	if !ok || entry.perMin != perMin || entry.burst != burst {
		entry = &memRateEntry{
			limiter: rate.NewLimiter(rate.Limit(float64(perMin)/60.0), burst),
			perMin:  perMin,
			burst:   burst,
		}
		m.entries[key] = entry
	}
	entry.lastSeen = now
	res := entry.limiter.ReserveN(now, 1)
	if !res.OK() {
		return false, time.Second
	}
	if delay := res.DelayFrom(now); delay > 0 {
		res.CancelAt(now)
		return false, delay
	}
	return true, 0
}

func (m *memoryRateLimiter) sweepLocked(now time.Time) {
	if len(m.entries) == 0 {
		return
	}
	if len(m.entries) < memRateMaxKeys && now.Sub(m.lastSweep) < memRateSweepInterval {
		return
	}
	for k, e := range m.entries {
		if now.Sub(e.lastSeen) >= memRateIdleTTL {
			delete(m.entries, k)
		}
	}
	if len(m.entries) >= memRateMaxKeys {
		// Evict the oldest entry so an IP flood cannot grow the map unboundedly.
		var oldestKey string
		var oldestTime time.Time
		for k, e := range m.entries {
			if oldestKey == "" || e.lastSeen.Before(oldestTime) {
				oldestKey, oldestTime = k, e.lastSeen
			}
		}
		delete(m.entries, oldestKey)
	}
	m.lastSweep = now
}

func extractClientIP(req *http.Request) string {
	return request.ClientIP(req)
}

// WithDistributedRateLimit enforces GCRA rate limiting via github.com/go-redis/redis_rate/v10
// when backed by Redis, and falls back to an in-process token-bucket limiter (golang.org/x/time/rate)
// for single-process / memory-cache deployments. It protects /sessions against brute-force attacks
// and mutating endpoints against request floods while exempting node-agent control-plane traffic.
func WithDistributedRateLimit(handler http.Handler, store cache.Interface) http.Handler {
	var redisLimiter *redis_rate.Limiter
	if p, ok := store.(redisClientProvider); ok && p.RedisClient() != nil {
		redisLimiter = redis_rate.NewLimiter(p.RedisClient())
	}
	var memLimiter *memoryRateLimiter
	if redisLimiter == nil {
		memLimiter = newMemoryRateLimiter()
	}
	return http.HandlerFunc(func(w http.ResponseWriter, req *http.Request) {
		switch req.Method {
		case http.MethodPost, http.MethodPut, http.MethodPatch, http.MethodDelete:
		default:
			handler.ServeHTTP(w, req)
			return
		}
		user, _ := request.UserFrom(req.Context())
		if user.Kind == request.KindNode || strings.HasPrefix(user.Name, "system:node") {
			handler.ServeHTTP(w, req)
			return
		}
		bucketKey, perMin, burst := resolveRateLimitBucket(req, user)
		if !checkRateLimitAllowed(w, req, redisLimiter, memLimiter, bucketKey, perMin, burst) {
			return
		}
		handler.ServeHTTP(w, req)
	})
}

func resolveRateLimitBucket(req *http.Request, user request.UserInfo) (string, int, int) {
	info, _ := request.RequestInfoFrom(req.Context())
	clientIP := extractClientIP(req)
	if info != nil && info.Resource == "sessions" && info.Verb == iamv1.VerbCreate {
		return "rl:login:" + clientIP, 60, 60
	}
	actor := user.Name
	if actor == "" || user.IsAnonymous() {
		actor = clientIP
	}
	return "rl:write:" + actor, 600, 200
}

func checkRateLimitAllowed(
	w http.ResponseWriter, req *http.Request,
	redisLimiter *redis_rate.Limiter,
	memLimiter *memoryRateLimiter,
	bucketKey string, perMin, burst int,
) bool {
	if redisLimiter != nil {
		res, err := redisLimiter.Allow(req.Context(), bucketKey, redis_rate.Limit{Rate: perMin, Burst: burst, Period: time.Minute})
		if err == nil && res.Allowed == 0 {
			writeRateLimited(w, res.RetryAfter)
			return false
		}
		return true
	}
	if memLimiter != nil {
		if ok, retryAfter := memLimiter.allow(bucketKey, perMin, burst, time.Now()); !ok {
			writeRateLimited(w, retryAfter)
			return false
		}
	}
	return true
}

func writeRateLimited(w http.ResponseWriter, retryAfter time.Duration) {
	retrySec := max(1, int(math.Ceil(retryAfter.Seconds())))
	w.Header().Set("Retry-After", strconv.Itoa(retrySec))
	apiruntime.WriteError(w, http.StatusTooManyRequests, fmt.Sprintf("请求过于频繁，请 %d 秒后再试", retrySec))
}
