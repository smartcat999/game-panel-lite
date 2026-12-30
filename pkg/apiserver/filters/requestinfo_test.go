package filters

import (
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/smartcat999/game-panel-cloud/pkg/apiserver/request"
	"github.com/smartcat999/game-panel-cloud/pkg/infra/mail"
)

func TestWithRequestInfoPropagatesLocaleFromAcceptLanguage(t *testing.T) {
	resolver := request.NewRequestInfoResolver()
	for _, tc := range []struct {
		header string
		want   string
	}{
		{header: "en-US,en;q=0.9", want: mail.LocaleEN},
		{header: "en", want: mail.LocaleEN},
		{header: "zh-CN,zh;q=0.9", want: mail.LocaleZH},
		{header: "", want: mail.LocaleZH},
	} {
		var got string
		next := http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			got = mail.LocaleFromContext(r.Context())
			w.WriteHeader(http.StatusOK)
		})
		req := httptest.NewRequest(http.MethodGet, "/apis/core.gamepanel.io/v1/apps", nil)
		if tc.header != "" {
			req.Header.Set(HeaderAcceptLanguage, tc.header)
		}
		rec := httptest.NewRecorder()
		WithRequestInfo(next, resolver).ServeHTTP(rec, req)
		if got != tc.want {
			t.Fatalf("Accept-Language=%q: got locale %q, want %q", tc.header, got, tc.want)
		}
	}
}
