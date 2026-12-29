#!/usr/bin/env bash
# Copyright 2026 The GamePanel Cloud Authors.
# Single-source exporter: generates a clean Apache-2.0 GamePanel Lite source tree from
# game-panel-cloud using deploy/lite/export-manifest.yaml, verifies build & unit tests
# inside an isolated temporary directory, and optionally pushes to smartcat999/game-panel-lite.
#
# Usage:
#   bash hack/sync-lite.sh                                          # dry-run + verify
#   bash hack/sync-lite.sh --output /tmp/game-panel-lite            # keep exported tree
#   bash hack/sync-lite.sh --push <git-url> --branch main [--tag v2.2.0]

set -o errexit
set -o nounset
set -o pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd -P)"
MANIFEST="${ROOT_DIR}/deploy/lite/export-manifest.yaml"
PUSH_URL=""
PUSH_BRANCH="main"
PUSH_TAG=""
OUTPUT_DIR=""
KEEP_OUTPUT=0

while [[ $# -gt 0 ]]; do
  case "$1" in
    --dry-run) shift ;;
    --output) OUTPUT_DIR="$2"; KEEP_OUTPUT=1; shift 2 ;;
    --push) PUSH_URL="$2"; shift 2 ;;
    --branch) PUSH_BRANCH="$2"; shift 2 ;;
    --tag) PUSH_TAG="$2"; shift 2 ;;
    *) echo "Unknown flag: $1" >&2; exit 2 ;;
  esac
done

if [[ -z "${OUTPUT_DIR}" ]]; then
  OUTPUT_DIR="$(mktemp -d "${TMPDIR:-/tmp}/gamepanel-lite-export.XXXXXX")"
  trap 'if [[ "${KEEP_OUTPUT}" == "0" ]]; then rm -rf "${OUTPUT_DIR}"; fi' EXIT
else
  rm -rf "${OUTPUT_DIR}"
  mkdir -p "${OUTPUT_DIR}"
fi

cd "${ROOT_DIR}"
SOURCE_SHA="$(git rev-parse --short HEAD)"
echo "==> Exporting GamePanel Lite from ${SOURCE_SHA} into ${OUTPUT_DIR}..."

# Parse exclude_paths and exclude_globs from export-manifest.yaml
EXCLUDES=()
while IFS= read -r item; do
  [[ -n "${item}" ]] && EXCLUDES+=("${item}")
done < <(awk '
  /^exclude_paths:/ { mode="p"; next }
  /^exclude_globs:/ { mode="g"; next }
  /^[a-z_]+:/       { mode=""; next }
  mode != "" && /^[[:space:]]*-[[:space:]]+/ {
    val=$0
    sub(/^[[:space:]]*-[[:space:]]+/, "", val)
    gsub(/^"|"$/, "", val)
    print val
  }
' "${MANIFEST}")

# Export tracked files via git archive so untracked scratch/local files never leak.
git archive --format=tar HEAD | tar -x -C "${OUTPUT_DIR}"

# Remove excluded paths and globs.
for ex in "${EXCLUDES[@]}"; do
  if [[ "${ex}" == *"*"* ]]; then
    find "${OUTPUT_DIR}" -path "${OUTPUT_DIR}/${ex}" -o -name "${ex}" | while IFS= read -r hit; do
      rm -rf "${hit}"
    done
  else
    rm -rf "${OUTPUT_DIR:?}/${ex}"
  fi
done

# Apply Lite root mappings and shared Postgres test fixture.
cp "${ROOT_DIR}/deploy/lite/README.md" "${OUTPUT_DIR}/README.md"
if [[ -f "${ROOT_DIR}/deploy/lite/README_ZH.md" ]]; then
  cp "${ROOT_DIR}/deploy/lite/README_ZH.md" "${OUTPUT_DIR}/README_ZH.md"
fi
mkdir -p "${OUTPUT_DIR}/assets"
cp "${ROOT_DIR}/deploy/lite/assets/"* "${OUTPUT_DIR}/assets/"
cp "${ROOT_DIR}/deploy/lite/docker-compose.yaml" "${OUTPUT_DIR}/docker-compose.yaml"
cp "${ROOT_DIR}/deploy/lite/.env.example" "${OUTPUT_DIR}/.env.example"
cp "${ROOT_DIR}/deploy/lite/install.sh" "${OUTPUT_DIR}/install.sh"
chmod +x "${OUTPUT_DIR}/install.sh"
mkdir -p "${OUTPUT_DIR}/.github/workflows" "${OUTPUT_DIR}/tests/testpg"
cp "${ROOT_DIR}/deploy/lite/ci.yml" "${OUTPUT_DIR}/.github/workflows/ci.yml"
cp "${ROOT_DIR}/deploy/lite/release-lite.yml" "${OUTPUT_DIR}/.github/workflows/release-lite.yml"
cp "${ROOT_DIR}/tests/testpg/fixture.go" "${OUTPUT_DIR}/tests/testpg/fixture.go"

# Anti-leak check: verify none of the excluded commercial directories exist.
for forbidden in desktop miniprogram pkg/relay pkg/models/core/metering pkg/models/core/subscription pkg/models/core/gateway; do
  if [[ -e "${OUTPUT_DIR}/${forbidden}" ]]; then
    echo "[sync-lite] ERROR: forbidden path still present in export: ${forbidden}" >&2
    exit 1
  fi
done

echo "==> Running clean-room verification inside ${OUTPUT_DIR}..."
(
  cd "${OUTPUT_DIR}"
  go build -tags lite -o /dev/null ./cmd/gamepanel-lite
  go test -tags lite -count=1 \
    ./pkg/config/... \
    ./pkg/infra/cache/... \
    ./pkg/infra/mq/... \
    ./pkg/infra/prometheus/... \
    ./pkg/models/core/setting/... \
    ./pkg/apiserver -run 'TestCapabilities|TestSecret|TestObservability|TestMemoryCache|TestEmbeddedNATS|TestLocalStore|TestLiteConfig'
)

FILE_COUNT="$(find "${OUTPUT_DIR}" -type f | wc -l | tr -d ' ')"
echo "==> Clean-room Lite export verified (${FILE_COUNT} files, source ${SOURCE_SHA})."

if [[ -n "${PUSH_URL}" ]]; then
  echo "==> Pushing verified Lite tree to ${PUSH_URL} (${PUSH_BRANCH})..."
  STAGE_DIR="$(mktemp -d "${TMPDIR:-/tmp}/gamepanel-lite-push.XXXXXX")"
  trap 'rm -rf "${STAGE_DIR}"; if [[ "${KEEP_OUTPUT}" == "0" ]]; then rm -rf "${OUTPUT_DIR}"; fi' EXIT
  git clone --depth 1 --branch "${PUSH_BRANCH}" "${PUSH_URL}" "${STAGE_DIR}"
  find "${STAGE_DIR}" -mindepth 1 -maxdepth 1 ! -name '.git' -exec rm -rf {} +
  (cd "${OUTPUT_DIR}" && tar -cf - .) | (cd "${STAGE_DIR}" && tar -xf -)
  (
    cd "${STAGE_DIR}"
    git add -A
    if git diff --cached --quiet; then
      echo "==> No changes to push."
    else
      git commit -m "chore(sync): sync GamePanel Lite from game-panel-cloud@${SOURCE_SHA}"
      git push origin "${PUSH_BRANCH}"
    fi
    if [[ -n "${PUSH_TAG}" ]]; then
      git tag -f "${PUSH_TAG}"
      git push origin "${PUSH_TAG}"
    fi
  )
fi
