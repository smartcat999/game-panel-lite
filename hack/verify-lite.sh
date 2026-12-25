#!/usr/bin/env bash
# Copyright 2026 The GamePanel Cloud Authors.
# Verifies that the single-host Lite binary builds cleanly with `-tags lite` and pulls
# zero Cloud-only commercial packages into its dependency graph.

set -o errexit
set -o nounset
set -o pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd -P)"
cd "${ROOT_DIR}"

echo "[verify-lite] building ./cmd/gamepanel-lite with -tags lite..."
go build -tags lite -o /dev/null ./cmd/gamepanel-lite

echo "[verify-lite] auditing dependency graph for Cloud-only package leaks..."
leaks=$(go list -tags lite -deps ./cmd/gamepanel-lite \
  | grep -E 'pkg/(kapis|controller|models|repo)/(core|iam)/(v1/)?(gateway|exposure|metering|subscription|resourceplan|redeemcode|prewarmjob|edgenode|lobbyroom|relaylease|deviceauth|friend)' \
  || true)

if [[ -n "${leaks}" ]]; then
  echo "[verify-lite] ERROR: Cloud-only packages leaked into -tags lite build:" >&2
  printf '%s\n' "${leaks}" >&2
  exit 1
fi

echo "[verify-lite] OK (zero Cloud-only package leaks)."
