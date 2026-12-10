#!/usr/bin/env bash
# End-to-end backend demo. Requires a running API and a Clerk session JWT.
set -euo pipefail

API_URL="${API_URL:-http://localhost:3001}"
: "${CLERK_JWT:?Set CLERK_JWT to a Clerk session token}"

auth=(-H "Authorization: Bearer ${CLERK_JWT}")
json=(-H "Content-Type: application/json")

banner() { printf '\n== %s ==\n' "$1"; }

banner "Health"
curl -fsS "${API_URL}/health"
printf '\n'

banner "Dashboard (collection, savings, next run)"
curl -fsS "${auth[@]}" "${API_URL}/dashboard"
printf '\n'

banner "Collection account"
curl -fsS "${auth[@]}" "${API_URL}/accounts/collection" || {
  printf 'No collection account yet; complete KYC and retry provisioning.\n'
}
printf '\n'

banner "Simulate a ₦600,000 salary credit (no provider funds move)"
curl -fsS -X POST "${auth[@]}" "${json[@]}" \
  -H "Idempotency-Key: demo-$(date +%s)-${RANDOM}" \
  -d '{"grossKobo":"60000000"}' \
  "${API_URL}/sandbox/pay-ins/simulate"
printf '\n'

banner "Split runs"
curl -fsS "${auth[@]}" "${API_URL}/splits/runs"
printf '\n'

banner "Recent pay-ins"
curl -fsS "${auth[@]}" "${API_URL}/pay-ins?limit=5"
printf '\n'

printf '\nDemo complete. Receipt: GET /pay-ins/<id>/receipt. Statement: GET /statements/transactions.csv\n'
