#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
DESKTOP_DIR="$ROOT_DIR/desktop"
RELEASE_DIR="$DESKTOP_DIR/dist/release"
PLATFORMS="${PLATFORMS:-windows/amd64,darwin/arm64}"
MYGO_VERSION="${MYGO_VERSION:-v1.0.0-beta.11}"
GP_CLOUD_URL="${GP_CLOUD_URL:-}"
CLOUD_URL_EMBED_FILE="$DESKTOP_DIR/cmd/desktop/cloud_url_embed.txt"

cleanup() {
  : > "$CLOUD_URL_EMBED_FILE"
}
trap cleanup EXIT

VERSION="$(sed -n 's/^[[:space:]]*appVersion[[:space:]]*=[[:space:]]*"\([^"]*\)".*/\1/p' "$DESKTOP_DIR/cmd/desktop/diagnostics.go" | head -n1)"
VERSION="${VERSION:-2.3.0}"

if [[ -n "$GP_CLOUD_URL" ]]; then
  printf '%s' "$GP_CLOUD_URL" > "$CLOUD_URL_EMBED_FILE"
  echo "==> Building GamePanel Desktop v${VERSION} (${PLATFORMS}) [cloud=${GP_CLOUD_URL}]"
else
  : > "$CLOUD_URL_EMBED_FILE"
  echo "==> Building GamePanel Desktop v${VERSION} (${PLATFORMS})"
fi
mkdir -p "$RELEASE_DIR"

BUILD_FLAGS=(-platform "$PLATFORMS")
if ! command -v makensis >/dev/null 2>&1; then
  echo "    makensis not found in PATH: skipping Windows NSIS installer (.exe portable still built)"
  BUILD_FLAGS+=(-skip-installer)
fi

(
  cd "$DESKTOP_DIR"
  go run "github.com/egoist/mygo/cmd/mygo@${MYGO_VERSION}" build "${BUILD_FLAGS[@]}"
)

rm -f "$RELEASE_DIR"/*

if [[ -f "$DESKTOP_DIR/dist/windows-amd64/GamePanel Desktop.exe" ]]; then
  cp "$DESKTOP_DIR/dist/windows-amd64/GamePanel Desktop.exe" \
     "$RELEASE_DIR/GamePanel-Desktop-v${VERSION}-windows-amd64.exe"
fi
for f in "$DESKTOP_DIR"/dist/windows-amd64/*setup*.exe "$DESKTOP_DIR"/dist/windows-amd64/*installer*.exe; do
  [[ -f "$f" ]] && cp "$f" "$RELEASE_DIR/GamePanel-Desktop-v${VERSION}-windows-amd64-setup.exe"
done
for f in "$DESKTOP_DIR"/dist/darwin-arm64/*.dmg; do
  [[ -f "$f" ]] && cp "$f" "$RELEASE_DIR/GamePanel-Desktop-v${VERSION}-darwin-arm64.dmg"
done

(
  cd "$RELEASE_DIR"
  if command -v shasum >/dev/null 2>&1; then
    shasum -a 256 GamePanel-Desktop-* > SHA256SUMS.txt 2>/dev/null || true
  elif command -v sha256sum >/dev/null 2>&1; then
    sha256sum GamePanel-Desktop-* > SHA256SUMS.txt 2>/dev/null || true
  fi
)

cat > "$RELEASE_DIR/desktop-latest.json" <<EOF
{
  "version": "${VERSION}",
  "releaseNotes": "GamePanel Desktop v${VERSION}",
  "publishedAt": "$(date -u +"%Y-%m-%dT%H:%M:%SZ")",
  "downloadUrl": "https://github.com/smartcat999/game-panel-cloud/releases/tag/desktop-v${VERSION}"
}
EOF

echo "==> Release artifacts ready in $RELEASE_DIR:"
ls -lh "$RELEASE_DIR"
