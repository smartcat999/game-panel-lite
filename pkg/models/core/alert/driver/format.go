package driver

import (
	"fmt"
	"net"
	"net/url"
	"strings"
	"time"

	corev1 "github.com/smartcat999/game-panel-cloud/pkg/apis/core/v1"
)

// SanitizeConsoleURL normalizes an external non-loopback HTTP(S) console origin used in deep links.
func SanitizeConsoleURL(raw string) string {
	trimmed := strings.TrimSpace(raw)
	if trimmed == "" {
		return ""
	}
	u, err := url.Parse(trimmed)
	if err != nil || (u.Scheme != "http" && u.Scheme != "https") || u.Host == "" {
		return ""
	}
	host := strings.ToLower(u.Hostname())
	if host == "" || host == "localhost" {
		return ""
	}
	if ip := net.ParseIP(host); ip != nil && ip.IsLoopback() {
		return ""
	}
	return u.Scheme + "://" + u.Host
}

// CardHeaderStyleAndTitle derives a card color template and concise title from a batch of items.
func CardHeaderStyleAndTitle(channelName string, items []NotificationItem) (template, headerTitle string) {
	return CardHeaderStyleAndTitleForLocale("", channelName, items)
}

func cardHeaderStyleAndTitleZH(channelName string, items []NotificationItem) (template, headerTitle string) {
	if len(items) == 1 {
		return singleCardHeaderStyle(channelName, items[0])
	}
	firing, resolved, hasCritical := countBatchStates(items)
	scopeLabel := batchScopeLabel(items)
	if firing == 0 {
		return "green", fmt.Sprintf("%s · %d 项告警已恢复", scopeLabel, resolved)
	}
	tpl := "orange"
	if hasCritical {
		tpl = "red"
	}
	if resolved > 0 {
		return tpl, fmt.Sprintf("%s · %d 项触发 / %d 项恢复", scopeLabel, firing, resolved)
	}
	return tpl, fmt.Sprintf("%s · %d 项告警触发", scopeLabel, firing)
}

func singleCardHeaderStyle(channelName string, it NotificationItem) (string, string) {
	switch it.State {
	case corev1.AlertStateTest:
		return "blue", testCardHeaderTitle(channelName, it)
	case corev1.AlertStateResolved:
		return "green", "告警已恢复 · " + TargetShortDesc(it)
	default:
		if it.Severity == corev1.AlertSeverityCritical {
			return "red", "严重告警 · " + it.RuleTitle
		}
		return "orange", "监控预警 · " + it.RuleTitle
	}
}

func testCardHeaderTitle(channelName string, it NotificationItem) string {
	if name := strings.TrimSpace(channelName); name != "" {
		return "通道连通性测试 · " + name
	}
	if it.Scope == corev1.AlertScopePlatform {
		return "通道连通性测试 · 平台全局"
	}
	if it.Tenant != "" {
		return "通道连通性测试 · 工作区 " + it.Tenant
	}
	return "通道连通性测试"
}

// BuildStandardMarkdown renders Markdown alert summaries suitable for DingTalk and WeCom webhooks.
func BuildStandardMarkdown(channelName, baseURL, headerTitle string, items []NotificationItem, now time.Time) string {
	return BuildStandardMarkdownForLocale("", channelName, baseURL, headerTitle, items, now)
}

// FormatSingleItemMarkdown formats a single alert or test probe using safe bold/link Markdown.
func FormatSingleItemMarkdown(channelName, baseURL string, it NotificationItem) string {
	return FormatSingleItemMarkdownForLocale("", channelName, baseURL, it)
}

func formatSingleItemMarkdownZH(channelName, baseURL string, it NotificationItem) string {
	var lines []string
	if it.State == corev1.AlertStateTest {
		lines = append(lines, "**当前状态**：连通性正常")
		if chDesc := testChannelTargetDescForLocale("zh", channelName, baseURL, it); chDesc != "" {
			lines = append(lines, "**测试渠道**："+chDesc)
		}
		if it.Summary != "" {
			lines = append(lines, "**详情说明**："+it.Summary)
		}
		return strings.Join(lines, "\n")
	}
	lines = append(lines, fmt.Sprintf("**当前状态**：%s", stateSeverityLabelZH(it.State, it.Severity)))
	if target := targetFullDescZH(baseURL, it); target != "" {
		lines = append(lines, fmt.Sprintf("**监控对象**：%s", target))
	}
	if it.MetricValue != "" {
		lines = append(lines, fmt.Sprintf("**实时指标**：**%s**", it.MetricValue))
	}
	if it.Summary != "" {
		lines = append(lines, fmt.Sprintf("**详情说明**：%s", it.Summary))
	}
	return strings.Join(lines, "\n")
}

