package apiserver

import (
	"net/http"
	"net/http/httputil"
	"net/url"
	"strings"
	"time"

	apiruntime "github.com/smartcat999/game-panel-cloud/pkg/apiserver/runtime"
	"github.com/smartcat999/game-panel-cloud/pkg/infra/s3"
)

// ServeS3Proxy authenticates HMAC-SHA256 signed /_s3/<bucket>/<key> browser requests and
// streams them directly to the currently active S3 backend without buffering large bodies.
func ServeS3Proxy(w http.ResponseWriter, r *http.Request) {
	if r.Method == http.MethodOptions {
		writeS3ProxyCORS(w)
		w.WriteHeader(http.StatusNoContent)
		return
	}
	bucket, key, ok := parseS3ProxyPath(r.URL.Path)
	if !ok {
		apiruntime.WriteError(w, http.StatusBadRequest, "invalid s3 proxy path")
		return
	}
	signer, ok := s3.Default().(s3.ProxySigner)
	if !ok {
		apiruntime.WriteError(w, http.StatusServiceUnavailable, "object storage proxy is not configured")
		return
	}
	forwardedQuery, err := signer.VerifyProxyRequest(r.Method, bucket, key, r.URL.Query())
	if err != nil {
		apiruntime.WriteError(w, http.StatusForbidden, err.Error())
		return
	}
	targetRaw, err := signer.SignInternalRequest(r.Method, bucket, key, forwardedQuery)
	if err != nil {
		apiruntime.WriteError(w, http.StatusServiceUnavailable, err.Error())
		return
	}
	targetURL, err := url.Parse(targetRaw)
	if err != nil {
		apiruntime.WriteError(w, http.StatusInternalServerError, "invalid internal s3 target url")
		return
	}
	clearStreamingDeadlines(w)
	streamS3Proxy(w, r, targetURL)
}

func parseS3ProxyPath(rawPath string) (string, string, bool) {
	trimmed := strings.TrimPrefix(rawPath, s3.ProxyPathPrefix+"/")
	if trimmed == rawPath || trimmed == "" {
		return "", "", false
	}
	idx := strings.IndexByte(trimmed, '/')
	if idx <= 0 || idx >= len(trimmed)-1 {
		return "", "", false
	}
	return trimmed[:idx], trimmed[idx+1:], true
}

func clearStreamingDeadlines(w http.ResponseWriter) {
	rc := http.NewResponseController(w)
	_ = rc.SetReadDeadline(time.Time{})
	_ = rc.SetWriteDeadline(time.Time{})
}

func writeS3ProxyCORS(w http.ResponseWriter) {
	setS3ProxyCORSHeaders(w.Header())
}

func setS3ProxyCORSHeaders(h http.Header) {
	h.Set("Access-Control-Allow-Origin", "*")
	h.Set("Access-Control-Allow-Methods", "GET, HEAD, PUT, DELETE, OPTIONS")
	h.Set("Access-Control-Allow-Headers", "Content-Type, Range, If-Match, If-None-Match")
	h.Set("Access-Control-Expose-Headers", "ETag, Content-Length, Content-Range, Accept-Ranges")
}

func streamS3Proxy(w http.ResponseWriter, r *http.Request, targetURL *url.URL) {
	proxy := &httputil.ReverseProxy{
		Director: func(req *http.Request) {
			req.URL.Scheme = targetURL.Scheme
			req.URL.Host = targetURL.Host
			req.URL.Path = targetURL.Path
			req.URL.RawPath = targetURL.RawPath
			req.URL.RawQuery = targetURL.RawQuery
			req.Host = targetURL.Host
			req.Header.Del("Authorization")
			req.Header.Del("Cookie")
		},
		ModifyResponse: func(resp *http.Response) error {
			setS3ProxyCORSHeaders(resp.Header)
			return nil
		},
		ErrorHandler: func(rw http.ResponseWriter, _ *http.Request, pErr error) {
			apiruntime.WriteError(rw, http.StatusBadGateway, pErr.Error())
		},
	}
	proxy.ServeHTTP(w, r)
}
