#!/bin/sh
set -eu

if [ -z "${SESSION_SECRET:-}" ]; then
  echo "ERROR: SESSION_SECRET environment variable is required" >&2
  exit 1
fi

DATA_DIR="${DATA_DIR:-/app/data}"
mkdir -p "$DATA_DIR"

if [ "${BUN_SMOL:-1}" = "0" ]; then
  set -- bun server.js
else
  set -- bun --smol server.js
fi

if [ "$(id -u)" = "0" ]; then
  chown -R 1001:1001 "$DATA_DIR" 2>/dev/null || true
  if command -v setpriv >/dev/null 2>&1; then
    exec setpriv --reuid=1001 --regid=1001 --clear-groups "$@"
  fi
  if command -v gosu >/dev/null 2>&1; then
    exec gosu 1001:1001 "$@"
  fi
  exec su -p -s /bin/sh nextjs -c "exec $*"
fi

exec "$@"
