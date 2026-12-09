#!/bin/sh
set -eu

export WINEARCH="${WINEARCH:-win64}"
export WINEDEBUG="${WINEDEBUG:--all}"
export WINEDLLOVERRIDES="${WINEDLLOVERRIDES:-mscoree,mshtml=}"
export WINEPREFIX="${WINEPREFIX:-/data/.wine}"
export DISPLAY="${DISPLAY:-:99}"
export XDG_RUNTIME_DIR="${XDG_RUNTIME_DIR:-/tmp/runtime-dir}"
mkdir -p "$XDG_RUNTIME_DIR"
chmod 700 "$XDG_RUNTIME_DIR" 2>/dev/null || true

if [ ! -f "$WINEPREFIX/system.reg" ] && [ -d /opt/wineprefix ]; then
  mkdir -p "$WINEPREFIX"
  cp -r --no-preserve=ownership /opt/wineprefix/. "$WINEPREFIX/"
fi

DISP_NUM="${DISPLAY#:}"
DISP_NUM="${DISP_NUM%%.*}"
DISP_NUM="${DISP_NUM:-99}"
if command -v Xvfb >/dev/null 2>&1 && ! pgrep -f "Xvfb :${DISP_NUM}" >/dev/null 2>&1; then
  rm -f "/tmp/.X${DISP_NUM}-lock" "/tmp/.X11-unix/X${DISP_NUM}"
  Xvfb ":${DISP_NUM}" -screen 0 1024x768x24 -nolisten tcp >/dev/null 2>&1 &
  i=0
  while [ "$i" -lt 20 ] && [ ! -S "/tmp/.X11-unix/X${DISP_NUM}" ]; do
    i=$((i + 1))
    sleep 0.1
  done
fi

WINE_BIN="$(command -v wine64 2>/dev/null || command -v wine)"
exec "$WINE_BIN" "$@"
