package cache

import (
	"context"
	"errors"
	"sync"
	"time"
)

// ErrLeaseNotObtained reports that another owner currently holds the requested lease.
var ErrLeaseNotObtained = errors.New("cache lease is held by another owner")

// Lease is a renewable exclusive lease (e.g. controller resync leadership).
type Lease interface {
	Refresh(ctx context.Context, ttl time.Duration) error
	Release(ctx context.Context) error
}

// leaseProvider is implemented by backends offering cross-process leases (Redis via redislock).
type leaseProvider interface {
	ObtainLease(ctx context.Context, key string, ttl time.Duration) (Lease, error)
}

// ObtainLease acquires a renewable lease on c. Backends without distributed leases (or a nil cache)
// fall back to an in-process lease that excludes owners within the same process only, which is
// exactly the scope of a single-process deployment.
func ObtainLease(ctx context.Context, c Interface, key string, ttl time.Duration) (Lease, error) {
	if lp, ok := c.(leaseProvider); ok {
		return lp.ObtainLease(ctx, key, ttl)
	}
	if err := ctx.Err(); err != nil {
		return nil, err
	}
	if _, loaded := localLocks.LoadOrStore(key, struct{}{}); loaded {
		return nil, ErrLeaseNotObtained
	}
	return &localLease{key: key}, nil
}

type localLease struct {
	key  string
	once sync.Once
}

func (l *localLease) Refresh(context.Context, time.Duration) error { return nil }

func (l *localLease) Release(context.Context) error {
	l.once.Do(func() { localLocks.Delete(l.key) })
	return nil
}
