package cloudbinding

import (
	"testing"
)

func TestSealAndOpenSecretRoundTrip(t *testing.T) {
	secret := "test-jwt-secret-key"
	plain := "gp_edge_token_super_secret_123"
	enc, err := SealSecret(secret, plain)
	if err != nil {
		t.Fatalf("SealSecret failed: %v", err)
	}
	if enc == "" || enc == plain {
		t.Fatalf("expected encrypted payload, got %q", enc)
	}
	got, err := OpenSecret(secret, enc)
	if err != nil {
		t.Fatalf("OpenSecret failed: %v", err)
	}
	if got != plain {
		t.Fatalf("expected %q, got %q", plain, got)
	}
	if _, err := OpenSecret("wrong-key", enc); err == nil {
		t.Fatal("expected decryption failure with wrong key")
	}
}
