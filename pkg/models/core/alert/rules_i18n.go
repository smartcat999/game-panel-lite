package alert

import (
	"context"
	"strings"

	corev1 "github.com/smartcat999/game-panel-cloud/pkg/apis/core/v1"
	"github.com/smartcat999/game-panel-cloud/pkg/infra/mail"
	"github.com/smartcat999/game-panel-cloud/pkg/models/core/alert/driver"
)

type ruleLocalizedCopy struct {
	zhTitle, zhDesc string
	enTitle, enDesc string
}

var builtinRuleI18n = map[string]ruleLocalizedCopy{
	"rule-mem-85": {
		zhTitle: "服务器内存使用率预警",
		zhDesc:  "当运行中游戏服务器内存使用率持续达到或超过配额上限的 85% 时触发预警。",
		enTitle: "Server Memory Usage High",
		enDesc:  "Triggers when a running game server's memory usage stays at or above 85% of its quota.",
	},
	"rule-disk-85": {
		zhTitle: "服务器磁盘空间告警",
		zhDesc:  "当服务器工作目录磁盘占用持续达到或超过存储配额的 85% 时提醒清理或扩容。",
		enTitle: "Server Disk Space Low",
		enDesc:  "Triggers when a server workspace disk usage stays at or above 85% of its storage quota.",
	},
	"rule-cpu-90": {
		zhTitle: "服务器 CPU 持续满载预警",
		zhDesc:  "当运行中游戏服务器 CPU 占用率持续达到或超过配额上限的 90% 时触发预警。",
		enTitle: "Server CPU Saturation",
		enDesc:  "Triggers when a running game server's CPU usage stays at or above 90% of its quota.",
	},
	"rule-tps-low": {
		zhTitle: "游戏服务端 TPS 低帧卡顿预警",
		zhDesc:  "当运行中游戏服务器实时服务端 TPS 持续跌至或低于 15 TPS 时触发卡顿掉帧预警。",
		enTitle: "Low Game Server TPS",
		enDesc:  "Triggers when a running game server's live TPS stays at or below 15 TPS.",
	},
	"rule-players-90": {
		zhTitle: "游戏在线玩家接近满服提醒",
		zhDesc:  "当运行中游戏服务器在线玩家人数持续达到或超过最大人数上限的 90% 时触发提醒。",
		enTitle: "Server Near Player Capacity",
		enDesc:  "Triggers when online player count stays at or above 90% of maximum capacity.",
	},
	"rule-oom-killed": {
		zhTitle: "容器 OOMKilled 异常退出检测",
		zhDesc:  "实时监听容器 ExitCode 137 (OOMKilled) 或进程非零崩溃退出并记录恢复事件。",
		enTitle: "Container OOMKilled / Crash Exit",
		enDesc:  "Detects container ExitCode 137 (OOMKilled) or non-zero crashes and records recovery.",
	},
	"rule-node-heartbeat": {
		zhTitle: "计算节点心跳失联巡检",
		zhDesc:  "周期性检测宿主机节点心跳，超过设定秒数未上报自动标记为 NotReady。",
		enTitle: "Compute Node Heartbeat Lost",
		enDesc:  "Marks a compute node NotReady when heartbeats stop arriving beyond the threshold.",
	},
	"rule-gateway-offline": {
		zhTitle: "边缘转发网关离线巡检",
		zhDesc:  "检测绑定计算节点或实例映射的 Envoy 边缘转发网关是否离线或同步异常。",
		enTitle: "Edge Gateway Offline",
		enDesc:  "Detects offline or out-of-sync Envoy edge gateways referenced by nodes or exposures.",
	},
	"rule-node-mem-85": {
		zhTitle: "计算节点内存占用过高告警",
		zhDesc:  "当计算节点宿主机物理内存使用率持续达到或超过 85% 时触发平台级预警。",
		enTitle: "Node Memory Usage High",
		enDesc:  "Triggers a platform warning when host memory usage stays at or above 85%.",
	},
	"rule-node-disk-85": {
		zhTitle: "计算节点磁盘占用过高告警",
		zhDesc:  "当计算节点宿主机工作分区磁盘占用持续达到或超过 85% 时触发平台级预警。",
		enTitle: "Node Disk Usage High",
		enDesc:  "Triggers a platform warning when host workspace disk usage stays at or above 85%.",
	},
	"rule-inst-unknown": {
		zhTitle: "服务器所在节点失联检测",
		zhDesc:  "当服务器绑定的计算节点进入 NotReady 状态时，将该节点上的运行服务器置为 Unknown。",
		enTitle: "Server Host Node Unreachable",
		enDesc:  "Marks running servers Unknown when their bound compute node becomes NotReady.",
	},
	"rule-alertmanager-sync": {
		zhTitle: "Prometheus Alertmanager 外部联动",
		zhDesc:  "自动聚合并同步外部 Alertmanager (/api/v2/alerts) 中处于 active 状态的告警。",
		enTitle: "Prometheus Alertmanager Sync",
		enDesc:  "Aggregates and syncs active alerts from external Alertmanager (/api/v2/alerts).",
	},
}

