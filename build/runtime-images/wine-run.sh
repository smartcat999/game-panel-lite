#!/bin/sh
set -eu

export WINEARCH="${WINEARCH:-win64}"
export WINEDEBUG="${WINEDEBUG:--all}"
export WINEDLLOVERRIDES="${WINEDLLOVERRIDES:-mscoree,mshtml=}"
export WINEPREFIX="${WINEPREFIX:-/data/.wine}"
export DISPLAY="${DISPLAY:-:99}"

if [ ! -f "$WINEPREFIX/system.reg" ] && [ -d /opt/wineprefix ]; then
  mkdir -p "$WINEPREFIX"
  cp -a /opt/wineprefix/. "$WINEPREFIX/"
fi

if command -v Xvfb >/dev/null 2>&1 && [ ! -S /tmp/.X11-unix/X99 ]; then
  rm -f /tmp/.X99-lock
  Xvfb :99 -screen 0 1024x768x16 -nolisten tcp >/dev/null 2>&1 &
  i=0
  while [ "$i" -lt 20 ] && [ ! -S /tmp/.X11-unix/X99 ]; do
    i=$((i + 1))
    sleep 0.1
  done
fi

WINE_BIN="$(command -v wine64 2>/dev/null || command -v wine)"
exec "$WINE_BIN" "$@"
