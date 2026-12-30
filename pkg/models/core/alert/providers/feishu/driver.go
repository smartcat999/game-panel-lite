package feishu

import (
	"context"
	"crypto/hmac"
	"crypto/sha256"
	"encoding/base64"
	"fmt"
	"net/url"
	"strings"
	"time"

	corev1 "github.com/smartcat999/game-panel-cloud/pkg/apis/core/v1"
	"github.com/smartcat999/game-panel-cloud/pkg/models/core/alert/driver"
)

func init() {
	driver.RegisterChannelDriver(&Driver{})
}

// Driver delivers Feishu/Lark interactive cards with optional custom-bot HMAC-SHA256 signing.
type Driver struct{}

// Type returns the canonical Feishu channel provider constant.
func (*Driver) Type() string { return corev1.ChannelTypeFeishu }

// Priority places Feishu URL auto-detection before the generic HTTP webhook driver.
func (*Driver) Priority() int { return 10 }

// MatchURL reports whether rawURL points to a Feishu or Lark bot webhook endpoint.
func (*Driver) MatchURL(rawURL string) bool {
	u := strings.ToLower(strings.TrimSpace(rawURL))
	return strings.Contains(u, "open.feishu.cn") || strings.Contains(u, "open.larksuite.com")
}

// Send formats and posts a Feishu interactive alert card to req.RawURL.
func (*Driver) Send(ctx context.Context, req driver.DeliveryRequest) error {
	secret := strings.TrimSpace(req.Channel.Secret)
	payload := BuildCardPayloadForLocale(req.Locale, req.Channel.Name, req.Channel.ConsoleURL, req.Items, req.Now, req.TimestampSec, secret)
	return driver.PostJSONWebhook(ctx, req.RawURL, secret, req.DeliveryID, req.TimestampSec, payload)
}

// BuildCardPayload constructs a Feishu interactive message card payload without backticks or double brackets.
func BuildCardPayload(
	channelName, consoleURL string,
	items []driver.NotificationItem,
	now time.Time,
	tsSec, secret string,
) map[string]any {
	return BuildCardPayloadForLocale("", channelName, consoleURL, items, now, tsSec, secret)
}

// BuildCardPayloadForLocale constructs a localized Feishu/Lark interactive message card payload.
func BuildCardPayloadForLocale(
	locale, channelName, consoleURL string,
	items []driver.NotificationItem,
	now time.Time,
	tsSec, secret string,
) map[string]any {
	loc := driver.EffectiveLocale(locale, items)
	template, headerTitle := driver.CardHeaderStyleAndTitleForLocale(loc, channelName, items)
	elements := buildCardElements(loc, channelName, driver.SanitizeConsoleURL(consoleURL), items, now)
	payload := map[string]any{
		"msg_type": "interactive",
		"card": map[string]any{
			"config": map[string]any{"wide_screen_mode": true},
			"header": map[string]any{
				"template": template,
				"title":    map[string]any{"tag": "plain_text", "content": headerTitle},
			},
			"elements": elements,
		},
	}
	if secret != "" {
		mac := hmac.New(sha256.New, []byte(tsSec+"\n"+secret))
		payload["timestamp"] = tsSec
		payload["sign"] = base64.StdEncoding.EncodeToString(mac.Sum(nil))
	}
	return payload
}

func buildCardElements(locale, channelName, baseURL string, items []driver.NotificationItem, now time.Time) []map[string]any {
	elements := renderBodyElements(locale, channelName, baseURL, items)
	if actions := buildActionButtons(locale, baseURL, items); len(actions) > 0 {
		elements = append(elements, map[string]any{"tag": "action", "actions": actions})
	}
	footer := "GamePanel Cloud 监控中心 · " + driver.FormatTimestampForLocale(now, locale)
	if driver.IsEnglish(locale) {
		footer = "GamePanel Cloud Monitoring · " + driver.FormatTimestampForLocale(now, locale)
	}
	return append(elements,
		map[string]any{"tag": "hr"},
		map[string]any{
			"tag":      "note",
			"elements": []map[string]any{{"tag": "plain_text", "content": footer}},
		},
	)
}