// LocalizeAlertRule returns a copy of r with built-in Chinese defaults localized for locale.
// Custom user-edited titles or descriptions are preserved verbatim.
func LocalizeAlertRule(r corev1.AlertRule, locale string) corev1.AlertRule {
	if !driver.IsEnglish(locale) {
		return r
	}
	entry, ok := builtinRuleI18n[strings.TrimSpace(r.ID)]
	if !ok {
		return r
	}
	if strings.TrimSpace(r.Title) == "" || strings.TrimSpace(r.Title) == entry.zhTitle {
		r.Title = entry.enTitle
	}
	if strings.TrimSpace(r.Description) == "" || strings.TrimSpace(r.Description) == entry.zhDesc {
		r.Description = entry.enDesc
	}
	return r
}

// DefaultAlertRulesForLocale returns the built-in monitoring rules localized for locale.
func DefaultAlertRulesForLocale(locale string) []corev1.AlertRule {
	base := DefaultAlertRules()
	if !driver.IsEnglish(locale) {
		return base
	}
	for i := range base {
		base[i] = LocalizeAlertRule(base[i], locale)
	}
	return base
}

// LocalizeAlertRulesForContext localizes built-in alert rules according to request context locale.
func LocalizeAlertRulesForContext(ctx context.Context, rules []corev1.AlertRule) []corev1.AlertRule {
	locale := mail.LocaleFromContext(ctx)
	if !driver.IsEnglish(locale) {
		return rules
	}
	out := make([]corev1.AlertRule, len(rules))
	for i, r := range rules {
		out[i] = LocalizeAlertRule(r, locale)
	}
	return out
}

func resolveTenantAlertLocale(ctx context.Context, t *corev1.Tenant) string {
	if t != nil && strings.TrimSpace(t.Spec.Locale) != "" {
		return driver.NormalizeLocale(t.Spec.Locale)
	}
	if ctx != nil {
		return mail.LocaleFromContext(ctx)
	}
	return mail.LocaleZH
}

func localizeAlertEvent(ev alertEvent, locale string) alertEvent {
	loc := driver.NormalizeLocale(locale)
	ev.Locale = loc
	if !driver.IsEnglish(loc) {
		return ev
	}
	ev.RuleTitle = localizeAlertEventTitleEN(ev.RuleID, ev.RuleTitle, ev.TargetName, ev.State)
	ev.MetricValue = localizeMetricValueEN(ev.MetricValue)
	ev.Summary = localizeAlertEventSummaryEN(ev.RuleID, ev.Summary, ev.State)
	if ev.TargetName == "平台全局" {
		ev.TargetName = "Platform Global"
	}
	return ev
}