// FormatCompactItemMarkdown formats one concise batch entry with an optional console deep link.
func FormatCompactItemMarkdown(baseURL string, it NotificationItem) string {
	return FormatCompactItemMarkdownForLocale("", baseURL, it)
}

// BuildPlainText builds a concise plain-text alert summary for Slack, Discord, webhooks, and Shoutrrr.
func BuildPlainText(title, message string, items []NotificationItem) string {
	return BuildPlainTextForLocale("", title, message, items)
}

// CleanSingleBracketTitle collapses accidental double brackets (e.g. "[[...]]") into single brackets.
func CleanSingleBracketTitle(raw string) string {
	s := strings.TrimSpace(raw)
	for strings.HasPrefix(s, "[[") && strings.Contains(s, "]]") {
		s = "[" + strings.TrimPrefix(s, "[[")
		s = strings.Replace(s, "]]", "]", 1)
	}
	return s
}

// FormatSingleItemTitle formats a compact subject line for one notification item.
func FormatSingleItemTitle(it NotificationItem) string {
	return FormatSingleItemTitleForLocale("", it)
}

// FormatSingleItemMessage formats the concise detail text for one notification item.
func FormatSingleItemMessage(it NotificationItem) string {
	return FormatSingleItemMessageForLocale("", it)
}

// StateShortLabel maps an alert state constant to a localized status tag.
func StateShortLabel(state string) string {
	return StateShortLabelForLocale("zh", state)
}

// TargetShortDesc returns a short human-readable description of an item's target resource.
func TargetShortDesc(it NotificationItem) string {
	return TargetShortDescForLocale("", it)
}

// TargetFullDesc returns a Markdown-enriched target path including a deep link when baseURL is present.
func TargetFullDesc(baseURL string, it NotificationItem) string {
	return TargetFullDescForLocale("", baseURL, it)
}

func targetFullDescZH(baseURL string, it NotificationItem) string {
	link := ItemDeepLinkURL(baseURL, it)
	if it.TargetKind == "nodes" {
		if link != "" {
			return fmt.Sprintf("平台集群 / [计算节点 %s](%s)", it.TargetName, link)
		}
		return fmt.Sprintf("平台集群 / 计算节点 **%s**", it.TargetName)
	}
	if it.TargetKind == "instances" && it.Tenant != "" {
		if link != "" {
			return fmt.Sprintf("工作区 **%s** / [服务器 %s](%s)", it.Tenant, it.TargetName, link)
		}
		return fmt.Sprintf("工作区 **%s** / 服务器 **%s**", it.Tenant, it.TargetName)
	}
	if it.Tenant != "" {
		return fmt.Sprintf("工作区 **%s**", it.Tenant)
	}
	return it.TargetName
}

// ItemDeepLinkURL resolves the operator console URL corresponding to one alert item.
func ItemDeepLinkURL(baseURL string, it NotificationItem) string {
	if baseURL == "" {
		return ""
	}
	if it.State == corev1.AlertStateTest {
		return scopeFallbackURL(baseURL, it)
	}
	if it.TargetKind == "nodes" {
		return baseURL + "/console/admin/nodes"
	}
	if it.TargetKind == "instances" && it.TargetName != "" {
		if it.Tenant != "" {
			return fmt.Sprintf("%s/console/t/%s/servers/%s?tab=console",
				baseURL, url.PathEscape(it.Tenant), url.PathEscape(it.TargetName))
		}
		return baseURL + "/console"
	}
	return scopeFallbackURL(baseURL, it)
}

func scopeFallbackURL(baseURL string, it NotificationItem) string {
	if it.Scope == corev1.AlertScopePlatform {
		return baseURL + "/console/admin/alerts"
	}
	if it.Tenant != "" {
		return baseURL + "/console/t/" + url.PathEscape(it.Tenant) + "/events"
	}
	return baseURL + "/console"
}

func countBatchStates(items []NotificationItem) (firing, resolved int, hasCritical bool) {
	for _, it := range items {
		if it.State == corev1.AlertStateResolved {
			resolved++
			continue
		}
		firing++
		if it.Severity == corev1.AlertSeverityCritical {
			hasCritical = true
		}
	}
	return firing, resolved, hasCritical
}

func batchScopeLabel(items []NotificationItem) string {
	for _, it := range items {
		if it.Scope == corev1.AlertScopePlatform {
			return "平台集群"
		}
		if it.Tenant != "" {
			return fmt.Sprintf("工作区 %s", it.Tenant)
		}
	}
	return "GamePanel"
}

func stateSeverityLabelZH(state, severity string) string {
	switch state {
	case corev1.AlertStateResolved:
		return "已恢复 (Resolved)"
	case corev1.AlertStateTest:
		return "通道连通性测试"
	default:
		if severity == corev1.AlertSeverityCritical {
			return "严重告警 (Critical · Firing)"
		}
		return "监控预警 (Warning · Firing)"
	}
}
