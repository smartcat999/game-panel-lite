package cache

import (
	"context"
	"errors"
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
	closeOnce sync.Once
	closed    atomic.Bool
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
