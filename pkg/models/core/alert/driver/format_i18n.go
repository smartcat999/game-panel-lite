package driver

import (
	"fmt"
	"strings"
	"time"

	corev1 "github.com/smartcat999/game-panel-cloud/pkg/apis/core/v1"
)

// FormatTimestampForLocale formats notification timestamps in UTC for English and CST for Chinese.
func FormatTimestampForLocale(now time.Time, locale string) string {
	if IsEnglish(locale) {
		return now.UTC().Format("2006-01-02 15:04:05 UTC")
	}
	return now.In(CSTZone).Format("2006-01-02 15:04:05 CST")
}

// CardHeaderStyleAndTitleForLocale derives a card color template and localized title from a batch.
func CardHeaderStyleAndTitleForLocale(locale, channelName string, items []NotificationItem) (string, string) {
	loc := EffectiveLocale(locale, items)
	if !IsEnglish(loc) {
		return cardHeaderStyleAndTitleZH(channelName, items)
	}
	if len(items) == 1 {
		return singleCardHeaderStyleEN(channelName, items[0])
	}
	firing, resolved, hasCritical := countBatchStates(items)
	scopeLabel := batchScopeLabelForLocale(loc, items)
	if firing == 0 {
		return "green", fmt.Sprintf("%s · %d alerts resolved", scopeLabel, resolved)
	}
	tpl := "orange"
	if hasCritical {
		tpl = "red"
	}
	if resolved > 0 {
		return tpl, fmt.Sprintf("%s · %d firing / %d resolved", scopeLabel, firing, resolved)
	}
	return tpl, fmt.Sprintf("%s · %d alerts firing", scopeLabel, firing)
}

func singleCardHeaderStyleEN(channelName string, it NotificationItem) (string, string) {
	switch it.State {
	case corev1.AlertStateTest:
		return "blue", testCardHeaderTitleEN(channelName, it)
	case corev1.AlertStateResolved:
		return "green", "Alert Resolved · " + TargetShortDescForLocale("en", it)
	default:
		if it.Severity == corev1.AlertSeverityCritical {
			return "red", "Critical Alert · " + it.RuleTitle
		}
		return "orange", "Warning Alert · " + it.RuleTitle
	}
}

func testCardHeaderTitleEN(channelName string, it NotificationItem) string {
	if name := strings.TrimSpace(channelName); name != "" {
		return "Channel Connectivity Test · " + name
	}
	if it.Scope == corev1.AlertScopePlatform {
		return "Channel Connectivity Test · Platform"
	}
	if it.Tenant != "" {
		return "Channel Connectivity Test · Workspace " + it.Tenant
	}
	return "Channel Connectivity Test"
}

// BuildStandardMarkdownForLocale renders localized Markdown alert summaries for DingTalk/WeCom.
func BuildStandardMarkdownForLocale(locale, channelName, baseURL, headerTitle string, items []NotificationItem, now time.Time) string {
	loc := EffectiveLocale(locale, items)
	var b strings.Builder
	b.WriteString("### ")
	b.WriteString(headerTitle)
	b.WriteString("\n\n")
	if len(items) == 1 {
		b.WriteString(FormatSingleItemMarkdownForLocale(loc, channelName, baseURL, items[0]))
		b.WriteString("\n")
	} else {
		limit := min(len(items), MaxRenderedItems)
		for i := range limit {
			b.WriteString("- ")
			b.WriteString(strings.ReplaceAll(FormatCompactItemMarkdownForLocale(loc, baseURL, items[i]), "\n", " — "))
			b.WriteString("\n")
		}
	}
	b.WriteString("\n> GamePanel Cloud · ")
	b.WriteString(FormatTimestampForLocale(now, loc))
	return b.String()
}

// FormatSingleItemMarkdownForLocale formats one alert or test probe in the requested locale.
func FormatSingleItemMarkdownForLocale(locale, channelName, baseURL string, it NotificationItem) string {
	loc := EffectiveLocale(locale, []NotificationItem{it})
	if !IsEnglish(loc) {
		return formatSingleItemMarkdownZH(channelName, baseURL, it)
	}
	var lines []string
	if it.State == corev1.AlertStateTest {
		lines = append(lines, "**Status**: Connectivity OK")
		if chDesc := testChannelTargetDescForLocale(loc, channelName, baseURL, it); chDesc != "" {
			lines = append(lines, "**Channel**: "+chDesc)
		}
		if it.Summary != "" {
			lines = append(lines, "**Details**: "+it.Summary)
		}
		return strings.Join(lines, "\n")
	}
	lines = append(lines, fmt.Sprintf("**Status**: %s", stateSeverityLabelForLocale(loc, it.State, it.Severity)))
	if target := TargetFullDescForLocale(loc, baseURL, it); target != "" {
		lines = append(lines, fmt.Sprintf("**Target**: %s", target))
	}
	if it.MetricValue != "" {
		lines = append(lines, fmt.Sprintf("**Metric**: **%s**", it.MetricValue))
	}
	if it.Summary != "" {
		lines = append(lines, fmt.Sprintf("**Details**: %s", it.Summary))
	}
	return strings.Join(lines, "\n")
}

