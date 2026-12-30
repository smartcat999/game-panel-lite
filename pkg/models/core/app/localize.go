package app

import (
	"context"
	"io/fs"
	"path"
	"strings"
	"sync"

	"gopkg.in/yaml.v3"

	corev1 "github.com/smartcat999/game-panel-cloud/pkg/apis/core/v1"
	"github.com/smartcat999/game-panel-cloud/pkg/infra/mail"
	"github.com/smartcat999/game-panel-cloud/pkg/models/core/app/locales"
)

// AppLocaleOverlay stores semantic-keyed localized strings for a single built-in App manifest.
type AppLocaleOverlay struct {
	DisplayName           string                         `yaml:"displayName,omitempty"`
	Tagline               string                         `yaml:"tagline,omitempty"`
	Summary               string                         `yaml:"summary,omitempty"`
	AddonLabel            string                         `yaml:"addonLabel,omitempty"`
	AdditionalAddonLabels map[string]string              `yaml:"additionalAddonLabels,omitempty"`
	Fields                map[string]FieldLocaleOverlay  `yaml:"fields,omitempty"`
	Presets               map[string]PresetLocaleOverlay `yaml:"presets,omitempty"`
	ConsoleActions        map[string]ActionLocaleOverlay `yaml:"consoleActions,omitempty"`
	Metrics               map[string]MetricLocaleOverlay `yaml:"metrics,omitempty"`
}

type FieldLocaleOverlay struct {
	Label   string            `yaml:"label,omitempty"`
	Group   string            `yaml:"group,omitempty"`
	Help    string            `yaml:"help,omitempty"`
	Options map[string]string `yaml:"options,omitempty"`
}

type PresetLocaleOverlay struct {
	Name        string `yaml:"name,omitempty"`
	Description string `yaml:"description,omitempty"`
}

type ActionParamLocaleOverlay struct {
	Label   string            `yaml:"label,omitempty"`
	Options map[string]string `yaml:"options,omitempty"`
}

type ActionLocaleOverlay struct {
	Title  string                              `yaml:"title,omitempty"`
	Group  string                              `yaml:"group,omitempty"`
	Params map[string]ActionParamLocaleOverlay `yaml:"params,omitempty"`
}

type MetricLocaleOverlay struct {
	Label string `yaml:"label,omitempty"`
	Unit  string `yaml:"unit,omitempty"`
}

var (
	localeCacheOnce sync.Once
	enOverlays      map[string]*AppLocaleOverlay
)

func loadEnglishOverlays() map[string]*AppLocaleOverlay {
	localeCacheOnce.Do(func() {
		enOverlays = map[string]*AppLocaleOverlay{}
		entries, err := fs.ReadDir(locales.FS, "en")
		if err != nil {
			return
		}
		for _, entry := range entries {
			if entry.IsDir() || !strings.HasSuffix(entry.Name(), ".yaml") {
				continue
			}
			raw, readErr := locales.FS.ReadFile(path.Join("en", entry.Name()))
			if readErr != nil {
				continue
			}
			var ov AppLocaleOverlay
			if yaml.Unmarshal(raw, &ov) == nil {
				name := strings.TrimSuffix(entry.Name(), ".yaml")
				enOverlays[name] = &ov
			}
		}
	})
	return enOverlays
}

// LocalizeApp returns a shallow-cloned App overlaid with localized UI strings for the request context locale.
func LocalizeApp(ctx context.Context, in *corev1.App) *corev1.App {
	return LocalizeAppForLocale(in, mail.LocaleFromContext(ctx))
}

// LocalizeAppForLocale returns in unchanged for Chinese or unknown apps, or an immutable localized copy for English.
func LocalizeAppForLocale(in *corev1.App, locale string) *corev1.App {
	if in == nil || locale != mail.LocaleEN {
		return in
	}
	ov := loadEnglishOverlays()[strings.TrimSpace(in.Metadata.Name)]
	if ov == nil {
		return in
	}
	cp := *in
	if ov.DisplayName != "" {
		cp.DisplayName = ov.DisplayName
	}
	if ov.Tagline != "" {
		cp.Tagline = ov.Tagline
	}
	if ov.Summary != "" {
		cp.Summary = ov.Summary
	}
	if cp.AddonBinding != nil && (ov.AddonLabel != "" || len(ov.AdditionalAddonLabels) > 0) {
		cp.AddonBinding = localizeAddonBinding(cp.AddonBinding, ov.AddonLabel, ov.AdditionalAddonLabels)
	}
	cp.ConfigSchema = localizeConfigSchema(in.ConfigSchema, ov.Fields)
	cp.ConfigPresets = localizeConfigPresets(in.ConfigPresets, ov.Presets)
	cp.ConsoleActions = localizeConsoleActions(in.ConsoleActions, ov.ConsoleActions)
	cp.Metrics = localizeMetrics(in.Metrics, ov.Metrics)
	return &cp
}

