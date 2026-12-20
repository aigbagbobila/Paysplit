# Demo script

A five-minute walkthrough of the backend in test mode. No real money moves.

## Setup

```bash
cp .env.example .env          # fill DATABASE_URL, Clerk, Dojah, HePaid, SMTP
pnpm install
pnpm --filter @paysplit/shared build
pnpm db:generate
pnpm db:migrate
pnpm db:seed                  # idempotent: demo user, wallets, rules, ₦600,000 credit
pnpm dev:api
```

The seed creates `demo@paysplit.test` (Clerk id `demo_clerk_user`) with:

- a verified KYC record and an active Wema collection account,
- two savings wallets (`Rent`, `Emergency fund`),
- two beneficiaries (`Mother`, `Brother`),
- four rules: ₦50,000 to Rent, ₦100,000 to Mother, 10% to Brother, 10% to savings,
- a salary day of 25 and a seeded ₦600,000 credit in the collection account.

Sign in through Clerk so the API provisions the same local user for your real Clerk id, or use the
seed user's data by pointing the demo at the seeded database. For curl, copy a Clerk session JWT:

```bash
export CLERK_JWT="eyJ..."
export API_URL="http://localhost:3001"
```

## Run the scripted flow

```bash
./scripts/demo.sh
```

It calls `GET /health`, `GET /dashboard`, `GET /accounts/collection`, simulates a ₦600,000 salary
credit, then lists the split runs. The simulator uses the same ingestion path and auto-split as a
real webhook, but marks the result `providerFundsMoved: false`.

Inspect the result:

```bash
curl -fsS -H "Authorization: Bearer $CLERK_JWT" "$API_URL/splits/runs" | python3 -m json.tool
curl -fsS -H "Authorization: Bearer $CLERK_JWT" "$API_URL/pay-ins" | python3 -m json.tool
curl -fsS -H "Authorization: Bearer $CLERK_JWT" "$API_URL/statements/transactions.csv" -o statement.csv
```

## Real sandbox pay-in (optional)

A real test credit is a transfer to the collection account:

1. `GET /accounts/collection` returns the Wema (`035`) number. Send money to it from Monnify's
   Bank Simulator (`https://websim.sdk.monnify.com`).
2. Expose the API with a tunnel, e.g. `cloudflared tunnel --url http://localhost:3001`.
3. Register `https://<tunnel>/webhooks/hepaid` in HePaid and set the `whsec_…` secret as
   `HEPAID_WEBHOOK_SECRET`.
4. The signed credit is recorded, deduplicated, and starts a `payin:` split run automatically.

If the tunnel is not available, the sandbox simulator exercises the same code path.

## Rule preview and manual run

```bash
curl -fsS -X POST -H "Authorization: Bearer $CLERK_JWT" -H 'Content-Type: application/json' \
  -d '{"grossKobo":"60000000","rules":[{"name":"Savings 10%","kind":"PERCENT","percentBps":1000,"destinationType":"SAVINGS","savingsWalletId":"<wallet-id>"}]}' \
  "$API_URL/split-rules/preview"
```

Manual split (requires an `Idempotency-Key`):

```bash
curl -fsS -X POST -H "Authorization: Bearer $CLERK_JWT" \
  -H "Idempotency-Key: demo-$(date +%s)" "$API_URL/splits/run"
```

The manual split applies the saved rules to the oldest salary credit that has not been split
yet, under the same `payin:<payInId>` cycle key as the automatic path. A salary credit is
split once, so if the salary above was already auto-split this returns
`400 ALREADY_SPLIT` (leftover collection money is never re-split). Rules are paid in full or
skipped: when the salary cannot cover a rule, that rule and every later rule are skipped with
`INSUFFICIENT_FUNDS` and the money stays in the collection account.

## Scheduler

```bash
curl -fsS -X POST -H "x-internal-tick-secret: $INTERNAL_TICK_SECRET" \
  "$API_URL/internal/tick"
```

This processes due schedules, runs one split per schedule for the latest due cycle and advances
`nextRunAt` to the next occurrence.

## Reset

`pnpm db:seed` is idempotent for the user, wallets, beneficiaries, rules and seeded pay-in. To
start clean, reset the database and re-run migrations and the seed. Never run that against a
shared or production database.
