package alert

import (
	"encoding/json"
	"strings"
	"testing"
	"time"

	corev1 "github.com/smartcat999/game-panel-cloud/pkg/apis/core/v1"
	"github.com/smartcat999/game-panel-cloud/pkg/infra/mail"
	"github.com/smartcat999/game-panel-cloud/pkg/models/core/alert/driver"
	"github.com/smartcat999/game-panel-cloud/pkg/models/core/alert/providers/dingtalk"
	"github.com/smartcat999/game-panel-cloud/pkg/models/core/alert/providers/feishu"
)

func TestDefaultAlertRulesForLocaleEN(t *testing.T) {
	rules := DefaultAlertRulesForLocale(mail.LocaleEN)
	if len(rules) == 0 {
		t.Fatal("expected non-empty default rules")
	}
	for _, r := range rules {
		if strings.ContainsAny(r.Title+r.Description, "服务器内存磁盘节点告警") {
			t.Fatalf("expected English rule %s, got title=%q desc=%q", r.ID, r.Title, r.Description)
		}
	}
	custom := corev1.AlertRule{ID: "rule-mem-85", Title: "My Custom Rule", Description: "Custom desc"}
	localized := LocalizeAlertRule(custom, mail.LocaleEN)
	if localized.Title != "My Custom Rule" || localized.Description != "Custom desc" {
		t.Fatalf("custom user-edited rule must not be overwritten: %+v", localized)
	}
}

func TestAlertEventAndNotificationFormattingEN(t *testing.T) {
	now := time.Date(2026, 12, 30, 8, 0, 0, 0, time.UTC)
	ev := localizeAlertEvent(alertEvent{
		AlertKey: "inst:demo/mc-01:rule-mem-85", Scope: corev1.AlertScopeTenant, Tenant: "demo",
		TargetKind: "instances", TargetName: "mc-01", RuleID: "rule-mem-85",
		RuleTitle: "服务器内存使用率预警", Severity: corev1.AlertSeverityWarning,
		State: corev1.AlertStateFiring, MetricValue: "92% (阈值 >= 85%)",
		Summary:    "当运行中游戏服务器内存使用率持续达到或超过配额上限的 85% 时触发预警。",
		OccurredAt: now,
	}, mail.LocaleEN)

	item := toNotificationItem(ev)
	if item.Locale != mail.LocaleEN || item.RuleTitle != "Server Memory Usage High" || !strings.Contains(item.MetricValue, "threshold >= 85%") {
		t.Fatalf("unexpected localized item: %+v", item)
	}

	card := feishu.BuildCardPayloadForLocale(mail.LocaleEN, "Ops", "https://cloud.gamepanel.site", []driver.NotificationItem{item}, now, "123", "")
	rawCard, _ := json.Marshal(card)
	sCard := string(rawCard)
	if !strings.Contains(sCard, "Warning Alert · Server Memory Usage High") || !strings.Contains(sCard, "Open Server Console") || !strings.Contains(sCard, "UTC") {
		t.Fatalf("expected English Feishu card payload, got: %s", sCard)
	}

	dt := dingtalk.BuildMarkdownPayloadForLocale(mail.LocaleEN, "Ops", "https://cloud.gamepanel.site", []driver.NotificationItem{item}, now)
	rawDT, _ := json.Marshal(dt)
	if !strings.Contains(string(rawDT), "**Status**: Warning (Firing)") || !strings.Contains(string(rawDT), "Workspace **demo**") {
		t.Fatalf("expected English DingTalk payload, got: %s", string(rawDT))
	}

	plain := driver.BuildPlainTextForLocale(mail.LocaleEN, "", "", []driver.NotificationItem{item})
	if !strings.Contains(plain, "[Firing] Workspace demo · Server mc-01 · Server Memory Usage High") {
		t.Fatalf("expected English plain text, got: %s", plain)
	}
}
