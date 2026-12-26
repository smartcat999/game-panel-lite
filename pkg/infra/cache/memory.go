package cache

import (
	"context"
	"errors"
	"strconv"
	"sync"
	"sync/atomic"
	"time"

	"github.com/jellydator/ttlcache/v3"

	"github.com/smartcat999/game-panel-cloud/pkg/config"
)

const defaultMemoryCacheMaxEntries = 10_000

func init() {
	Register(config.CacheDriverMemory, openMemoryCache)
}

func openMemoryCache(_ context.Context, cfg *Config) (Interface, error) {
	capacity := uint64(defaultMemoryCacheMaxEntries)
	if cfg != nil && cfg.MaxEntries > 0 {
		capacity = uint64(cfg.MaxEntries)
	}
	store := ttlcache.New[string, string](
		ttlcache.WithCapacity[string, string](capacity),
		ttlcache.WithDisableTouchOnHit[string, string](),
	)
	go store.Start()
	return &memoryCache{store: store}, nil
}

type memoryCache struct {
	store     *ttlcache.Cache[string, string]
	incrMu    sync.Mutex
	closeOnce sync.Once
	closed    atomic.Bool
}

func (m *memoryCache) IncrBy(ctx context.Context, key string, delta int64, ttl time.Duration) (int64, error) {
	if err := ctx.Err(); err != nil {
		return 0, err
	}
	if m.closed.Load() {
		return 0, errors.New("memory cache is closed")
	}
	m.incrMu.Lock()
	defer m.incrMu.Unlock()
	var cur int64
	if item := m.store.Get(key); item != nil {
		cur, _ = strconv.ParseInt(item.Value(), 10, 64)
	}
	next := cur + delta
	if ttl <= 0 {
		ttl = ttlcache.NoTTL
	}
	m.store.Set(key, strconv.FormatInt(next, 10), ttl)
	return next, nil
}

func (m *memoryCache) Get(ctx context.Context, key string) (string, error) {
	if err := ctx.Err(); err != nil {
		return "", err
	}
	if m.closed.Load() {
		return "", errors.New("memory cache is closed")
	}
	item := m.store.Get(key)
	if item == nil {
		return "", ErrNotFound
	}
	return item.Value(), nil
}

func (m *memoryCache) Set(ctx context.Context, key, value string, ttl time.Duration) error {
	if err := ctx.Err(); err != nil {
		return err
	}
	if m.closed.Load() {
		return errors.New("memory cache is closed")
	}
	if ttl <= 0 {
		ttl = ttlcache.NoTTL
	}
	m.store.Set(key, value, ttl)
	return nil
}

func (m *memoryCache) Delete(ctx context.Context, key string) error {
	if err := ctx.Err(); err != nil {
		return err
	}
	if m.closed.Load() {
		return errors.New("memory cache is closed")
	}
	m.store.Delete(key)
	return nil
}

func (m *memoryCache) Exists(ctx context.Context, key string) (bool, error) {
	if err := ctx.Err(); err != nil {
		return false, err
	}
	if m.closed.Load() {
		return false, errors.New("memory cache is closed")
	}
	return m.store.Get(key) != nil, nil
}

func (m *memoryCache) Ping(ctx context.Context) error {
	if err := ctx.Err(); err != nil {
		return err
	}
	if m.closed.Load() {
		return errors.New("memory cache is closed")
	}
	return nil
}

func (m *memoryCache) Close() error {
	m.closeOnce.Do(func() {
		m.closed.Store(true)
		m.store.Stop()
	})
	return nil
}
