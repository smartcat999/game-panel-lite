package cache

import (
	"context"
	"errors"
	"testing"
	"time"
)

func TestObtainLeaseFallsBackToProcessLocalExclusion(t *testing.T) {
	ctx := context.Background()
	const key = "test:lease:local"
	first, err := ObtainLease(ctx, nil, key, time.Second)
	if err != nil {
		t.Fatalf("first obtain: %v", err)
	}
	if _, err := ObtainLease(ctx, nil, key, time.Second); !errors.Is(err, ErrLeaseNotObtained) {
		t.Fatalf("expected ErrLeaseNotObtained while held, got %v", err)
	}
	if err := first.Refresh(ctx, time.Second); err != nil {
		t.Fatalf("refresh: %v", err)
	}
	if err := first.Release(ctx); err != nil {
		t.Fatalf("release: %v", err)
	}
	if err := first.Release(ctx); err != nil {
		t.Fatalf("double release must be a no-op: %v", err)
	}
	again, err := ObtainLease(ctx, nil, key, time.Second)
	if err != nil {
		t.Fatalf("obtain after release: %v", err)
	}
	_ = again.Release(ctx)
}

func TestObtainLeaseHonorsCanceledContext(t *testing.T) {
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	if _, err := ObtainLease(ctx, nil, "test:lease:canceled", time.Second); !errors.Is(err, context.Canceled) {
		t.Fatalf("expected context.Canceled, got %v", err)
	}
}

func TestObtainLeaseSharesExclusionWithTryLock(t *testing.T) {
	ctx := context.Background()
	const key = "test:lease:shared"
	unlock, ok := TryLockOn(ctx, nil, key, time.Second)
	if !ok {
		t.Fatal("expected TryLockOn to acquire")
	}
	if _, err := ObtainLease(ctx, nil, key, time.Second); !errors.Is(err, ErrLeaseNotObtained) {
		t.Fatalf("expected lease to respect an in-process TryLock holder, got %v", err)
	}
	unlock()
}
