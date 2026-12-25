package upstream

import (
	"context"
	"fmt"
	"strings"

	metav1 "github.com/smartcat999/game-panel-cloud/pkg/apis/meta/v1"
	registryv1 "github.com/smartcat999/game-panel-cloud/pkg/apis/registry/v1"
	"github.com/smartcat999/game-panel-cloud/pkg/infra/addonmirror"
	"github.com/smartcat999/game-panel-cloud/pkg/models"
)

const probeDefaultUpstreamPlaceholder = "_default"

// Probe tests outbound reachability using proxyOverride (when provided) or the named upstream's saved proxyURL.
func (o *operator) Probe(ctx context.Context, name string, proxyOverride *string) (*registryv1.UpstreamProbe, error) {
	proxyURL := ""
	if proxyOverride != nil {
		proxyURL = strings.TrimSpace(*proxyOverride)
	} else if o.db != nil && name != "" && name != probeDefaultUpstreamPlaceholder {
		if existing, err := o.db.Get(ctx, name); err == nil && existing != nil {
			proxyURL = strings.TrimSpace(existing.ProxyURL)
		}
	}

	results, err := addonmirror.ProbeConnectivity(ctx, proxyURL, addonmirror.DefaultProbeTargets())
	if err != nil {
		return nil, fmt.Errorf("%w: %v", models.ErrBadRequest, err)
	}
	return buildUpstreamProbeResponse(proxyURL, results), nil
}

func buildUpstreamProbeResponse(proxyURL string, results []addonmirror.ProbeResult) *registryv1.UpstreamProbe {
	checks := make([]registryv1.UpstreamProbeCheck, 0, len(results))
	passed := 0
	var maxLatency int64
	for _, r := range results {
		if r.OK {
			passed++
		}
		if r.LatencyMs > maxLatency {
			maxLatency = r.LatencyMs
		}
		checks = append(checks, registryv1.UpstreamProbeCheck{
			Name:       r.Name,
			URL:        r.URL,
			OK:         r.OK,
			StatusCode: r.StatusCode,
			LatencyMs:  r.LatencyMs,
			Error:      r.Error,
		})
	}
	allOK := len(results) > 0 && passed == len(results)
	modeLabel := "直连"
	if proxyURL != "" {
		modeLabel = "代理"
	}
	msg := fmt.Sprintf("%s连通正常（%d/%d 上游可达）", modeLabel, passed, len(results))
	if !allOK {
		msg = fmt.Sprintf("%s测试异常（%d/%d 上游可达）", modeLabel, passed, len(results))
	}
	return &registryv1.UpstreamProbe{
		TypeMeta:  metav1.TypeMeta{APIVersion: registryv1.GroupVersion, Kind: registryv1.KindUpstreamProbe},
		ProxyURL:  proxyURL,
		OK:        allOK,
		LatencyMs: maxLatency,
		Message:   msg,
		Hint:      addonmirror.ClassifyProbeHint(proxyURL, results),
		Targets:   checks,
	}
}
