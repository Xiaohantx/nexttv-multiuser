#!/bin/sh
set -eu

DATA_DIR="${DATA_DIR:-/app/data}"
mkdir -p "$DATA_DIR"

if [ "$(id -u)" = "0" ]; then
  chown -R 1001:1001 "$DATA_DIR" 2>/dev/null || true
  if command -v setpriv >/dev/null 2>&1; then
    exec setpriv --reuid=1001 --regid=1001 --clear-groups bun server.js
  fi
  if command -v gosu >/dev/null 2>&1; then
    exec gosu 1001:1001 bun server.js
  fi
  exec su -p -s /bin/sh nextjs -c "exec bun server.js"
fi

exec bun server.js
