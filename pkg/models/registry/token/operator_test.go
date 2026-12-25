package token

import (
	"context"
	"errors"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	metav1 "github.com/smartcat999/game-panel-cloud/pkg/apis/meta/v1"
	registryv1 "github.com/smartcat999/game-panel-cloud/pkg/apis/registry/v1"
	"github.com/smartcat999/game-panel-cloud/pkg/infra/db"
	"github.com/smartcat999/game-panel-cloud/pkg/models"
)

type memTokenStore struct {
	mu      sync.Mutex
	byName  map[string]*registryv1.Token
	byHash  map[string]*registryv1.Token
	touches atomic.Int32
}

func newMemTokenStore() *memTokenStore {
	return &memTokenStore{
		byName: make(map[string]*registryv1.Token),
		byHash: make(map[string]*registryv1.Token),
	}
}

func (m *memTokenStore) List(_ context.Context, _ db.ListOptions) (*metav1.List[*registryv1.Token], error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	items := make([]*registryv1.Token, 0, len(m.byName))
	for _, t := range m.byName {
		cp := *t
		items = append(items, &cp)
	}
	return &metav1.List[*registryv1.Token]{Items: items, Metadata: metav1.ListMeta{TotalCount: len(items)}}, nil
}

func (m *memTokenStore) Get(_ context.Context, name string) (*registryv1.Token, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	t, ok := m.byName[name]
	if !ok {
		return nil, db.ErrNotFound
	}
	cp := *t
	return &cp, nil
}

func (m *memTokenStore) GetByHash(_ context.Context, hash string) (*registryv1.Token, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	t, ok := m.byHash[hash]
	if !ok {
		return nil, db.ErrNotFound
	}
	cp := *t
	return &cp, nil
}

func (m *memTokenStore) Create(_ context.Context, in *registryv1.Token) (*registryv1.Token, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	if _, exists := m.byName[in.Metadata.Name]; exists {
		return nil, db.ErrAlreadyExists
	}
	cp := *in
	cp.Metadata.UID = "uid-" + in.Metadata.Name
	m.byName[cp.Metadata.Name] = &cp
	m.byHash[cp.TokenHash] = &cp
	out := cp
	return &out, nil
}

func (m *memTokenStore) Update(_ context.Context, in *registryv1.Token) (*registryv1.Token, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	cur, ok := m.byName[in.Metadata.Name]
	if !ok {
		return nil, db.ErrNotFound
	}
	cp := *in
	cp.TokenHash = cur.TokenHash
	cp.TokenPrefix = cur.TokenPrefix
	m.byName[cp.Metadata.Name] = &cp
	m.byHash[cp.TokenHash] = &cp
	out := cp
	return &out, nil
}

func (m *memTokenStore) TouchLastUsed(_ context.Context, _ string, _ time.Time) error {
	m.touches.Add(1)
	return nil
}

func (m *memTokenStore) Delete(_ context.Context, name string) error {
	m.mu.Lock()
	defer m.mu.Unlock()
	if cur, ok := m.byName[name]; ok {
		delete(m.byHash, cur.TokenHash)
		delete(m.byName, name)
	}
	return nil
}

func TestTokenCreateVerifyAndStates(t *testing.T) {
	store := newMemTokenStore()
	op := newOperatorWithStore(store)
	ctx := context.Background()

	created, err := op.Create(ctx, &registryv1.Token{
		DisplayName: "Home Lite",
		Scopes:      []registryv1.TokenScope{registryv1.TokenScopePull},
	}, "admin")
	if err != nil {
		t.Fatalf("Create failed: %v", err)
	}
	if !strings.HasPrefix(created.PlainToken, registryv1.TokenPrefix) {
		t.Fatalf("expected %s prefix, got %q", registryv1.TokenPrefix, created.PlainToken)
	}
	got, err := op.Verify(ctx, created.PlainToken)
	if err != nil || got.Metadata.Name != created.Metadata.Name {
		t.Fatalf("Verify valid token failed: got=%v err=%v", got, err)
	}
	if _, err := op.Verify(ctx, "not-a-registry-token"); !errors.Is(err, models.ErrUnauthorized) {
		t.Fatalf("expected ErrUnauthorized for bad prefix, got %v", err)
	}

	created.Disabled = true
	if _, err := op.Update(ctx, created.Metadata.Name, created); err != nil {
		t.Fatalf("Update disabled failed: %v", err)
	}
	if _, err := op.Verify(ctx, created.PlainToken); !errors.Is(err, models.ErrUnauthorized) {
		t.Fatalf("expected ErrUnauthorized for disabled token, got %v", err)
	}

	past := time.Now().UTC().Add(-time.Minute)
	created.Disabled = false
	created.ExpiresAt = &past
	if _, err := op.Update(ctx, created.Metadata.Name, created); err != nil {
		t.Fatalf("Update expiry failed: %v", err)
	}
	if _, err := op.Verify(ctx, created.PlainToken); !errors.Is(err, models.ErrUnauthorized) {
		t.Fatalf("expected ErrUnauthorized for expired token, got %v", err)
	}
}

func TestTokenVerifyThrottlesConcurrentTouches(t *testing.T) {
	store := newMemTokenStore()
	op := newOperatorWithStore(store)
	ctx := context.Background()

	created, err := op.Create(ctx, &registryv1.Token{
		DisplayName: "Concurrent Node",
		Scopes:      []registryv1.TokenScope{registryv1.TokenScopePull},
	}, "admin")
	if err != nil {
		t.Fatalf("Create failed: %v", err)
	}
	var wg sync.WaitGroup
	for range 20 {
		wg.Add(1)
		go func() {
			defer wg.Done()
			if _, vErr := op.Verify(ctx, created.PlainToken); vErr != nil {
				t.Errorf("concurrent Verify failed: %v", vErr)
			}
		}()
	}
	wg.Wait()
	time.Sleep(30 * time.Millisecond)
	if got := store.touches.Load(); got != 1 {
		t.Fatalf("expected exactly 1 throttled TouchLastUsed call, got %d", got)
	}
}
