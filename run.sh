#!/usr/bin/env bash
set -euo pipefail
DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
if [[ ${1:-} == --supervise ]]; then
  export PI_MOBILE_PORT="${PI_MOBILE_PORT:-4781}"
fi
export PI_CODING_AGENT_DIR="${PI_CODING_AGENT_DIR:-$HOME/.pi/agent}"
# Optional local settings (proxy bypass, preload hook) live in an untracked .env; see docs/networking.md.
if [[ -f "$DIR/.env" ]]; then
  set -a
  # shellcheck disable=SC1091
  . "$DIR/.env"
  set +a
fi
PRELOAD="${ALDERA_PRELOAD_SCRIPT:-${PI_PRIVATE_NETWORK_SCRIPT:-}}"
if [[ -n "$PRELOAD" && -f "$PRELOAD" ]]; then
  export NODE_OPTIONS="${NODE_OPTIONS:+$NODE_OPTIONS }--require=$PRELOAD"
fi

if [[ ${1:-} == --supervise ]]; then
  exec node "$DIR/server/supervisor.mjs"
fi
exec node "$DIR/server/server.mts"
