package pkg

import (
	"testing"
	"time"

	metav1 "github.com/smartcat999/game-panel-cloud/pkg/apis/meta/v1"
	registryv1 "github.com/smartcat999/game-panel-cloud/pkg/apis/registry/v1"
	"github.com/smartcat999/game-panel-cloud/pkg/infra/db"
)

func groupedTestFixture() (map[string]*registryv1.Repository, map[string]*registryv1.Package, []*registryv1.Artifact) {
	now := time.Now().UTC()
	deletedAt := now
	repoMap := map[string]*registryv1.Repository{
		"minecraft-paper": {
			Metadata: metav1.ObjectMeta{Name: "minecraft-paper"},
			Spec:     registryv1.RepositorySpec{Format: registryv1.FormatServerPackage, DisplayName: "PaperMC"},
		},
		"dst-workshop": {
			Metadata: metav1.ObjectMeta{Name: "dst-workshop"},
			Spec:     registryv1.RepositorySpec{Format: registryv1.FormatWorkshopMod, DisplayName: "饥荒模组"},
		},
	}
	pkgMap := map[string]*registryv1.Package{
		"dst-workshop.123456": {
			Metadata:   metav1.ObjectMeta{Name: "dst-workshop.123456"},
			Repository: "dst-workshop",
			Package:    "123456",
			Title:      "Combined Status",
		},
	}
	arts := []*registryv1.Artifact{
		{
			Metadata: metav1.ObjectMeta{Name: "minecraft-paper.paper.1.21", CreationTimestamp: now},
			Spec:     registryv1.ArtifactSpec{Repository: "minecraft-paper", Package: "paper", Version: "1.21"},
			Status:   registryv1.ArtifactStatus{Phase: registryv1.ArtifactPhaseReady, Descriptor: &registryv1.BlobDescriptor{Digest: "sha256:aaa", SizeBytes: 100}},
		},
		{
			Metadata: metav1.ObjectMeta{Name: "minecraft-paper.paper.1.20", CreationTimestamp: now.Add(-time.Hour)},
			Spec:     registryv1.ArtifactSpec{Repository: "minecraft-paper", Package: "paper", Version: "1.20"},
			Status:   registryv1.ArtifactStatus{Phase: registryv1.ArtifactPhaseReady, Descriptor: &registryv1.BlobDescriptor{Digest: "sha256:aaa", SizeBytes: 100}},
		},
		{
			Metadata: metav1.ObjectMeta{Name: "dst-workshop.123456.latest", CreationTimestamp: now},
			Spec:     registryv1.ArtifactSpec{Repository: "dst-workshop", Package: "123456", Version: "latest"},
			Status:   registryv1.ArtifactStatus{Phase: registryv1.ArtifactPhaseSyncing},
		},
		{
			Metadata: metav1.ObjectMeta{Name: "dst-workshop.999999.latest", CreationTimestamp: now, DeletionTimestamp: &deletedAt},
			Spec:     registryv1.ArtifactSpec{Repository: "dst-workshop", Package: "999999", Version: "latest"},
			Status:   registryv1.ArtifactStatus{Phase: registryv1.ArtifactPhaseReady},
		},
	}
	return repoMap, pkgMap, arts
}

func TestGroupedCachedPackagesFilterSortAndPaginate(t *testing.T) {
	repoMap, pkgMap, arts := groupedTestFixture()
	grouped := groupActiveArtifacts(arts)
	if len(grouped) != 2 {
		t.Fatalf("expected 2 active groups (skipping deleted), got %d", len(grouped))
	}
	entries := buildFilteredGroupedEntries(grouped, repoMap, pkgMap, nil)
	sortGroupedEntries(entries)
	if len(entries) != 2 || entries[0].pkg.Repository != "dst-workshop" {
		t.Fatalf("expected Syncing group sorted first, got %+v", entries)
	}
	if entries[1].pkg.SizeBytes != 100 {
		t.Fatalf("expected deduplicated blob size 100, got %d", entries[1].pkg.SizeBytes)
	}
	onlyMods := buildFilteredGroupedEntries(grouped, repoMap, pkgMap, map[string]string{
		"category": groupedCategoryMod,
		"status":   groupedStatusSyncing,
		"q":        "combined",
	})
	if len(onlyMods) != 1 || onlyMods[0].pkg.Package != "123456" {
		t.Fatalf("unexpected filtered mod result: %+v", onlyMods)
	}
	page, cont := sliceGroupedEntries(entries, db.ListOptions{Limit: 1, Offset: 0})
	if len(page) != 1 || cont != "1" {
		t.Fatalf("unexpected pagination slice len=%d cont=%q", len(page), cont)
	}
}
