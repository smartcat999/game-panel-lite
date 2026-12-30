package filters

import (
	"net/http"
	"strings"

	"github.com/google/uuid"

	"github.com/smartcat999/game-panel-cloud/pkg/apiserver/request"
	apiruntime "github.com/smartcat999/game-panel-cloud/pkg/apiserver/runtime"
	"github.com/smartcat999/game-panel-cloud/pkg/infra/mail"
)

const (
	HeaderRequestID      = "X-Request-ID"
	HeaderAcceptLanguage = "Accept-Language"
)

// WithRequestInfo attaches a parsed RequestInfo, X-Request-ID, and outbound mail locale (from Accept-Language)
// to the request context and response headers.
func WithRequestInfo(handler http.Handler, resolver request.RequestInfoResolver) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, req *http.Request) {
		reqID := strings.TrimSpace(req.Header.Get(HeaderRequestID))
		if reqID == "" {
			reqID = uuid.NewString()
		}
		w.Header().Set(HeaderRequestID, reqID)

		info, err := resolver.NewRequestInfo(req)
		if err != nil {
			apiruntime.WriteError(w, http.StatusBadRequest, "failed to resolve RequestInfo: "+err.Error())
			return
		}
		info.RequestID = reqID

		ctx := request.WithRequestID(req.Context(), reqID)
		ctx = request.WithRequestInfo(ctx, info)
		ctx = mail.WithLocale(ctx, mail.LocaleFromHeader(req.Header.Get(HeaderAcceptLanguage)))
		handler.ServeHTTP(w, req.WithContext(ctx))
	})
}