// FormatCompactItemMarkdownForLocale formats one concise batch entry in the requested locale.
func FormatCompactItemMarkdownForLocale(locale, baseURL string, it NotificationItem) string {
	loc := EffectiveLocale(locale, []NotificationItem{it})
	targetText := TargetShortDescForLocale(loc, it)
	if link := ItemDeepLinkURL(baseURL, it); link != "" {
		targetText = fmt.Sprintf("[%s](%s)", targetText, link)
	}
	head := fmt.Sprintf("**[%s]** %s · %s", StateShortLabelForLocale(loc, it.State), targetText, it.RuleTitle)
	if it.MetricValue != "" {
		if IsEnglish(loc) {
			return fmt.Sprintf("%s\nMetric: **%s** | %s", head, it.MetricValue, it.Summary)
		}
		return fmt.Sprintf("%s\n指标：**%s** ｜ %s", head, it.MetricValue, it.Summary)
	}
	return fmt.Sprintf("%s\n%s", head, it.Summary)
}

// BuildPlainTextForLocale builds a concise localized plain-text summary for Slack/Discord/webhooks.
func BuildPlainTextForLocale(locale, title, message string, items []NotificationItem) string {
	loc := EffectiveLocale(locale, items)
	if len(items) > 1 {
		_, header := CardHeaderStyleAndTitleForLocale(loc, "", items)
		lines := make([]string, 0, min(len(items), MaxRenderedItems)+1)
		lines = append(lines, header)
		for i := range min(len(items), MaxRenderedItems) {
			it := items[i]
			lines = append(lines, fmt.Sprintf("- [%s] %s · %s (%s)",
				StateShortLabelForLocale(loc, it.State), TargetShortDescForLocale(loc, it), it.RuleTitle, it.MetricValue))
		}
		return strings.Join(lines, "\n")
	}
	cleanTitle := CleanSingleBracketTitle(title)
	if len(items) == 1 && cleanTitle == "" {
		cleanTitle = FormatSingleItemTitleForLocale(loc, items[0])
	}
	cleanMsg := strings.TrimSpace(message)
	if cleanMsg == "" && len(items) == 1 {
		cleanMsg = FormatSingleItemMessageForLocale(loc, items[0])
	}
	if cleanMsg == "" {
		return cleanTitle
	}
	return cleanTitle + "\n" + cleanMsg
}

// FormatSingleItemTitleForLocale formats a compact localized subject line for one alert item.
func FormatSingleItemTitleForLocale(locale string, it NotificationItem) string {
	loc := EffectiveLocale(locale, []NotificationItem{it})
	if it.State == corev1.AlertStateTest {
		return it.RuleTitle
	}
	tag := StateShortLabelForLocale(loc, it.State)
	if IsEnglish(loc) {
		if it.TargetKind == "nodes" {
			return fmt.Sprintf("[%s] Node %s · %s", tag, it.TargetName, it.RuleTitle)
		}
		if it.Tenant != "" {
			return fmt.Sprintf("[%s] Workspace %s · Server %s · %s", tag, it.Tenant, it.TargetName, it.RuleTitle)
		}
		return fmt.Sprintf("[%s] %s · %s", tag, it.TargetName, it.RuleTitle)
	}
	if it.TargetKind == "nodes" {
		return fmt.Sprintf("[%s] 计算节点 %s · %s", tag, it.TargetName, it.RuleTitle)
	}
	if it.Tenant != "" {
		return fmt.Sprintf("[%s] 工作区 %s · 服务器 %s · %s", tag, it.Tenant, it.TargetName, it.RuleTitle)
	}
	return fmt.Sprintf("[%s] %s · %s", tag, it.TargetName, it.RuleTitle)
}

