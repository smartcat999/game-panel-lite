// Package manifests embeds the canonical built-in game application YAML manifests
// so both Cloud and Desktop can share a single source of truth for game config schemas.
package manifests

import "embed"

// FS holds all built-in game manifest YAML files.
//
//go:embed *.yaml
var FS embed.FS
