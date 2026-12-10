#!/usr/bin/env bash
# scripts/wave8b_setup_chromium_deps.sh
#
# Wave 8B — unblock Playwright Chromium without root.
#
# The cloud VM has no libglib/libnss and no sudo. This script downloads the
# runtime libraries into a private sysroot and prints the LD_LIBRARY_PATH to
# use. No system package is installed and no account or quota is touched.
#
#   bash scripts/wave8b_setup_chromium_deps.sh
#   export LD_LIBRARY_PATH="$(bash scripts/wave8b_setup_chromium_deps.sh)"
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
SYSROOT="$ROOT/libs/sysroot"
APTROOT="$ROOT/libs/aptroot"
ARCHIVE="$ROOT/libs/debs"

mkdir -p "$SYSROOT" "$APTROOT"/etc/apt/apt.conf.d "$APTROOT"/var/lib/apt/lists/partial \
  "$APTROOT"/var/cache/apt/archives/partial "$APTROOT"/var/lib/dpkg "$ARCHIVE"
touch "$APTROOT/var/lib/dpkg/status"

cat > "$APTROOT/etc/apt/sources.list" <<'EOF'
deb http://archive.ubuntu.com/ubuntu noble main universe
deb http://archive.ubuntu.com/ubuntu noble-updates main universe
deb http://security.ubuntu.com/ubuntu noble-security main universe
EOF

cat > "$ROOT/libs/apt.conf" <<EOF
Dir::State "$APTROOT/var/lib/apt";
Dir::State::status "$APTROOT/var/lib/dpkg/status";
Dir::Cache "$APTROOT/var/cache/apt";
Dir::Etc "$APTROOT/etc/apt";
Dir::Etc::sourcelist "$APTROOT/etc/apt/sources.list";
Dir::Etc::sourceparts "/dev/null";
Dir::Etc::main "/dev/null";
Dir::Etc::parts "/dev/null";
APT::Architecture "amd64";
APT::Architectures { "amd64"; };
EOF

PACKAGES="libnss3 libnspr4 libglib2.0-0t64 libdbus-1-3 libatk1.0-0t64 libatk-bridge2.0-0t64 \
libatspi2.0-0t64 libcups2t64 libxcb1 libxkbcommon0 libasound2t64 libgbm1 libx11-6 libxext6 \
libxcomposite1 libxdamage1 libxfixes3 libxrandr2 libpango-1.0-0 libcairo2 libgdk-pixbuf-2.0-0 \
libgtk-3-0t64 libxss1 libwayland-client0 libwayland-cursor0 libepoxy0"

apt-get -c "$ROOT/libs/apt.conf" update >/dev/null
apt-get -c "$ROOT/libs/apt.conf" install --print-uris -y --no-install-recommends $PACKAGES \
  | grep -o "'http[^']*'" | tr -d "'" > "$ROOT/libs/urls.txt"

while read -r url; do
  file="$ARCHIVE/$(basename "$url")"
  [ -s "$file" ] || curl -sL "$url" -o "$file"
done < "$ROOT/libs/urls.txt"

# Extract every archive. The loaders (libc, libm, ld-linux) are left alone: they
# are already present and a second copy breaks the renderer.
while read -r url; do
  dpkg-deb -x "$ARCHIVE/$(basename "$url")" "$SYSROOT" 2>/dev/null || true
done < "$ROOT/libs/urls.txt"

find "$SYSROOT" -type d -name "x86_64-linux-gnu" | tr '\n' ':'
