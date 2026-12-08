package forge

import (
	"os"
	"path/filepath"
	"testing"
)

func TestFinalizeForgeDirUnixArgsAndShim(t *testing.T) {
	dir1 := t.TempDir()
	argsDir := filepath.Join(dir1, "libraries", "net", "minecraftforge", "forge", "1.20.1-47.4.0")
	if err := os.MkdirAll(argsDir, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(argsDir, "unix_args.txt"), []byte("-Dforge=1\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := finalizeForgeDir(dir1); err != nil {
		t.Fatalf("finalizeForgeDir unix_args: %v", err)
	}
	if _, err := os.Stat(filepath.Join(dir1, "forge-unix-args.txt")); err != nil {
		t.Fatalf("expected forge-unix-args.txt: %v", err)
	}

	dir2 := t.TempDir()
	if err := os.WriteFile(filepath.Join(dir2, "forge-1.21.1-52.1.0-shim.jar"), []byte("PK"), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := finalizeForgeDir(dir2); err != nil {
		t.Fatalf("finalizeForgeDir shim: %v", err)
	}
}
