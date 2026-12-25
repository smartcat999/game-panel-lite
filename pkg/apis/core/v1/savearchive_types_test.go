package v1

import (
	"testing"

	metav1 "github.com/smartcat999/game-panel-cloud/pkg/apis/meta/v1"
)

func TestSaveArchiveValidate(t *testing.T) {
	valid := &SaveArchive{
		Metadata:    metav1.ObjectMeta{Tenant: "t1", Name: "save-1"},
		DisplayName: "My DST Save",
		AppName:     "dst",
		SourceKind:  SaveSourceDesktopRoom,
		FileName:    "world.tar.gz",
		SizeBytes:   1024,
	}
	if err := valid.Validate(); err != nil {
		t.Fatalf("expected valid save archive, got %v", err)
	}
	if valid.Kind != KindSaveArchive || valid.Phase != SavePhaseUploading {
		t.Fatalf("unexpected defaults: kind=%q phase=%q", valid.Kind, valid.Phase)
	}

	badSource := *valid
	badSource.SourceKind = "Unknown"
	if err := badSource.Validate(); err == nil {
		t.Fatalf("expected invalid sourceKind error")
	}

	badSize := *valid
	badSize.SizeBytes = DefaultSaveArchiveMaxBytes + 1
	if err := badSize.Validate(); err == nil {
		t.Fatalf("expected oversized save archive error")
	}
}
