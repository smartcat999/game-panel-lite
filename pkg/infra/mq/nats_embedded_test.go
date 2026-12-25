package mq

import (
	"context"
	"os"
	"testing"
	"time"

	"github.com/smartcat999/game-panel-cloud/pkg/config"
)

func TestEmbeddedNATSPublishSubscribeAndJetStream(t *testing.T) {
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()

	bus, err := Open(ctx, &Config{Driver: config.MQDriverNATSEmbedded})
	if err != nil {
		t.Fatalf("open embedded nats: %v", err)
	}
	defer func() { _ = bus.Close() }()

	if err := bus.Ping(ctx); err != nil {
		t.Fatalf("ping failed: %v", err)
	}
	ctrlCh := make(chan Event, 1)
	watchCh := make(chan Event, 1)
	sub1, err := bus.Subscribe(ctx, TopicInstance, "lite-controller", func(_ context.Context, ev Event) error {
		ctrlCh <- ev
		return nil
	})
	if err != nil {
		t.Fatalf("subscribe controller: %v", err)
	}
	defer func() { _ = sub1.Unsubscribe() }()

	sub2, err := bus.Subscribe(ctx, TopicInstance, "watch-ui", func(_ context.Context, ev Event) error {
		watchCh <- ev
		return nil
	})
	if err != nil {
		t.Fatalf("subscribe watch: %v", err)
	}
	defer func() { _ = sub2.Unsubscribe() }()

	ev := Event{ID: "evt-lite-1", Type: EventCreated, Tenant: "default", Name: "mc-01"}
	if err := bus.Publish(ctx, TopicInstance, ev); err != nil {
		t.Fatalf("publish failed: %v", err)
	}
	assertEventReceived(t, ctrlCh, "mc-01", "controller")
	assertEventReceived(t, watchCh, "mc-01", "watch")
}

func TestEmbeddedNATSPersistentStoreDir(t *testing.T) {
	ctx := context.Background()
	storeDir := t.TempDir()
	bus, err := Open(ctx, &Config{
		Driver:         config.MQDriverNATSEmbedded,
		StoreDir:       storeDir,
		MaxMemoryBytes: 16 << 20,
		MaxStoreBytes:  64 << 20,
	})
	if err != nil {
		t.Fatalf("open embedded nats with storeDir: %v", err)
	}
	if err := bus.Publish(ctx, TopicNode, Event{ID: "evt-node-1", Type: EventUpdated, Name: "local"}); err != nil {
		t.Fatalf("publish failed: %v", err)
	}
	if err := bus.Close(); err != nil {
		t.Fatalf("close failed: %v", err)
	}
	entries, err := os.ReadDir(storeDir)
	if err != nil || len(entries) == 0 {
		t.Fatalf("expected persisted JetStream files in %s, err=%v entries=%d", storeDir, err, len(entries))
	}
}

func assertEventReceived(t *testing.T, ch <-chan Event, wantName, role string) {
	t.Helper()
	select {
	case got := <-ch:
		if got.Name != wantName {
			t.Fatalf("%s expected event name %q, got %q", role, wantName, got.Name)
		}
	case <-time.After(3 * time.Second):
		t.Fatalf("%s timed out waiting for event %q", role, wantName)
	}
}
