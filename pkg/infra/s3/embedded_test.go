package s3

import (
	"bytes"
	"context"
	"io"
	"net"
	"net/http"
	"strings"
	"testing"
)

func TestEmbeddedS3FullLifecycle(t *testing.T) {
	ctx := context.Background()
	addr := pickFreeLocalAddr(t)
	srv, err := StartEmbedded(ctx, &Config{
		Embedded:     true,
		EmbeddedAddr: addr,
		EmbeddedDir:  t.TempDir(),
		Region:       "us-east-1",
		Bucket:       "gamepanel-backups",
		AccessKey:    "liteadmin",
		SecretKey:    "litesecretkey",
	})
	if err != nil {
		t.Fatalf("start embedded s3: %v", err)
	}
	defer func() {
		if err := srv.Close(); err != nil {
			t.Fatalf("close embedded s3: %v", err)
		}
	}()

	cli := srv.Client()
	if err := cli.Ping(ctx); err != nil {
		t.Fatalf("ping embedded s3: %v", err)
	}
	verifyEmbeddedBasicCRUD(t, ctx, cli)
	verifyEmbeddedPresigned(t, ctx, cli)
	verifyEmbeddedMultipart(t, ctx, cli)
}

func verifyEmbeddedBasicCRUD(t *testing.T, ctx context.Context, cli Interface) {
	t.Helper()
	payload := "hello-gamepanel-lite-save"
	if err := cli.Put(ctx, "saves/world.tar.gz", strings.NewReader(payload), int64(len(payload)), "application/gzip"); err != nil {
		t.Fatalf("put failed: %v", err)
	}
	st, err := cli.Stat(ctx, "saves/world.tar.gz")
	if err != nil || st.SizeBytes != int64(len(payload)) {
		t.Fatalf("stat failed: st=%+v err=%v", st, err)
	}
	if err := cli.Copy(ctx, "saves/world.tar.gz", "saves/world-copy.tar.gz"); err != nil {
		t.Fatalf("copy failed: %v", err)
	}
	var keys []string
	if err := cli.List(ctx, "saves/", func(obj ObjectInfo) error {
		keys = append(keys, obj.Key)
		return nil
	}); err != nil {
		t.Fatalf("list failed: %v", err)
	}
	if len(keys) != 2 {
		t.Fatalf("expected 2 listed objects, got %v", keys)
	}
	if err := cli.Delete(ctx, "saves/world-copy.tar.gz"); err != nil {
		t.Fatalf("delete failed: %v", err)
	}
}

func verifyEmbeddedPresigned(t *testing.T, ctx context.Context, cli Interface) {
	t.Helper()
	putURL, _, err := cli.PresignPut(ctx, "presigned/file.txt")
	if err != nil {
		t.Fatalf("presign put: %v", err)
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodPut, putURL, strings.NewReader("presigned-body"))
	if err != nil {
		t.Fatalf("new put request: %v", err)
	}
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatalf("presigned put http: %v", err)
	}
	_ = resp.Body.Close()
	if resp.StatusCode >= 300 {
		t.Fatalf("presigned put status: %d", resp.StatusCode)
	}
	getURL, _, err := cli.PresignGet(ctx, "presigned/file.txt")
	if err != nil {
		t.Fatalf("presign get: %v", err)
	}
	gResp, err := http.Get(getURL) //nolint:gosec // local ephemeral test server URL
	if err != nil {
		t.Fatalf("presigned get http: %v", err)
	}
	defer gResp.Body.Close()
	body, _ := io.ReadAll(gResp.Body)
	if string(body) != "presigned-body" {
		t.Fatalf("expected presigned-body, got %q", string(body))
	}
}

func verifyEmbeddedMultipart(t *testing.T, ctx context.Context, cli Interface) {
	t.Helper()
	uploadID, err := cli.CreateMultipartUpload(ctx, "multipart/archive.bin", "application/octet-stream")
	if err != nil || uploadID == "" {
		t.Fatalf("create multipart: id=%q err=%v", uploadID, err)
	}
	partData := bytes.Repeat([]byte("A"), 5<<20)
	part1URL, _, err := cli.PresignUploadPart(ctx, "multipart/archive.bin", uploadID, 1)
	if err != nil {
		t.Fatalf("presign part 1: %v", err)
	}
	etag1 := uploadPartHTTP(t, ctx, part1URL, partData)
	part2URL, _, err := cli.PresignUploadPart(ctx, "multipart/archive.bin", uploadID, 2)
	if err != nil {
		t.Fatalf("presign part 2: %v", err)
	}
	etag2 := uploadPartHTTP(t, ctx, part2URL, []byte("tail-bytes"))
	err = cli.CompleteMultipartUpload(ctx, "multipart/archive.bin", uploadID, []CompletedPart{
		{PartNumber: 1, ETag: etag1},
		{PartNumber: 2, ETag: etag2},
	})
	if err != nil {
		t.Fatalf("complete multipart: %v", err)
	}
	st, err := cli.Stat(ctx, "multipart/archive.bin")
	if err != nil || st.SizeBytes != int64(len(partData)+len("tail-bytes")) {
		t.Fatalf("multipart stat mismatch: st=%+v err=%v", st, err)
	}
}

func uploadPartHTTP(t *testing.T, ctx context.Context, targetURL string, data []byte) string {
	t.Helper()
	req, err := http.NewRequestWithContext(ctx, http.MethodPut, targetURL, bytes.NewReader(data))
	if err != nil {
		t.Fatalf("new part request: %v", err)
	}
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatalf("upload part http: %v", err)
	}
	_ = resp.Body.Close()
	if resp.StatusCode >= 300 {
		t.Fatalf("upload part status: %d", resp.StatusCode)
	}
	return resp.Header.Get("ETag")
}

func pickFreeLocalAddr(t *testing.T) string {
	t.Helper()
	ln, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatalf("listen free port: %v", err)
	}
	addr := ln.Addr().String()
	_ = ln.Close()
	return addr
}