func localizeAlertEventTitleEN(ruleID, title, targetName, state string) string {
	trimmed := strings.TrimSpace(title)
	if state == corev1.AlertStateTest {
		if strings.HasPrefix(trimmed, "工作区「") && targetName != "" {
			return "Workspace \"" + targetName + "\" Alert Channel Test"
		}
		if trimmed == "平台集群全局告警通道测试" {
			return "Platform Cluster Alert Channel Test"
		}
	}
	if entry, ok := builtinRuleI18n[strings.TrimSpace(ruleID)]; ok && (trimmed == "" || trimmed == entry.zhTitle) {
		return entry.enTitle
	}
	switch trimmed {
	case "服务器运行状态异常":
		return "Server Status Unhealthy"
	case "服务器运行状态恢复":
		return "Server Status Recovered"
	case "计算节点心跳失联":
		return "Compute Node Heartbeat Lost"
	case "计算节点心跳恢复":
		return "Compute Node Heartbeat Recovered"
	case "计算节点时钟同步检测":
		return "Compute Node Clock Sync"
	default:
		return title
	}
}

func localizeMetricValueEN(val string) string {
	if val == "连通性正常" {
		return "Connectivity OK"
	}
	out := strings.ReplaceAll(val, "阈值 >=", "threshold >=")
	out = strings.ReplaceAll(out, "阈值 <=", "threshold <=")
	out = strings.ReplaceAll(out, "阈值 <", "threshold <")
	out = strings.ReplaceAll(out, " 人 (", " players (")
	return out
}

func localizeAlertEventSummaryEN(ruleID, summary, state string) string {
	trimmed := strings.TrimSpace(summary)
	if entry, ok := builtinRuleI18n[strings.TrimSpace(ruleID)]; ok && trimmed == entry.zhDesc {
		return entry.enDesc
	}
	if state == corev1.AlertStateTest {
		if strings.Contains(trimmed, "工作区的测试告警通知") {
			return "This is a test alert notification from your GamePanel Cloud workspace confirming that the alert channel is configured properly."
		}
		if strings.Contains(trimmed, "平台管理后台的测试告警通知") {
			return "This is a test alert notification from GamePanel Cloud Platform Admin confirming that the cluster alert channel is configured properly."
		}
	}
	return localizeStaticSummaryEN(trimmed)
}

func localizeStaticSummaryEN(s string) string {
	switch s {
	case "服务器已恢复正常运行状态。":
		return "Server has returned to healthy running state."
	case "服务器运行状态异常，请检查控制台日志与资源使用情况。":
		return "Server is unhealthy. Check console logs and resource usage."
	case "宿主机心跳超时未上报，请检查节点网络连通性与 node-agent 服务状态。":
		return "Host heartbeat timed out. Check node connectivity and the node-agent service."
	case "宿主机节点心跳已恢复正常上报，节点重回 Ready 就绪状态。":
		return "Host heartbeat resumed and the compute node is Ready again."
	case "宿主机节点与控制面时钟偏差超过 30 秒，请执行 timedatectl set-ntp true 同步时钟。":
		return "Node clock skew exceeds 30s relative to the control plane. Run `timedatectl set-ntp true` to sync."
	case "宿主机节点与控制面时钟已恢复同步（偏差 <= 30s）。":
		return "Node clock is back in sync with the control plane (skew <= 30s)."
	}
	return localizeDynamicRecoveryEN(s)
}

func localizeDynamicRecoveryEN(s string) string {
	if strings.HasPrefix(s, "服务器") && strings.Contains(s, "已平稳回落至安全范围") {
		out := strings.Replace(s, "服务器内存使用率已平稳回落至安全范围（当前 ", "Server memory usage returned to normal (current ", 1)
		out = strings.Replace(out, "服务器磁盘占用率已平稳回落至安全范围（当前 ", "Server disk usage returned to normal (current ", 1)
		out = strings.Replace(out, "服务器CPU 使用率已平稳回落至安全范围（当前 ", "Server CPU usage returned to normal (current ", 1)
		return strings.TrimSuffix(out, "）。") + ")."
	}
	if strings.HasPrefix(s, "在线玩家人数已回落至 ") {
		out := strings.TrimPrefix(s, "在线玩家人数已回落至 ")
		out = strings.Replace(out, " 人（", " players (", 1)
		return "Online players returned to " + strings.TrimSuffix(out, "）。") + ")."
	}
	if strings.HasPrefix(s, "服务端 TPS 已稳定恢复至 ") {
		out := strings.TrimPrefix(s, "服务端 TPS 已稳定恢复至 ")
		return "Server TPS recovered to " + strings.TrimSuffix(out, "。") + "."
	}
	return s
}