func renderBodyElements(locale, channelName, baseURL string, items []driver.NotificationItem) []map[string]any {
	if len(items) == 1 {
		return []map[string]any{{
			"tag":  "div",
			"text": map[string]any{"tag": "lark_md", "content": driver.FormatSingleItemMarkdownForLocale(locale, channelName, baseURL, items[0])},
		}}
	}
	var elements []map[string]any
	limit := min(len(items), driver.MaxRenderedItems)
	for i := range limit {
		if i > 0 {
			elements = append(elements, map[string]any{"tag": "hr"})
		}
		elements = append(elements, map[string]any{
			"tag":  "div",
			"text": map[string]any{"tag": "lark_md", "content": driver.FormatCompactItemMarkdownForLocale(locale, baseURL, items[i])},
		})
	}
	if rem := len(items) - limit; rem > 0 {
		moreText := fmt.Sprintf("… 另有 **%d** 项告警事件，请前往控制台查看完整记录。", rem)
		if driver.IsEnglish(locale) {
			moreText = fmt.Sprintf("… and **%d** more alert events. Open the console to view all.", rem)
		}
		elements = append(elements, map[string]any{
			"tag":  "div",
			"text": map[string]any{"tag": "lark_md", "content": moreText},
		})
	}
	return elements
}

func buildActionButtons(locale, baseURL string, items []driver.NotificationItem) []map[string]any {
	if baseURL == "" || len(items) == 0 {
		return nil
	}
	if len(items) == 1 {
		return singleItemActionButtons(locale, baseURL, items[0])
	}
	en := driver.IsEnglish(locale)
	for _, it := range items {
		if it.Scope == corev1.AlertScopePlatform {
			return []map[string]any{
				linkButton(pickLabel(en, "打开平台监控中心", "Open Monitoring"), baseURL+"/console/admin/alerts", "primary"),
				linkButton(pickLabel(en, "计算节点列表", "Compute Nodes"), baseURL+"/console/admin/nodes", "default"),
			}
		}
		if it.Tenant != "" {
			tp := url.PathEscape(it.Tenant)
			return []map[string]any{
				linkButton(pickLabel(en, "查看告警记录", "View Alerts"), baseURL+"/console/t/"+tp+"/events", "primary"),
				linkButton(pickLabel(en, "工作区服务器列表", "Workspace Servers"), baseURL+"/console/t/"+tp, "default"),
			}
		}
	}
	return []map[string]any{linkButton(pickLabel(en, "打开监控控制台", "Open Console"), baseURL+"/console", "default")}
}

func singleItemActionButtons(locale, baseURL string, it driver.NotificationItem) []map[string]any {
	en := driver.IsEnglish(locale)
	primaryStyle := "primary"
	if it.State == corev1.AlertStateResolved || it.State == corev1.AlertStateTest {
		primaryStyle = "default"
	}
	targetLink := driver.ItemDeepLinkURL(baseURL, it)
	if it.State == corev1.AlertStateTest {
		return []map[string]any{linkButton(pickLabel(en, "查看通知渠道设置", "Channel Settings"), targetLink, "default")}
	}
	if it.TargetKind == "instances" && it.TargetName != "" {
		btns := []map[string]any{linkButton(pickLabel(en, "查看服务器控制台", "Open Server Console"), targetLink, primaryStyle)}
		if it.Tenant != "" {
			btns = append(btns, linkButton(pickLabel(en, "告警记录", "Alert History"), baseURL+"/console/t/"+url.PathEscape(it.Tenant)+"/events", "default"))
		}
		return btns
	}
	if it.TargetKind == "nodes" {
		return []map[string]any{
			linkButton(pickLabel(en, "查看计算节点", "View Compute Nodes"), targetLink, primaryStyle),
			linkButton(pickLabel(en, "平台监控中心", "Platform Monitoring"), baseURL+"/console/admin/alerts", "default"),
		}
	}
	return []map[string]any{linkButton(pickLabel(en, "前往控制台查看", "Open Console"), targetLink, primaryStyle)}
}

func pickLabel(en bool, zh, enText string) string {
	if en {
		return enText
	}
	return zh
}

func linkButton(label, targetURL, btnType string) map[string]any {
	return map[string]any{
		"tag":  "button",
		"text": map[string]any{"tag": "plain_text", "content": label},
		"type": btnType,
		"url":  targetURL,
	}
}
