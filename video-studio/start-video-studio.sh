#!/usr/bin/env bash
# Start the local STIHLDecoder Video Studio (Linux/macOS, or Git Bash on Windows).
set -euo pipefail
cd "$(dirname "$0")/.."

if ! command -v node >/dev/null 2>&1; then
  echo "Node.js 20 of hoger is niet gevonden. Installeer Node.js en probeer opnieuw." >&2
  exit 1
fi

if [ ! -d node_modules ]; then
  echo "Afhankelijkheden installeren (npm ci)..."
  npm ci
fi

# The local server opens the browser itself when this flag is set.
if [ -n "${DISPLAY:-}" ] || [ -n "${WAYLAND_DISPLAY:-}" ] || [ "$(uname -s)" = "Darwin" ]; then
  export VIDEO_STUDIO_OPEN_BROWSER=1
fi
exec node video-studio/server.mjs
