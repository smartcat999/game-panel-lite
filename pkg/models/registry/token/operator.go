package token

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"strings"
	"sync"
	"time"

	metav1 "github.com/smartcat999/game-panel-cloud/pkg/apis/meta/v1"
	registryv1 "github.com/smartcat999/game-panel-cloud/pkg/apis/registry/v1"
	"github.com/smartcat999/game-panel-cloud/pkg/infra/db"
	"github.com/smartcat999/game-panel-cloud/pkg/models"
	"github.com/smartcat999/game-panel-cloud/pkg/repo"
	tokendb "github.com/smartcat999/game-panel-cloud/pkg/repo/registry/token"
)

const lastUsedTouchWindow = time.Minute

type Operator interface {
	List(ctx context.Context, opts db.ListOptions) (*metav1.List[*registryv1.Token], error)
	Get(ctx context.Context, name string) (*registryv1.Token, error)
	Create(ctx context.Context, in *registryv1.Token, actor string) (*registryv1.Token, error)
	Update(ctx context.Context, name string, in *registryv1.Token) (*registryv1.Token, error)
	Delete(ctx context.Context, name string) error
	Verify(ctx context.Context, rawToken string) (*registryv1.Token, error)
}

type tokenStore interface {
	List(ctx context.Context, opts db.ListOptions) (*metav1.List[*registryv1.Token], error)
	Get(ctx context.Context, name string) (*registryv1.Token, error)
	GetByHash(ctx context.Context, hash string) (*registryv1.Token, error)
	Create(ctx context.Context, in *registryv1.Token) (*registryv1.Token, error)
	Update(ctx context.Context, in *registryv1.Token) (*registryv1.Token, error)
	TouchLastUsed(ctx context.Context, name string, ts time.Time) error
	Delete(ctx context.Context, name string) error
}

type operator struct {
	db        tokenStore
	touchMu   sync.Mutex
	lastTouch map[string]time.Time
}

func NewOperator(reg *repo.Registry) Operator {
	if reg == nil || reg.Pool() == nil {
		return &operator{lastTouch: make(map[string]time.Time)}
	}
	return newOperatorWithStore(tokendb.NewDB(reg.Pool()))
}

func newOperatorWithStore(store tokenStore) *operator {
	return &operator{db: store, lastTouch: make(map[string]time.Time)}
}

func (o *operator) List(ctx context.Context, opts db.ListOptions) (*metav1.List[*registryv1.Token], error) {
	if o.db == nil {
		return nil, errors.New("token store is nil")
	}
	return o.db.List(ctx, opts)
}

func (o *operator) Get(ctx context.Context, name string) (*registryv1.Token, error) {
	if o.db == nil {
		return nil, errors.New("token store is nil")
	}
	return o.db.Get(ctx, name)
}

func (o *operator) Create(ctx context.Context, in *registryv1.Token, actor string) (*registryv1.Token, error) {
	if o.db == nil {
		return nil, errors.New("token store is nil")
	}
	if in == nil {
		return nil, fmt.Errorf("%w: token body is required", models.ErrBadRequest)
	}
	cp := *in
	cp.DefaultMeta()
	if cp.Metadata.Name == "" {
		genName, err := generateTokenName()
		if err != nil {
			return nil, err
		}
		cp.Metadata.Name = genName
	}
	if cp.DisplayName == "" {
		cp.DisplayName = cp.Metadata.Name
	}
	if err := cp.Validate(); err != nil {
		return nil, fmt.Errorf("%w: %v", models.ErrBadRequest, err)
	}
	plain, prefix, hash, err := generateTokenSecret()
	if err != nil {
		return nil, err
	}
	cp.TokenPrefix = prefix
	cp.TokenHash = hash
	cp.CreatedBy = strings.TrimSpace(actor)
	cp.PlainToken = ""
	created, err := o.db.Create(ctx, &cp)
	if err != nil {
		if errors.Is(err, db.ErrAlreadyExists) || errors.Is(err, db.ErrConflict) {
			return nil, err
		}
		return nil, fmt.Errorf("%w: %v", models.ErrBadRequest, err)
	}
	created.PlainToken = plain
	return created, nil
}

func (o *operator) Update(ctx context.Context, name string, in *registryv1.Token) (*registryv1.Token, error) {
	if o.db == nil {
		return nil, errors.New("token store is nil")
	}
	if in == nil {
		return nil, fmt.Errorf("%w: token body is required", models.ErrBadRequest)
	}
	cp := *in
	cp.Metadata.Name = strings.TrimSpace(name)
	updated, err := o.db.Update(ctx, &cp)
	if err != nil {
		if errors.Is(err, db.ErrNotFound) || errors.Is(err, db.ErrConflict) {
			return nil, err
		}
		return nil, fmt.Errorf("%w: %v", models.ErrBadRequest, err)
	}
	return updated, nil
}

func (o *operator) Delete(ctx context.Context, name string) error {
	if o.db == nil {
		return errors.New("token store is nil")
	}
	o.touchMu.Lock()
	delete(o.lastTouch, name)
	o.touchMu.Unlock()
	return o.db.Delete(ctx, name)
}

func (o *operator) Verify(ctx context.Context, rawToken string) (*registryv1.Token, error) {
	trimmed := strings.TrimSpace(rawToken)
	if !strings.HasPrefix(trimmed, registryv1.TokenPrefix) || o.db == nil {
		return nil, models.ErrUnauthorized
	}
	sum := sha256.Sum256([]byte(trimmed))
	tok, err := o.db.GetByHash(ctx, hex.EncodeToString(sum[:]))
	if err != nil {
		return nil, models.ErrUnauthorized
	}
	now := time.Now().UTC()
	if tok.Disabled || (tok.ExpiresAt != nil && now.After(*tok.ExpiresAt)) {
		return nil, models.ErrUnauthorized
	}
	if o.shouldTouchLastUsed(tok.Metadata.Name, tok.LastUsedAt, now) {
		go func(name string, ts time.Time) {
			tCtx, cancel := context.WithTimeout(context.Background(), 2*time.Second)
			defer cancel()
			_ = o.db.TouchLastUsed(tCtx, name, ts)
		}(tok.Metadata.Name, now)
	}
	return tok, nil
}

func (o *operator) shouldTouchLastUsed(name string, persisted *time.Time, now time.Time) bool {
	if persisted != nil && now.Sub(*persisted) < lastUsedTouchWindow {
		return false
	}
	o.touchMu.Lock()
	defer o.touchMu.Unlock()
	if o.lastTouch == nil {
		o.lastTouch = make(map[string]time.Time)
	}
	if prev, ok := o.lastTouch[name]; ok && now.Sub(prev) < lastUsedTouchWindow {
		return false
	}
	o.lastTouch[name] = now
	return true
}

func generateTokenSecret() (string, string, string, error) {
	buf := make([]byte, 24)
	if _, err := rand.Read(buf); err != nil {
		return "", "", "", fmt.Errorf("generate token entropy: %w", err)
	}
	plain := registryv1.TokenPrefix + hex.EncodeToString(buf)
	prefix := plain[:len(registryv1.TokenPrefix)+8]
	sum := sha256.Sum256([]byte(plain))
	return plain, prefix, hex.EncodeToString(sum[:]), nil
}

func generateTokenName() (string, error) {
	buf := make([]byte, 4)
	if _, err := rand.Read(buf); err != nil {
		return "", fmt.Errorf("generate token name entropy: %w", err)
	}
	return "tok-" + hex.EncodeToString(buf), nil
}