func localizeAddonBinding(in *corev1.AppAddonBinding, label string, addLabels map[string]string) *corev1.AppAddonBinding {
	ab := *in
	if label != "" {
		ab.Label = label
	}
	if len(in.Additional) > 0 && len(addLabels) > 0 {
		extra := make([]corev1.AppAddonBinding, len(in.Additional))
		for i, sub := range in.Additional {
			if lbl, ok := addLabels[sub.Repository]; ok && lbl != "" {
				sub.Label = lbl
			}
			extra[i] = sub
		}
		ab.Additional = extra
	}
	return &ab
}

func localizeConfigSchema(fields []corev1.AppConfigField, ov map[string]FieldLocaleOverlay) []corev1.AppConfigField {
	if len(fields) == 0 || len(ov) == 0 {
		return fields
	}
	out := make([]corev1.AppConfigField, len(fields))
	for i, f := range fields {
		fo, ok := ov[f.Name]
		if !ok {
			out[i] = f
			continue
		}
		if fo.Label != "" {
			f.Label = fo.Label
		}
		if fo.Group != "" {
			f.Group = fo.Group
		}
		if fo.Help != "" {
			f.Help = fo.Help
		}
		if len(f.Options) > 0 && len(fo.Options) > 0 {
			opts := make([]corev1.AppConfigOption, len(f.Options))
			for j, opt := range f.Options {
				if lbl, has := fo.Options[opt.Value]; has && lbl != "" {
					opt.Label = lbl
				}
				opts[j] = opt
			}
			f.Options = opts
		}
		out[i] = f
	}
	return out
}

func localizeConfigPresets(presets []corev1.AppConfigPreset, ov map[string]PresetLocaleOverlay) []corev1.AppConfigPreset {
	if len(presets) == 0 || len(ov) == 0 {
		return presets
	}
	out := make([]corev1.AppConfigPreset, len(presets))
	for i, p := range presets {
		if po, ok := ov[p.ID]; ok {
			if po.Name != "" {
				p.Name = po.Name
			}
			if po.Description != "" {
				p.Description = po.Description
			}
		}
		out[i] = p
	}
	return out
}

func localizeConsoleActions(actions []corev1.AppConsoleAction, ov map[string]ActionLocaleOverlay) []corev1.AppConsoleAction {
	if len(actions) == 0 || len(ov) == 0 {
		return actions
	}
	out := make([]corev1.AppConsoleAction, len(actions))
	for i, act := range actions {
		ao, ok := ov[act.ID]
		if !ok {
			out[i] = act
			continue
		}
		if ao.Title != "" {
			act.Title = ao.Title
		}
		if ao.Group != "" {
			act.Group = ao.Group
		}
		if len(act.Params) > 0 && len(ao.Params) > 0 {
			act.Params = localizeActionParams(act.Params, ao.Params)
		}
		out[i] = act
	}
	return out
}

func localizeActionParams(params []corev1.AppConsoleParam, ov map[string]ActionParamLocaleOverlay) []corev1.AppConsoleParam {
	out := make([]corev1.AppConsoleParam, len(params))
	for i, p := range params {
		po, ok := ov[p.Name]
		if !ok {
			out[i] = p
			continue
		}
		if po.Label != "" {
			p.Label = po.Label
		}
		if len(p.Options) > 0 && len(po.Options) > 0 {
			opts := make([]corev1.AppConfigOption, len(p.Options))
			for j, opt := range p.Options {
				if lbl, has := po.Options[opt.Value]; has && lbl != "" {
					opt.Label = lbl
				}
				opts[j] = opt
			}
			p.Options = opts
		}
		out[i] = p
	}
	return out
}

func localizeMetrics(metrics []corev1.AppMetricSpec, ov map[string]MetricLocaleOverlay) []corev1.AppMetricSpec {
	if len(metrics) == 0 || len(ov) == 0 {
		return metrics
	}
	out := make([]corev1.AppMetricSpec, len(metrics))
	for i, m := range metrics {
		if mo, ok := ov[m.ID]; ok {
			if mo.Label != "" {
				m.Label = mo.Label
			}
			if mo.Unit != "" {
				m.Unit = mo.Unit
			}
		}
		out[i] = m
	}
	return out
}
