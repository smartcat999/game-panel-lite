package apiserver

import (
	"context"
	"io"
	"net"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/smartcat999/game-panel-cloud/pkg/infra/s3"
)

func TestServeS3ProxyEndToEndStreaming(t *testing.T) {
	ctx := context.Background()
	addr := pickFreeTestAddr(t)
	emb, err := s3.StartEmbedded(ctx, &s3.Config{
		Embedded:       true,
		EmbeddedAddr:   addr,
		EmbeddedDir:    t.TempDir(),
		PublicEndpoint: s3.ProxyPathPrefix,
		Region:         "us-east-1",
		Bucket:         "gamepanel-backups",
		AccessKey:      "proxyadmin",
		SecretKey:      "proxysecretkey",
	})
	if err != nil {
		t.Fatalf("start embedded s3: %v", err)
	}
	defer func() { _ = emb.Close() }()

	origDefault := s3.Default()
	cli := s3.NewClient(&s3.Config{
		Endpoint:       emb.Endpoint(),
		PublicEndpoint: s3.ProxyPathPrefix,
		Region:         "us-east-1",
		Bucket:         "gamepanel-backups",
		AccessKey:      "proxyadmin",
		SecretKey:      "proxysecretkey",
		UsePathStyle:   true,
	}, nil)
	s3.SetDefault(cli)
	defer s3.SetDefault(origDefault)

	proxySrv := httptest.NewServer(http.HandlerFunc(ServeS3Proxy))
	defer proxySrv.Close()

	verifyProxyPutGetDelete(t, ctx, cli, proxySrv.URL)
	verifyProxyMultipartUpload(t, ctx, cli, proxySrv.URL)
	verifyProxyRejectsTamperedOrExpired(t, proxySrv.URL)
}

func verifyProxyPutGetDelete(t *testing.T, ctx context.Context, cli s3.Interface, proxyBase string) {
	t.Helper()
	putPath, _, err := cli.PresignPut(ctx, "saves/demo.zip", s3.PresignOptions{PublicHostOverride: "panel.example.com"})
	if err != nil || !strings.HasPrefix(putPath, s3.ProxyPathPrefix+"/") {
		t.Fatalf("expected /_s3 proxy put url, got %q err=%v", putPath, err)
	}
	putReq, _ := http.NewRequestWithContext(ctx, http.MethodPut, proxyBase+putPath, strings.NewReader("streamed-save-data"))
	putResp, err := http.DefaultClient.Do(putReq)
	if err != nil {
		t.Fatalf("proxy put http: %v", err)
	}
	_ = putResp.Body.Close()
	if putResp.StatusCode >= 300 || putResp.Header.Get("ETag") == "" {
		t.Fatalf("unexpected proxy put status=%d etag=%q", putResp.StatusCode, putResp.Header.Get("ETag"))
	}

	getPath, _, err := cli.PresignGet(ctx, "saves/demo.zip", s3.PresignOptions{PublicHostOverride: "panel.example.com"})
	if err != nil {
		t.Fatalf("presign get: %v", err)
	}
	getResp, err := http.Get(proxyBase + getPath) //nolint:gosec // local httptest server
	if err != nil {
		t.Fatalf("proxy get http: %v", err)
	}
	defer getResp.Body.Close()
	body, _ := io.ReadAll(getResp.Body)
	if getResp.StatusCode != http.StatusOK || string(body) != "streamed-save-data" {
		t.Fatalf("unexpected proxy get status=%d body=%q", getResp.StatusCode, string(body))
	}
}

func verifyProxyMultipartUpload(t *testing.T, ctx context.Context, cli s3.Interface, proxyBase string) {
	t.Helper()
	const key = "blobs/sha256/mp/multipart-test.bin"
	uploadID, err := cli.CreateMultipartUpload(ctx, key, "application/octet-stream")
	if err != nil {
		t.Fatalf("create multipart upload: %v", err)
	}
	part1Data := strings.Repeat("a", 5<<20)
	part2Data := "tail-part-2"
	parts := make([]s3.CompletedPart, 0, 2)
	for i, payload := range []string{part1Data, part2Data} {
		partNum := i + 1
		partPath, _, pErr := cli.PresignUploadPart(ctx, key, uploadID, partNum, s3.PresignOptions{PublicHostOverride: "127.0.0.1:8080"})
		if pErr != nil || !strings.HasPrefix(partPath, s3.ProxyPathPrefix+"/") {
			t.Fatalf("presign part %d: path=%q err=%v", partNum, partPath, pErr)
		}
		req, _ := http.NewRequestWithContext(ctx, http.MethodPut, proxyBase+partPath, strings.NewReader(payload))
		req.ContentLength = int64(len(payload))
		resp, doErr := http.DefaultClient.Do(req)
		if doErr != nil {
			t.Fatalf("proxy put part %d: %v", partNum, doErr)
		}
		_ = resp.Body.Close()
		etag := resp.Header.Get("ETag")
		if resp.StatusCode >= 300 || etag == "" {
			t.Fatalf("proxy put part %d failed: status=%d etag=%q", partNum, resp.StatusCode, etag)
		}
		parts = append(parts, s3.CompletedPart{PartNumber: partNum, ETag: etag})
	}
	if err := cli.CompleteMultipartUpload(ctx, key, uploadID, parts); err != nil {
		t.Fatalf("complete multipart upload: %v", err)
	}
	stat, err := cli.Stat(ctx, key)
	if err != nil || stat.SizeBytes != int64(len(part1Data)+len(part2Data)) {
		t.Fatalf("unexpected multipart stat=%+v err=%v", stat, err)
	}
}

func verifyProxyRejectsTamperedOrExpired(t *testing.T, proxyBase string) {
	t.Helper()
	expired, err := s3.SignProxyURL(s3.ProxyPathPrefix, http.MethodGet, "gamepanel-backups", "saves/demo.zip", time.Now().Add(-time.Minute), nil, "proxysecretkey")
	if err != nil {
		t.Fatalf("sign expired: %v", err)
	}
	resp, err := http.Get(proxyBase + expired) //nolint:gosec // local httptest server
	if err != nil {
		t.Fatalf("expired http: %v", err)
	}
	_ = resp.Body.Close()
	if resp.StatusCode != http.StatusForbidden {
		t.Fatalf("expected 403 for expired signature, got %d", resp.StatusCode)
	}
	tampered := strings.Replace(expired, "gp_sig=", "gp_sig=deadbeef", 1)
	resp2, err := http.Get(proxyBase + tampered) //nolint:gosec // local httptest server
	if err != nil {
		t.Fatalf("tampered http: %v", err)
	}
	_ = resp2.Body.Close()
	if resp2.StatusCode != http.StatusForbidden {
		t.Fatalf("expected 403 for tampered signature, got %d", resp2.StatusCode)
	}
}

func pickFreeTestAddr(t *testing.T) string {
	t.Helper()
	ln, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatalf("listen free port: %v", err)
	}
	addr := ln.Addr().String()
	_ = ln.Close()
	return addr
}
