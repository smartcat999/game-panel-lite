package cache

import (
	"context"
	"errors"
	"testing"
	"time"

	"github.com/smartcat999/game-panel-cloud/pkg/config"
)

func TestMemoryCacheCRUDAndTTL(t *testing.T) {
	ctx := context.Background()
	c, err := Open(ctx, &Config{Driver: config.CacheDriverMemory, MaxEntries: 128})
	if err != nil {
		t.Fatalf("open memory cache: %v", err)
	}
	t.Cleanup(func() { _ = c.Close() })

	if err := c.Ping(ctx); err != nil {
		t.Fatalf("ping failed: %v", err)
	}
	if err := c.Set(ctx, "k1", "v1", 80*time.Millisecond); err != nil {
		t.Fatalf("set failed: %v", err)
	}
	got, err := c.Get(ctx, "k1")
	if err != nil || got != "v1" {
		t.Fatalf("expected v1, got %q (err=%v)", got, err)
	}
	ok, err := c.Exists(ctx, "k1")
	if err != nil || !ok {
		t.Fatalf("expected k1 to exist, got ok=%v err=%v", ok, err)
	}
	time.Sleep(110 * time.Millisecond)
	if _, err := c.Get(ctx, "k1"); !errors.Is(err, ErrNotFound) {
		t.Fatalf("expected ErrNotFound after TTL expiry, got %v", err)
	}
	if err := c.Set(ctx, "k2", "v2", 0); err != nil {
		t.Fatalf("set no-ttl failed: %v", err)
	}
	if err := c.Delete(ctx, "k2"); err != nil {
		t.Fatalf("delete failed: %v", err)
	}
	if _, err := c.Get(ctx, "k2"); !errors.Is(err, ErrNotFound) {
		t.Fatalf("expected ErrNotFound after delete, got %v", err)
	}
	if err := c.Close(); err != nil {
		t.Fatalf("close failed: %v", err)
	}
	if err := c.Ping(ctx); err == nil {
		t.Fatalf("expected ping error after close")
	}
}

func TestMemoryCacheLockAndLeaseFallback(t *testing.T) {
	ctx := context.Background()
	c, err := Open(ctx, &Config{Driver: config.CacheDriverMemory})
	if err != nil {
		t.Fatalf("open memory cache: %v", err)
	}
	t.Cleanup(func() { _ = c.Close() })

	lease, err := ObtainLease(ctx, c, "test:memory:lease", time.Second)
	if err != nil {
		t.Fatalf("obtain lease: %v", err)
	}
	if _, ok := TryLockOn(ctx, c, "test:memory:lease", time.Second); ok {
		t.Fatalf("expected TryLockOn to fail while lease is held")
	}
	if err := lease.Release(ctx); err != nil {
		t.Fatalf("release lease: %v", err)
	}
	unlock, ok := TryLockOn(ctx, c, "test:memory:lease", time.Second)
	if !ok {
		t.Fatalf("expected TryLockOn to succeed after lease release")
	}
	unlock()
}
