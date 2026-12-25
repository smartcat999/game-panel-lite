package instance

import (
	"net/http"
	"net/http/httputil"
	"strings"
	"time"

	"github.com/smartcat999/game-panel-cloud/pkg/apiserver/request"
	apiruntime "github.com/smartcat999/game-panel-cloud/pkg/apiserver/runtime"
)

// fileProxyTimeout bounds one proxied transfer, matching the node-agent transfer deadline.
const fileProxyTimeout = 30 * time.Minute

// hasFileTicket reports whether r is a signed-ticket file request rather than a ticket issuance.
func hasFileTicket(r *http.Request) bool {
	return strings.TrimSpace(r.URL.Query().Get("ticket")) != ""
}

// ProxyInstanceFiles verifies the signed ticket against the hosting node and streams the request
// to that node-agent, so private gateway-bound nodes never expose their file port publicly.
func (h *handler) ProxyInstanceFiles(w http.ResponseWriter, r *http.Request) {
	request.SkipAudit(r.Context())
	tenant, name := r.PathValue("tenant"), r.PathValue("name")
	target, err := h.op.ResolveFileTicketTarget(r.Context(), tenant, name, r.URL.Query().Get("ticket"))
	if err != nil {
		apiruntime.WriteModelError(w, err)
		return
	}
	deadline := time.Now().Add(fileProxyTimeout)
	ctrl := http.NewResponseController(w)
	_ = ctrl.SetReadDeadline(deadline)
	_ = ctrl.SetWriteDeadline(deadline)
	proxy := &httputil.ReverseProxy{
		Rewrite: func(pr *httputil.ProxyRequest) {
			pr.Out.URL.Scheme = "http"
			pr.Out.URL.Host = target
			pr.Out.Host = target
			pr.Out.Header.Del("Authorization")
			pr.Out.Header.Del("Cookie")
		},
		FlushInterval: -1,
		ErrorHandler: func(rw http.ResponseWriter, _ *http.Request, proxyErr error) {
			apiruntime.WriteError(rw, http.StatusBadGateway, "node-agent file proxy failed: "+proxyErr.Error())
		},
	}
	proxy.ServeHTTP(w, r)
}
