package pkg

import (
	"testing"
	"time"

	metav1 "github.com/smartcat999/game-panel-cloud/pkg/apis/meta/v1"
	registryv1 "github.com/smartcat999/game-panel-cloud/pkg/apis/registry/v1"
	"github.com/smartcat999/game-panel-cloud/pkg/infra/db"
	artifactdb "github.com/smartcat999/game-panel-cloud/pkg/repo/registry/artifact"
)

func groupedTestFixture() (map[string]*registryv1.Repository, map[string]string, []artifactdb.CompactArtifactRow) {
	now := time.Now().UTC()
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
	titleMap := map[string]string{
		"dst-workshop.123456": "Combined Status",
	}
	rows := []artifactdb.CompactArtifactRow{
		{
			Name: "minecraft-paper.paper.1.21", Repository: "minecraft-paper", Package: "paper",
			Version: "1.21", Phase: string(registryv1.ArtifactPhaseReady), CreatedAt: now, DigestKey: "sha256:aaa", SizeBytes: 100,
		},
		{
			Name: "minecraft-paper.paper.1.20", Repository: "minecraft-paper", Package: "paper",
			Version: "1.20", Phase: string(registryv1.ArtifactPhaseReady), CreatedAt: now.Add(-time.Hour), DigestKey: "sha256:aaa", SizeBytes: 100,
		},
		{
			Name: "dst-workshop.123456.latest", Repository: "dst-workshop", Package: "123456",
			Version: "latest", Phase: string(registryv1.ArtifactPhaseSyncing), CreatedAt: now,
		},
	}
	return repoMap, titleMap, rows
}

func TestGroupedCachedPackagesFilterSortAndPaginate(t *testing.T) {
	repoMap, titleMap, rows := groupedTestFixture()
	entries := buildCompactGroupedEntries(rows, repoMap, titleMap, nil)
	sortCompactEntries(entries)
	if len(entries) != 2 || entries[0].repository != "dst-workshop" {
		t.Fatalf("expected Syncing group sorted first, got %+v", entries)
	}
	if entries[1].sizeBytes != 100 {
		t.Fatalf("expected deduplicated blob size 100, got %d", entries[1].sizeBytes)
	}
	onlyMods := buildCompactGroupedEntries(rows, repoMap, titleMap, map[string]string{
		"category": groupedCategoryMod,
		"status":   groupedStatusSyncing,
		"q":        "combined",
	})
	if len(onlyMods) != 1 || onlyMods[0].packageID != "123456" {
		t.Fatalf("unexpected filtered mod result: %+v", onlyMods)
	}
	page, cont := sliceCompactEntries(entries, db.ListOptions{Limit: 1, Offset: 0})
	if len(page) != 1 || cont != "1" {
		t.Fatalf("unexpected pagination slice len=%d cont=%q", len(page), cont)
	}
}
