#!/usr/bin/env bash
# Copyright 2026 The GamePanel Cloud Authors.
# Synchronizes the single-source VERSION across Cloud, Lite, and Desktop manifests/binaries.
# Usage: ./hack/bump-version.sh <semver>   (e.g. ./hack/bump-version.sh 2.3.22)

set -o errexit
set -o nounset
set -o pipefail

if [[ $# -ne 1 ]]; then
  echo "usage: $0 <semver>" >&2
  exit 1
fi

VER="$1"
if [[ ! "${VER}" =~ ^[0-9]+\.[0-9]+\.[0-9]+([.-][0-9A-Za-z.-]+)?$ ]]; then
  echo "[bump-version] invalid semver: ${VER}" >&2
  exit 1
fi

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd -P)"
cd "${ROOT_DIR}"

printf '%s\n' "${VER}" > VERSION

python3 - "${VER}" << 'PY'
import re, sys

ver = sys.argv[1]
edits = [
    ("pkg/config/config.go", r'(var DefaultAppVersion = ")[^"]+(")', rf'\g<1>{ver}\g<2>'),
    ("build/gamepanel-lite/Dockerfile", r'(ARG APP_VERSION=)[^\s]+', rf'\g<1>{ver}'),
    ("desktop/cmd/desktop/diagnostics.go", r'(appVersion\s*=\s*")[^"]+(")', rf'\g<1>{ver}\g<2>'),
    ("desktop/mygo.json", r'("version"\s*:\s*")[^"]+(")', rf'\g<1>{ver}\g<2>'),
    ("desktop/frontend/package.json", r'("version"\s*:\s*")[^"]+(")', rf'\g<1>{ver}\g<2>'),
]

for path, pattern, repl in edits:
    with open(path, encoding="utf-8") as fh:
        raw = fh.read()
    updated, count = re.subn(pattern, repl, raw, count=1)
    if count != 1:
        raise SystemExit(f"[bump-version] failed to update {path} (matches={count})")
    with open(path, "w", encoding="utf-8") as fh:
        fh.write(updated)
    print(f"[bump-version] updated {path} -> {ver}")
PY
