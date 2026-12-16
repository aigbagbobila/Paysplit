# Verification & Proof Log

Last updated: 2026-12-15. Test mode only — no real money moves.

This file records what has **actually been executed** in this repo versus what is **blocked**
by missing credentials/external accounts. Nothing below is claimed without a command that
produced it.

## 1. Local database verification (executed)

No Docker daemon, `psql`, Neon account or database credentials were available in this
environment. To still exercise real PostgreSQL semantics (migrations, triggers, constraints,
Prisma), the repo embeds the real Postgres engine **PGlite 0.6.3** served over a local TCP
socket via **pglite-socket 0.3.4**.

Limitations of this harness:

- PGlite is a single-connection Postgres over a socket; Prisma connects with
  `connection_limit=1&pgbouncer=true`. It is **not** Neon and cannot prove multi-connection
  isolation/throughput. Concurrency tests use real database locks/unique constraints through
  sequences of requests on this single connection (documented in `splits.integration.test.ts`).
- It is a development/verification engine, not the production target.

Command run from the repo root:

```bash
pnpm verify:db
# Or against a disposable hosted Postgres (migrations applied via prisma migrate deploy):
# VERIFY_DATABASE_URL='postgresql://…' pnpm verify:db
```

Observed output (9/9 passed):

| Check                                                                   | Result |
| ----------------------------------------------------------------------- | ------ |
| Migrations applied (all migrations, including ledger triggers)          | PASS   |
| Seed collection balance is NGN 600,000.00 (`60,000,000` kobo)           | PASS   |
| Seed created one pay-in and one journal                                 | PASS   |
| Running the seed twice is idempotent (balance/pay-in/journal unchanged) | PASS   |
| Unbalanced journal fails at COMMIT                                      | PASS   |
| `UPDATE ledger_lines` rejected (append-only)                            | PASS   |
| `DELETE ledger_lines` rejected (append-only)                            | PASS   |
| `UPDATE journal_entries` rejected (append-only)                         | PASS   |
| `DELETE journal_entries` rejected (append-only)                         | PASS   |
| Debiting collection below zero fails at COMMIT (`would go negative`)    | PASS   |

The `verify:db` script applies every migration under `apps/api/prisma/migrations`, runs the
real `apps/api/prisma/seed.ts` (twice), and executes raw SQL to exercise the triggers.

### 1.1 Neon (executed 2026-12-16)

Neon project `shy-salad-46006533` (org `org-restless-dawn-05480476`, `aws eu-central-1`,
`neondb`, role `neondb_owner`) with `DATABASE_URL` on the `-pooler` host
(`pgbouncer=true&connect_timeout=15&pool_timeout=15`) and `DIRECT_DATABASE_URL` on the direct
host (`connect_timeout=15`).

| Check | Result |
| --- | --- |
| `prisma migrate deploy` (all 6 migrations via directUrl) | PASS |
| `pnpm db:seed` twice against Neon | PASS (₦600,000.00, 1 pay-in, 1 journal, idempotent) |
| `VERIFY_DATABASE_URL=<direct> pnpm verify:db` | 9/9 PASS |
| Two-connection race test (`concurrency.remote.test.ts`) over the **pooled** URL | PASS in 44.3s; one run, one payout; `REMOTE_TEST_TIMEOUT_MS=180000` needed for remote latency (default 30s) |
| Job queue `claim` (`FOR UPDATE SKIP LOCKED`) from two pooled clients | PASS (2 unique claims, no duplicate) |
| `pg_advisory_xact_lock` across two pooled clients | PASS (blocked while held, acquired after commit) |
| Neon compute wake / boot connect retry (`connectWithRetry`, 3 unit tests) | PASS |

Notes: the race test truncates app tables, so Neon was re-seeded after it ran.
`pg_advisory_xact_lock` is transaction-scoped and `SKIP LOCKED` runs in one statement, so
both remain safe behind PgBouncer transaction mode; none needs the direct URL.

## 2. Automated tests (executed)

```bash
pnpm --filter @paysplit/api test
```

