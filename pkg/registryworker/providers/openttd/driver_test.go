package openttd

import (
	"archive/zip"
	"os"
	"path/filepath"
	"testing"
)

func TestExtractOpenGFXZipAndStripTopSegment(t *testing.T) {
	if got := stripTopSegment("openttd-15.3-linux-generic-amd64/openttd"); got != "openttd" {
		t.Fatalf("stripTopSegment got %q, want openttd", got)
	}
	if got := stripTopSegment("../evil"); got != "" {
		t.Fatalf("expected traversal rejected, got %q", got)
	}

	tmp := t.TempDir()
	zipPath := filepath.Join(tmp, "opengfx.zip")
	f, err := os.Create(zipPath)
	if err != nil {
		t.Fatal(err)
	}
	zw := zip.NewWriter(f)
	w, err := zw.Create("opengfx-8.0/opengfx-8.0.tar")
	if err != nil {
		t.Fatal(err)
	}
	_, _ = w.Write([]byte("tar-data"))
	_ = zw.Close()
	_ = f.Close()

	baseset := filepath.Join(tmp, "baseset")
	if err := extractOpenGFXZip(zipPath, baseset); err != nil {
		t.Fatalf("extractOpenGFXZip: %v", err)
	}
	if _, err := os.Stat(filepath.Join(baseset, "opengfx-8.0.tar")); err != nil {
		t.Fatalf("expected openttd baseset tar extracted: %v", err)
	}
}
