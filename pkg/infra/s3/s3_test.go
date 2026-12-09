package s3

import (
	"context"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

func TestPutContentLengthAndCreateMultipartContentType(t *testing.T) {
	var gotPutLen int64
	var gotPutCT, gotMultipartCT string
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch {
		case r.Method == http.MethodPut:
			gotPutLen = r.ContentLength
			gotPutCT = r.Header.Get("Content-Type")
			_, _ = io.Copy(io.Discard, r.Body)
			w.WriteHeader(http.StatusOK)
		case r.Method == http.MethodPost && r.URL.Query().Has("uploads"):
			gotMultipartCT = r.Header.Get("Content-Type")
			_, _ = w.Write([]byte(`<InitiateMultipartUploadResult><UploadId>up-1</UploadId></InitiateMultipartUploadResult>`))
		default:
			w.WriteHeader(http.StatusNotFound)
		}
	}))
	defer srv.Close()

	cli := NewClient(&Config{
		Endpoint: srv.URL, Region: "us-east-1", Bucket: "b",
		AccessKey: "ak", SecretKey: "sk", UsePathStyle: true,
	}, nil)

	payload := "hello-streaming-s3"
	if err := cli.Put(context.Background(), "k1", struct{ io.Reader }{strings.NewReader(payload)}, int64(len(payload)), "application/gzip"); err != nil {
		t.Fatalf("Put failed: %v", err)
	}
	if gotPutLen != int64(len(payload)) || gotPutCT != "application/gzip" {
		t.Fatalf("unexpected Put len=%d ct=%q", gotPutLen, gotPutCT)
	}
	id, err := cli.CreateMultipartUpload(context.Background(), "k2", "application/octet-stream")
	if err != nil || id != "up-1" {
		t.Fatalf("CreateMultipartUpload failed: id=%q err=%v", id, err)
	}
	if gotMultipartCT != "application/octet-stream" {
		t.Fatalf("expected multipart Content-Type application/octet-stream, got %q", gotMultipartCT)
	}
	if cli.(*client).streamClient.Timeout != 0 {
		t.Fatalf("expected streaming client timeout=0, got %v", cli.(*client).streamClient.Timeout)
	}
}
