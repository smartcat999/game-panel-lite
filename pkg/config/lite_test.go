package config

import (
	"testing"
	"time"
)

func TestLiteConfigValidation(t *testing.T) {
	cfg := New()
	cfg.Edition = EditionLite
	cfg.Cache = CacheConfig{Driver: CacheDriverMemory, MaxEntries: 2048}
	cfg.MQ = MQConfig{Driver: MQDriverNATSEmbedded, MaxMemoryBytes: 16 << 20}
	cfg.S3 = S3Config{Embedded: true, EmbeddedDir: "/tmp/gp-objects"}
	cfg.Observability.LocalMetricsRetention = 72 * time.Hour
	cfg.Default()
	if err := cfg.Validate(); err != nil {
		t.Fatalf("expected valid lite config, got %v", err)
	}
	if cfg.S3.EmbeddedAddr == "" {
		t.Fatalf("expected default s3.embeddedAddr when embedded=true")
	}
}

func TestLiteConfigValidationRejectsInvalidValues(t *testing.T) {
	cfg := New()
	cfg.Edition = "unknown"
	if err := cfg.Validate(); err == nil {
		t.Fatalf("expected invalid edition error")
	}
	s3Cfg := S3Config{Embedded: true}
	if err := s3Cfg.Validate(); err == nil {
		t.Fatalf("expected embeddedDir required error")
	}
	obs := ObservabilityConfig{LocalMetricsRetention: -time.Second}
	if err := obs.Validate(); err == nil {
		t.Fatalf("expected negative localMetricsRetention error")
	}
}
