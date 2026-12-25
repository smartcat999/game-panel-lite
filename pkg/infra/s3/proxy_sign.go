package s3

import (
	"crypto/hmac"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/hex"
	"errors"
	"fmt"
	"net/http"
	"net/url"
	"sort"
	"strconv"
	"strings"
	"time"
)

const (
	// ProxyPathPrefix is the apiserver reverse-proxy prefix used when browser uploads/downloads
	// stream through apiserver to an embedded or internal-only S3 endpoint.
	ProxyPathPrefix  = "/_s3"
	proxyQueryExp    = "gp_exp"
	proxyQueryMethod = "gp_method"
	proxyQuerySig    = "gp_sig"
)

// ProxySigner is an optional interface implemented by concrete S3 clients to authenticate
// /_s3/ proxy requests and mint fresh internal SigV4 backend URLs.
type ProxySigner interface {
	VerifyProxyRequest(method, bucket, key string, query url.Values) (url.Values, error)
	SignInternalRequest(method, bucket, key string, query url.Values) (string, error)
}

// IsProxyEndpoint reports whether raw points to the /_s3 dynamic streaming proxy.
func IsProxyEndpoint(raw string) bool {
	trimmed := strings.TrimRight(strings.TrimSpace(raw), "/")
	return trimmed == ProxyPathPrefix || strings.HasSuffix(trimmed, ProxyPathPrefix)
}

// SignProxyURL creates an HMAC-SHA256 signed /_s3/ URL for browser streaming access.
func SignProxyURL(basePrefix, method, bucket, key string, expiresAt time.Time, extra url.Values, secretKey string) (string, error) {
	if strings.TrimSpace(secretKey) == "" {
		return "", ErrNotConfigured
	}
	method = strings.ToUpper(strings.TrimSpace(method))
	bucket = strings.Trim(strings.TrimSpace(bucket), "/")
	key = strings.TrimLeft(strings.TrimSpace(key), "/")
	if bucket == "" || key == "" {
		return "", errors.New("bucket and object key are required for proxy signing")
	}
	q := cloneForwardedQuery(extra)
	expStr := strconv.FormatInt(expiresAt.UTC().Unix(), 10)
	sig := computeProxyMAC(method, bucket, key, expStr, q, secretKey)
	q.Set(proxyQueryMethod, method)
	q.Set(proxyQueryExp, expStr)
	q.Set(proxyQuerySig, sig)
	prefix := strings.TrimRight(strings.TrimSpace(basePrefix), "/")
	if prefix == "" {
		prefix = ProxyPathPrefix
	}
	return fmt.Sprintf("%s/%s/%s?%s", prefix, url.PathEscape(bucket), escapeS3KeySegments(key), q.Encode()), nil
}

// VerifyProxyURL validates an HMAC-SHA256 signed /_s3/ proxy request and returns forwarded query parameters.
func VerifyProxyURL(method, bucket, key string, query url.Values, secretKey string, now time.Time) (url.Values, error) {
	if strings.TrimSpace(secretKey) == "" {
		return nil, ErrNotConfigured
	}
	expStr := strings.TrimSpace(query.Get(proxyQueryExp))
	reqMethod := strings.ToUpper(strings.TrimSpace(query.Get(proxyQueryMethod)))
	sigHex := strings.TrimSpace(query.Get(proxyQuerySig))
	if expStr == "" || reqMethod == "" || sigHex == "" {
		return nil, errors.New("missing proxy signature parameters")
	}
	if reqMethod != strings.ToUpper(strings.TrimSpace(method)) {
		return nil, errors.New("proxy signature method mismatch")
	}
	expUnix, err := strconv.ParseInt(expStr, 10, 64)
	if err != nil || now.UTC().Unix() > expUnix {
		return nil, errors.New("proxy signature expired")
	}
	forwarded := cloneForwardedQuery(query)
	expected := computeProxyMAC(reqMethod, strings.Trim(bucket, "/"), strings.TrimLeft(key, "/"), expStr, forwarded, secretKey)
	if subtle.ConstantTimeCompare([]byte(sigHex), []byte(expected)) != 1 {
		return nil, errors.New("invalid proxy signature")
	}
	return forwarded, nil
}

