#!/usr/bin/env bash
set -Eeuo pipefail

# Seed rerunnable, clearly fictional demo data into the running local-http
# stack (started with deploy/compose/local-http.sh up). The Python module
# refuses to run unless .env.local-http points at the fixed *.localhost origins.
#
#   ./deploy/compose/seed-demo.sh                 # everything
#   ./deploy/compose/seed-demo.sh --only identity # one step: identity api history observatory
#
# Also creates the ordinary (non-admin) Authentik user aura-test-user; its
# password is written to .secrets/test-user-password and never printed.

ROOT=$(CDPATH= cd -- "$(dirname -- "${BASH_SOURCE[0]}")/../.." && pwd)
SEED="$ROOT/deploy/seed/seed_demo.py"

if command -v py >/dev/null 2>&1 && py -3 -c 'import sys' >/dev/null 2>&1; then
  PYTHON=(py -3)
elif command -v python3 >/dev/null 2>&1 && python3 -c 'import sys' >/dev/null 2>&1; then
  PYTHON=(python3)
else
  printf 'seed-demo: a working Python 3 is required (py or python3)\n' >&2
  exit 1
fi

exec "${PYTHON[@]}" "$SEED" --stack-dir "$ROOT" "$@"