// FormatSingleItemMessageForLocale formats the concise localized detail text for one alert item.
func FormatSingleItemMessageForLocale(locale string, it NotificationItem) string {
	if it.MetricValue == "" || it.State == corev1.AlertStateTest {
		return it.Summary
	}
	if IsEnglish(EffectiveLocale(locale, []NotificationItem{it})) {
		return fmt.Sprintf("Current metric %s — %s", it.MetricValue, it.Summary)
	}
	return fmt.Sprintf("当前指标 %s — %s", it.MetricValue, it.Summary)
}

// StateShortLabelForLocale maps an alert state constant to a localized status tag.
func StateShortLabelForLocale(locale, state string) string {
	if IsEnglish(locale) {
		switch state {
		case corev1.AlertStateResolved:
			return "Resolved"
		case corev1.AlertStateTest:
			return "Test"
		default:
			return "Firing"
		}
	}
	switch state {
	case corev1.AlertStateResolved:
		return "已恢复"
	case corev1.AlertStateTest:
		return "通道测试"
	default:
		return "告警触发"
	}
}

// TargetShortDescForLocale returns a short localized description of an item's target resource.
func TargetShortDescForLocale(locale string, it NotificationItem) string {
	if IsEnglish(EffectiveLocale(locale, []NotificationItem{it})) {
		if it.TargetKind == "nodes" && it.TargetName != "" {
			return "Node " + it.TargetName
		}
		if it.TargetKind == "instances" && it.TargetName != "" {
			return "Server " + it.TargetName
		}
		if it.TargetName != "" {
			return it.TargetName
		}
		return it.RuleTitle
	}
	if it.TargetKind == "nodes" && it.TargetName != "" {
		return "节点 " + it.TargetName
	}
	if it.TargetKind == "instances" && it.TargetName != "" {
		return "服务器 " + it.TargetName
	}
	if it.TargetName != "" {
		return it.TargetName
	}
	return it.RuleTitle
}

// TargetFullDescForLocale returns a localized Markdown target path including optional deep links.
func TargetFullDescForLocale(locale, baseURL string, it NotificationItem) string {
	if !IsEnglish(EffectiveLocale(locale, []NotificationItem{it})) {
		return targetFullDescZH(baseURL, it)
	}
	link := ItemDeepLinkURL(baseURL, it)
	if it.TargetKind == "nodes" {
		if link != "" {
			return fmt.Sprintf("Platform Cluster / [Node %s](%s)", it.TargetName, link)
		}
		return fmt.Sprintf("Platform Cluster / Node **%s**", it.TargetName)
	}
	if it.TargetKind == "instances" && it.Tenant != "" {
		if link != "" {
			return fmt.Sprintf("Workspace **%s** / [Server %s](%s)", it.Tenant, it.TargetName, link)
		}
		return fmt.Sprintf("Workspace **%s** / Server **%s**", it.Tenant, it.TargetName)
	}
	if it.Tenant != "" {
		return fmt.Sprintf("Workspace **%s**", it.Tenant)
	}
	return it.TargetName
}

func testChannelTargetDescForLocale(locale, channelName, baseURL string, it NotificationItem) string {
	scope := TargetFullDescForLocale(locale, baseURL, it)
	name := strings.TrimSpace(channelName)
	if name != "" && scope != "" {
		if IsEnglish(locale) {
			return fmt.Sprintf("**%s** (%s)", name, scope)
		}
		return fmt.Sprintf("**%s**（%s）", name, scope)
	}
	if name != "" {
		return fmt.Sprintf("**%s**", name)
	}
	return scope
}

func batchScopeLabelForLocale(locale string, items []NotificationItem) string {
	en := IsEnglish(locale)
	for _, it := range items {
		if it.Scope == corev1.AlertScopePlatform {
			if en {
				return "Platform Cluster"
			}
			return "平台集群"
		}
		if it.Tenant != "" {
			if en {
				return fmt.Sprintf("Workspace %s", it.Tenant)
			}
			return fmt.Sprintf("工作区 %s", it.Tenant)
		}
	}
	return "GamePanel"
}

func stateSeverityLabelForLocale(locale, state, severity string) string {
	if !IsEnglish(locale) {
		return stateSeverityLabelZH(state, severity)
	}
	switch state {
	case corev1.AlertStateResolved:
		return "Resolved"
	case corev1.AlertStateTest:
		return "Connectivity Test"
	default:
		if severity == corev1.AlertSeverityCritical {
			return "Critical (Firing)"
		}
		return "Warning (Firing)"
	}
}
