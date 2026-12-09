package artifact

import (
	"testing"

	registryv1 "github.com/smartcat999/game-panel-cloud/pkg/apis/registry/v1"
)

func TestSanitizeArtifactStripsSensitiveQueryParams(t *testing.T) {
	in := &registryv1.Artifact{
		Spec: registryv1.ArtifactSpec{
			SourceURL: "https://mods.factorio.com/download/bobinserters/abc?username=eng&token=secret-tok&keep=1",
		},
	}
	out := sanitizeArtifact(in)
	if out == in {
		t.Fatal("expected sanitized copy rather than mutating input")
	}
	if out.Spec.SourceURL != "https://mods.factorio.com/download/bobinserters/abc?keep=1" {
		t.Fatalf("unexpected sanitized SourceURL: %q", out.Spec.SourceURL)
	}
	if in.Spec.SourceURL == out.Spec.SourceURL {
		t.Fatal("input artifact should not be mutated in place")
	}

	clean := &registryv1.Artifact{Spec: registryv1.ArtifactSpec{SourceURL: "https://example.com/mod.zip?v=2"}}
	if got := sanitizeArtifact(clean); got != clean {
		t.Fatalf("expected clean artifact to be returned unchanged")
	}
}
