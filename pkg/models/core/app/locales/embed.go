// Package locales embeds co-located multi-language overlay files for built-in game App manifests.
package locales

import "embed"

// FS holds per-locale, per-app overlay YAML files (e.g. en/counter-strike-16.yaml).
//
//go:embed en/*.yaml
var FS embed.FS