func cloneForwardedQuery(in url.Values) url.Values {
	out := url.Values{}
	for k, vals := range in {
		if k == proxyQueryExp || k == proxyQueryMethod || k == proxyQuerySig {
			continue
		}
		for _, v := range vals {
			out.Add(k, v)
		}
	}
	return out
}

func computeProxyMAC(method, bucket, key, expStr string, forwarded url.Values, secretKey string) string {
	mac := hmac.New(sha256.New, []byte(secretKey))
	_, _ = mac.Write([]byte(method))
	_, _ = mac.Write([]byte("\n"))
	_, _ = mac.Write([]byte(bucket))
	_, _ = mac.Write([]byte("\n"))
	_, _ = mac.Write([]byte(key))
	_, _ = mac.Write([]byte("\n"))
	_, _ = mac.Write([]byte(expStr))
	_, _ = mac.Write([]byte("\n"))
	_, _ = mac.Write([]byte(canonicalQueryString(forwarded)))
	return hex.EncodeToString(mac.Sum(nil))
}

func canonicalQueryString(q url.Values) string {
	if len(q) == 0 {
		return ""
	}
	keys := make([]string, 0, len(q))
	for k := range q {
		keys = append(keys, k)
	}
	sort.Strings(keys)
	var b strings.Builder
	for i, k := range keys {
		vals := append([]string(nil), q[k]...)
		sort.Strings(vals)
		for j, v := range vals {
			if i > 0 || j > 0 {
				b.WriteByte('&')
			}
			b.WriteString(url.QueryEscape(k))
			b.WriteByte('=')
			b.WriteString(url.QueryEscape(v))
		}
	}
	return b.String()
}

func (c *client) VerifyProxyRequest(method, bucket, key string, query url.Values) (url.Values, error) {
	if !c.cfg.IsConfigured() {
		return nil, ErrNotConfigured
	}
	if strings.Trim(bucket, "/") != strings.Trim(c.cfg.Bucket, "/") {
		return nil, errors.New("proxy bucket mismatch")
	}
	return VerifyProxyURL(method, bucket, key, query, c.cfg.SecretKey, time.Now().UTC())
}

func (c *client) SignInternalRequest(method, bucket, key string, query url.Values) (string, error) {
	if !c.cfg.IsConfigured() {
		return "", ErrNotConfigured
	}
	disp := query.Get("response-content-disposition")
	forwarded := url.Values{}
	for k, vals := range query {
		if k == "response-content-disposition" {
			continue
		}
		forwarded[k] = append([]string(nil), vals...)
	}
	return PresignURL(PresignRequest{
		Endpoint:                   c.cfg.Endpoint,
		Region:                     c.cfg.Region,
		Bucket:                     bucket,
		ObjectKey:                  key,
		Method:                     method,
		AccessKey:                  c.cfg.AccessKey,
		SecretKey:                  c.cfg.SecretKey,
		UsePathStyle:               c.cfg.UsePathStyle,
		Expires:                    2 * time.Minute,
		Now:                        time.Now().UTC(),
		ResponseContentDisposition: disp,
		Query:                      forwarded,
	})
}

func (c *client) presignProxy(method, key string, opt PresignOptions) (string, time.Time, error) {
	if !c.cfg.IsConfigured() {
		return "", time.Time{}, ErrNotConfigured
	}
	ttl := opt.Expires
	if ttl <= 0 {
		ttl = c.cfg.PresignTTL
	}
	if ttl <= 0 {
		ttl = defaultS3PresignExpires
	}
	exp := time.Now().UTC().Add(min(max(ttl, time.Second), maxS3PresignExpires))
	extra := cloneForwardedQuery(opt.Query)
	if strings.ToUpper(method) == http.MethodGet && strings.TrimSpace(opt.ResponseContentDisposition) != "" {
		extra.Set("response-content-disposition", strings.TrimSpace(opt.ResponseContentDisposition))
	}
	signed, err := SignProxyURL(c.cfg.PublicEndpoint, method, c.cfg.Bucket, key, exp, extra, c.cfg.SecretKey)
	if err != nil {
		return "", time.Time{}, err
	}
	return signed, exp, nil
}
