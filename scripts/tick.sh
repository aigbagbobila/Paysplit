#!/usr/bin/env bash
# Call the catch-up scheduler. Suitable for cron; safe to call repeatedly.
set -euo pipefail

API_URL="${API_URL:-http://localhost:3001}"
: "${INTERNAL_TICK_SECRET:?Set INTERNAL_TICK_SECRET}"

curl -fsS -X POST \
  -H "x-internal-tick-secret: ${INTERNAL_TICK_SECRET}" \
  "${API_URL}/internal/tick"
printf '\n'
