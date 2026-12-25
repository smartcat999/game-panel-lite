package config

import "testing"

func TestRegistryConfigImageMirrorValidation(t *testing.T) {
	cfg := New()
	cfg.Registry.ImageHostMirrors = []string{
		".steamusercontent.com=mirror-cdn.example.com",
		"cdn.modrinth.com=https://mirror.example.com/modrinth",
	}
	cfg.Registry.AllowedImageHosts = []string{"cdn.example.com", ".steamstatic.com"}
	if err := cfg.Registry.Validate(); err != nil {
		t.Fatalf("expected valid image mirror config, got %v", err)
	}

	badMirror := New()
	badMirror.Registry.ImageHostMirrors = []string{"missing-equals"}
	if err := badMirror.Registry.Validate(); err == nil {
		t.Fatal("expected invalid imageHostMirrors entry to fail validation")
	}

	badAllow := New()
	badAllow.Registry.AllowedImageHosts = []string{"https://not-a-host-pattern"}
	if err := badAllow.Registry.Validate(); err == nil {
		t.Fatal("expected URL in allowedImageHosts to fail validation")
	}
}