Observed (2026-12-16): **30 test files passed, 166 tests passed** (plus one remote-only race
file skipped locally unless `REMOTE_TEST_DATABASE_URL` is set; CI runs it against a Postgres
service, and it passed against Neon's pooled URL).

Executed coverage highlights:

- Ledger postings, pay-in journal, append-only/negative-balance triggers (via DB integration).
- **DB integration — splits**: full split run (fixed + percent + savings + beneficiary),
  manual `Idempotency-Key` replay, duplicate webhook event replay, second event id for the
  same provider transaction (no double split), concurrent same-cycle manual runs produce one
  run and one debit, credit + scheduler tick creates one run, scheduler catch-up runs once
  then advances, transfer failure returns principal + fee, reversal keeps fee spent,
  insufficient funds truncates by priority, unverified user cannot disburse.
- **DB integration — cross-user authorization**: beneficiaries, rules, runs, transfers,
  pay-ins/receipts, notifications, settings, savings/collection, statements, unified
  transactions and profile/onboarding all return 404/scoped results for another user's ids.
- **DB integration — Stage B** (`src/integration/stage-b.integration.test.ts`): profile
  checklist and expected-payday schedule sync, wallet type/purpose/target progress, named rule
  labels and rule replacement after historical runs (snapshot survives `rule_id` set null),
  unified transaction feed cursor/filter/detail with ledger entries, and dashboard salary
  distribution/cash-flow/target analytics.
- **Stage A4 provider limiter** (`rate-limiter.test.ts`): token bucket burst/refill,
  concurrency gate, Retry-After cooldown parsing (seconds and HTTP date), and HePaid 429 mapping
  to `rate_limited` with `retryAfterMs`.
- **DB integration — workers/reliability** (`src/integration/workers.integration.test.ts`):
  - webhook ingestion returns after persisting + enqueue (`webhook.process`), worker drains
    both jobs and completes pay-in → split → payout;
  - transfer reconciliation turns a `PROCESSING` transfer into `FAILED` and reverses principal
    - fee;
  - retries are capped, then `FAILED` with `manual_review` and full principal return;
  - missed pay-in recovered by `listCredits` poller (`source=POLL`), notified, queued and split;
  - provider balance drift produces an audit alert and never auto-edits the ledger;
  - actual transfer fee differs from estimate → append-only `FEE_ADJUSTMENT` journal; replay
    posts nothing new;
  - PDF receipts for pay-in/payout and PDF statement contain expected fields;
  - `PostgresThrottlerStorage` counters persist across storage instances;
  - cleanup removes old finished jobs, expired rate-limit rows, expired idempotency keys and
    old processed webhooks while keeping fresh rows.
- Webhook HMAC verification (tampering, wrong secret, stale timestamp), Dojah client with
  liveness, KYC decisions and `LIVENESS_FAILED` gate, disbursement gate, pay-in idempotency,
  rules/preview, schedule math, transfers, notifications/email escaping, CSV safety.

Shared package:

```bash
pnpm --filter @paysplit/shared test
```

Money precision/formatting, split allocation/largest remainder/shortfall, 500-case property
test, state machines (see CI/README for the current count when run).

## 3. Provider contracts checked against live docs (executed)

Read directly from the vendor documentation on 2026-12-15:

- HePaid (`https://hepaid-docs.tobee.dev/openapi/product.json` and `.md` pages): verified
  paths `POST /v1/virtual-accounts`, `GET /v1/virtual-accounts/{reference}/transactions`,
  `GET /v1/banks/resolve`, `POST /v1/transfers`, `GET /v1/transfers/{reference}`,
  `GET /v1/balances`. `CreateVirtualAccountRequest` requires `reference` + `customer` and
  accepts `currency: NGN`; `accounts.service` now sends `currency: 'NGN'`. Webhook header
  format is `HePaid-Signature: t=<unix>,v1=<hex>`, HMAC-SHA256 over `t + "." + rawBody`.
- Dojah: voice/liveness endpoint `POST /api/v1/ml/liveness` with `{ image }`; base sandbox
  URL `https://sandbox.dojah.io`; headers `AppId` and raw `Authorization` (no `Bearer`).
  NIN/BVN selfie verification uses the existing `/kyc/{bvn|nin}/verify` endpoints; passport
  and driver's licence require different Dojah flows, so they are exposed as
  `unsupported` in `GET /kyc/options` and rejected with 422 instead of inventing a verify path.
- HePaid rate limit: documentation indicates ~300 req/min; the client keeps an in-process
  240/min default (capped at 300) with concurrency 4 and honours `Retry-After` on 429.

## 3a. OpenAPI and typed client (executed)

```bash
pnpm openapi:generate
pnpm --filter @paysplit/api-client typecheck
```

Observed: 35 paths exported to `packages/api-client/openapi.json`, generated operation map
written to `packages/api-client/src/generated.ts`, and the typed client passes strict typecheck.
CI regenerates these files and runs `git diff --exit-code -- packages/api-client` so stale
output fails the build. The package is not yet consumed by a complete web UI because Stage C is
blocked on Figma screenshots.

## 4. Live provider/SMTP proof (BLOCKED in this environment)

No credentials were present (`HEPAID_SECRET_KEY`, `HEPAID_WEBHOOK_SECRET`, `DOJAH_APP_ID`,
`DOJAH_SECRET_KEY`, `SMTP_*` absent; no `.env` file, only `.env.example`) and no public
tunnel/Neon account was available. Therefore **no live provider call, signed provider webhook
delivery or real email has been executed here.** Do not treat the local HMAC test as a live
delivery proof. **Any HePaid key or SMTP password previously exposed in chat/brief must be
rotated before testing; never commit or paste replacement secrets.**

A ready-to-run sanitized proof script is included:

```bash
# 1. Fill .env with test credentials (never commit it)
cp .env.example .env
# Optional deeper proof inputs:
#   PROOF_BANK_CODE, PROOF_ACCOUNT_NUMBER, PROOF_ACCOUNT_NAME
#   PROOF_SELFIE_BASE64, PROOF_ID_TYPE, PROOF_ID_NUMBER
#   PROOF_EMAIL_TO, PROOF_RUN_TRANSFERS=true
pnpm proof:providers
```

Run it now without credentials to see the exact blocked/skip report (no secrets printed):

```bash
pnpm proof:providers
```

Expected live checklist once credentials are supplied (script + manual steps):

1. **HePaid banks/name enquiry/VA**: `pnpm proof:providers` prints `PASS` for `GET /banks`,
   `POST /virtual-accounts` (shows masked account tail only) and `GET /balances`.
2. **Real sandbox credit**: start API behind a public HTTPS tunnel (e.g.
   `cloudflared tunnel --url http://localhost:3001`), point a HePaid test webhook at
   `https://<tunnel>/webhooks/hepaid`, then transfer from Monnify Bank Simulator to the Wema
   (`035`) collection account from the provisioned virtual account. Verify `POST
/webhooks/hepaid` returns 2xx, a `webhook_events` row is `PROCESSED`, `jobs` row
   `webhook.process` → `split.run` complete, and a pay-in + split run exist.
3. **Signed webhook**: capture the delivered event id and `HePaid-Signature`; confirm tampered
   body / stale timestamp are rejected (already unit-tested locally).
4. **Transfer success + forced failure**: with a valid sandbox recipient set
   `PROOF_RUN_TRANSFERS=true` and run `pnpm proof:providers`; for forced failure use a
   provider-rejected recipient and confirm the transfer fails and principal + fee are returned
   by the reconciler/webhook (local integration tests cover this path).
5. **Dojah NIN/BVN + true liveness gate**: obtain a liveness test image (or real sandbox
   selfie) into `PROOF_SELFIE_BASE64`; run `pnpm proof:providers`; then submit through
   `POST /kyc/verifications` and confirm a failed liveness attempt is rejected with
   `LIVENESS_FAILED` and cannot provision/disburse even when the ID number is valid.
6. **SMTP real email**: set `SMTP_*` and `PROOF_EMAIL_TO`; `pnpm proof:providers` sends a
   real message and reports the provider message id. Then trigger a notification and confirm
   the email arrives.

## 5. Blocked external items summary

| Item                                                          | Status          | Why                                                                                                                                                                                     |
| ------------------------------------------------------------- | --------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Provision free hosted Postgres (Neon) + run migrations there  | BLOCKED         | No Neon account/credentials in environment; local PGlite used instead. `verify:db` now accepts `VERIFY_DATABASE_URL`, and CI runs a two-connection race test against a Postgres service |
| Live HePaid sandbox calls (banks/VA/resolve/transfer/balance) | BLOCKED         | Missing `HEPAID_*` test credentials                                                                                                                                                     |
| Real signed HePaid webhook delivery via tunnel                | BLOCKED         | Missing credentials + no public tunnel                                                                                                                                                  |
| Live Dojah NIN/BVN/liveness                                   | BLOCKED         | Missing `DOJAH_*` credentials/selfie                                                                                                                                                    |
| Real SMTP email                                               | BLOCKED         | Missing `SMTP_*` credentials                                                                                                                                                            |
| Stage C Next.js app to Figma                                  | BLOCKED/PARTIAL | Figma file not public and no MCP/screenshots; disk constrained. Typed client `@paysplit/api-client` and generated OpenAPI are ready; CI checks staleness                                |

No live proof result is fabricated. Re-run `pnpm verify:db`, the test suites and
`pnpm proof:providers` after credentials are added and update this file with the observed
sanitized outputs.
