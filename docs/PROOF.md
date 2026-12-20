# Verification & Proof Log

Last updated: 2026-12-19. Test mode only — no real money moves.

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
pnpm --filter @paysplit/shared test
pnpm --filter @paysplit/web test
```

Observed (2026-12-17):

- API: **30 test files passed, 166 tests passed** (plus one remote-only race file skipped
  locally unless `REMOTE_TEST_DATABASE_URL` is set; CI runs it against a Postgres service, and
  it passed against Neon's pooled URL). The final local pre-flight run in this session saw
  27 files / 142 tests pass, then `stage-b.integration.test.ts` failed during the parallel run
  with `RangeError: Array buffer allocation failed` (PGlite memory); that file **passed 5/5
  when run alone**. CI on commit `61d44a6` also passed `pnpm test` against Postgres 16.
- Shared: **3 test files passed, 31 tests passed**.
- Web unit: **2 test files passed, 19 tests passed**.
- Playwright e2e and axe checks (`pnpm --filter @paysplit/web test:e2e`, commit `2997ac4`):
  pass against the stateful mocked API (`apps/web/e2e/mock-api.ts`). The live-API browser pass
  is still pending deployment.

Observed (2026-12-20, after the Clerk/auth, UI and accessibility updates):

- API: **31 test files passed, 173 tests passed** (1 remote-only race file skipped unless
  `REMOTE_TEST_DATABASE_URL` is set).
- Shared: **3 test files passed, 31 tests passed**.
- Web unit: **2 test files passed, 19 tests passed**; `tsc --noEmit` passes for API and web.
- Playwright e2e + axe: full suite re-run against the mocked API after darkening the dashboard
  primary buttons to WCAG AA contrast and relaxing the local dev-compile timeouts
  (test 120s, expect 20s). **6/6 passed** (4 axe checks + both flows) with `workers: 1`, which
  stops parallel tests from triggering Next.js dev recompiles mid-navigation. This is the
  mocked-API suite; the live-provider browser pass remains blocked on valid Render credentials.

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
- **DB integration — profile, wallet targets, rule names and transactions** (`src/integration/stage-b.integration.test.ts`): profile
  checklist and expected-payday schedule sync, wallet type/purpose/target progress, named rule
  labels and rule replacement after historical runs (snapshot survives `rule_id` set null),
  unified transaction feed cursor/filter/detail with ledger entries, and dashboard salary
  distribution/cash-flow/target analytics.
- **Provider limiter** (`rate-limiter.test.ts`): token bucket burst/refill,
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

Observed: 38 paths exported to `packages/api-client/openapi.json` (includes `/health/auth`),
generated operation map
written to `packages/api-client/src/generated.ts`, and the typed client passes strict typecheck.
CI regenerates these files and runs `git diff --exit-code -- packages/api-client` so stale
output fails the build. The package is consumed by the Next.js web app in `apps/web`.

## 3b. Live deployment verification (executed 2026-12-19/20)

The Render deployment (`paysplit-api-live` and `paysplit-web-live`) was exercised against the
live services with a real Clerk test session. No secrets were printed.

| Check | Observed |
| --- | --- |
| `GET https://paysplit-api-live.onrender.com/health` | 200 `{status:"ok"}` |
| `GET /health/auth` (new public diagnostic) | `ok: true`, issuer and JWKS reachable; the API derives the Clerk issuer/JWKS from `CLERK_PUBLISHABLE_KEY` and falls back across candidate JWKS URLs |
| Authenticated live API requests with a Clerk test session | 200 for `/profile`, `/onboarding/checklist`, `/kyc/options`, `/kyc/verifications/me`, `/accounts/savings`, `/beneficiaries`, `/split-rules`, `/settings`, `/notifications?limit=5`, `/sandbox/status`, `/dashboard`; `/accounts/collection` returned 404 `NO_COLLECTION_ACCOUNT` (not provisioned for this fresh user) |
| Live web dashboard (`https://paysplit-web-live.onrender.com/dashboard`) | rendered the pill navigation (Dashboard, Transactions, Destinations, Split Rules, Analytics), hero actions (Simulate salary, Export, Create Wallet, Run Split Now), stat cards, charts and empty states |
| `GET /banks` on the live API | **503 `BANK_LIST_UNAVAILABLE`** — the HePaid key configured in the Render environment is not accepted by the HePaid sandbox; the same `GET /banks?currency=NGN` call succeeds against the HePaid dev host with a valid `hp_test_sk_…` key |
| New web routes | `/analytics`, `/destinations/wallets/:id`, `/destinations/beneficiaries/:id` added; web typecheck passes |
| Web unit tests | 19/19 pass |
| Shared package tests | 31/31 pass |
| Web Playwright + axe | 6/6 passed against mocked API on 2026-12-20 after the dashboard contrast fix (action buttons darkened to meet WCAG AA) |
| Live data pages browser pass (2026-12-20) | `/dashboard`, `/transactions`, `/destinations`, `/split-rules`, `/analytics`, `/settings`, `/notifications` all render with real data/empty states and no "Failed to fetch"; the only failed request is the expected `404 NO_COLLECTION_ACCOUNT` for the fresh Clerk test user |
| CI on new public repo | PASS — `aigbagbobila/Paysplit` (fresh repo, only contributor `aigbagbobila`), GitHub Actions run `50608108753` on `f9a386b` passed every step including OpenAPI freshness and Playwright/axe |

Root cause of the earlier live "Failed to fetch": the Render `CLERK_JWKS_URL` pointed at a
mistyped host (`good-blowfish3134` instead of `good-blowfish-3134`), so token verification
failed with 401. The verifier now accepts the publishable-key-derived JWKS candidate, records
which candidate works, and maps token/JWKS failures to specific `AUTH_*` codes.

Remaining live configuration gap: set a valid `HEPAID_SECRET_KEY` / `HEPAID_WEBHOOK_SECRET`,
`DOJAH_APP_ID` / `DOJAH_SECRET_KEY` and `SMTP_*` in the Render dashboard to enable live
HePaid, KYC and email flows. The HePaid test key supplied for this brief was checked directly
against the HePaid development host on 2026-12-20 and `GET /banks?currency=NGN` returned a
non-empty bank list, so updating `HEPAID_SECRET_KEY` in Render should clear the live `/banks`
503. Do not commit these values; rotate any credential that was pasted in chat or shared in
plain text before using it.

## 4. Live provider/SMTP proof (BLOCKED — credentials not present)

As of 2026-12-17 the local `.env` has real Neon connection URLs, but `HEPAID_SECRET_KEY`,
`HEPAID_WEBHOOK_SECRET`, `DOJAH_APP_ID`, `DOJAH_SECRET_KEY`, `SMTP_*`, Clerk and
`INTERNAL_TICK_SECRET` still hold the `.env.example` placeholder values. There is no public
tunnel or hosted service from this repo yet. Therefore **no live provider call, signed provider
webhook delivery or real email has been executed here.** Do not treat the local HMAC test as a
live delivery proof. **Any HePaid key or SMTP password previously exposed in chat/brief must be
rotated before testing; never commit or paste replacement secrets.**

Executed `pnpm proof:providers` on 2026-12-17 (no secrets printed):

```text
BLOCKED HePaid: banks, virtual account, balance, transfers — HEPAID_BASE_URL / HEPAID_SECRET_KEY not configured
BLOCKED Dojah liveness + NIN/BVN — DOJAH_APP_ID / DOJAH_SECRET_KEY not configured
BLOCKED SMTP real email — SMTP_HOST / SMTP_USER / SMTP_PASS / SMTP_FROM not configured

3 checks: 0 passed, 0 failed, 3 blocked, 0 skipped.
```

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

| Item                                                          | Status          | Why / what is needed                                                                                                                                                                    |
| ------------------------------------------------------------- | --------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Provision free hosted Postgres (Neon) + run migrations there  | PASS (2026-12-16) | Verified in §1.1; migrations, seed twice, `verify:db` 9/9, pooled race test and locks all passed on Neon                                                                                |
| Next.js web app built and unit/e2e tested                     | PASS            | All pages exist; web unit tests and Playwright/axe against the mocked API pass (`2997ac4`)                                                                                                |
| Render Blueprint deployment (API + web)                       | PASS (2026-12-20) | `paysplit-api-live` and `paysplit-web-live` are live on Render from `main`; `/health`, `/health/auth`, Clerk sign-in and the authenticated live dashboard verified in §3b |
| CI green on `main`                                            | PASS            | GitHub Actions run `50608108753` on `f9a386b` passed all steps in the new public repo (typecheck, lint, db validate, migrations, OpenAPI freshness, API + shared + web tests with Postgres 16, Playwright + axe); earlier run `50076299149` on `61d44a6` passed in the pre-rebuild repo |
| Live HePaid sandbox calls (banks/VA/resolve/transfer/balance) | BLOCKED         | The Render env HePaid key is rejected by the sandbox (`GET /banks` → 503 `BANK_LIST_UNAVAILABLE`, 2026-12-20); a valid `hp_test_sk_…` key succeeds from the dev host. Set valid test keys in Render |
| Real signed HePaid webhook delivery to deployed API           | BLOCKED         | Needs deployed API URL + real webhook secret + Monnify Bank Simulator credit                                                                                                             |
| Live Dojah NIN/BVN/liveness                                   | BLOCKED         | `.env` has placeholder `DOJAH_APP_ID` / `DOJAH_SECRET_KEY`; credentials and a sandbox selfie needed                                                                                      |
| Real SMTP email                                               | BLOCKED         | `.env` has placeholder `SMTP_*`; real SMTP/ZeptoMail credentials needed                                                                                                                  |
| Real-API browser pass with a fresh Clerk user                 | PARTIAL         | Clerk sign-in, authenticated API reads and live dashboard rendering verified 2026-12-20 (§3b); provider-backed actions remain blocked by the Render env keys above |

No live proof result is fabricated. Re-run `pnpm verify:db`, the test suites and
`pnpm proof:providers` after credentials are added and update this file with the observed
sanitized outputs.

## 6. Docs and hygiene scan (executed 2026-12-17)

- `git check-ignore -v .env` confirms `.env` is ignored by `.gitignore:10` and is not tracked.
- Pattern scan of the working tree (excluding `.env`, `node_modules`, `.git`, lockfile and
  ignored local files) and of all git history (`git log --all -p`) for `hp_test_sk_`, `whsec_`,
  `emailapikey`, `npg_`, `sk_test_`, `sk_live_`, `re_`, `SG.`, `AKIA`, Postgres URLs with
  passwords and `SMTP_PASS=` found **no real secrets**. Only placeholders
  (`hp_test_sk_replace_me`, `whsec_replace_me`), localhost/CI test fixtures (`paysplit:paysplit`,
  `sk_test_abcd…`) and local PGlite test URLs appear. Masked results only; no values copied
  into this file.
- Exact-value check of the current `.env` against history and the working tree: only Neon URLs
  are real; every provider, Clerk and SMTP key currently holds its `.env.example` placeholder.
- Reviewed all 41 screenshots in commit `a474570` (32 unique images; the rest are duplicate
  `-1` copies). They are UI design reference screenshots with fictional demo data (`Paul`, 
  `Funke Adebayo`, `Talent Nation`, sample account numbers, lorem ipsum) and one incidental
  blurred room view in a video-call thumbnail. No secrets, ID numbers, personal documents or
  readable personal data. No history rewrite is needed.
- Reminder: the HePaid key, SMTP password and Neon password that were exposed earlier in chat
  must still be rotated before real provider proof.

## 7. Final deliverable pass (executed 2026-12-17)

- **Pre-flight:** install, shared build, Prisma generate, typecheck, lint, API build and web
  build passed. Shared tests 31/31, web tests 19/19. API tests: 142 passed locally, with
  `stage-b.integration.test.ts` passing 5/5 alone after a PGlite memory error in the parallel
  run. CI then passed the full suite on Postgres 16 (run 50076299149, commit `61d44a6`).
- **Neon:** `prisma migrate deploy` found 6 migrations, none pending. `pnpm db:seed` re-ran
  idempotently (₦600,000.00, demo user + collection account + wallets + 4 rules).
- **Demo simulator:** `render.yaml` now sets `ENABLE_SANDBOX_SIMULATION=true` and the API env
  schema allows it in production for this demo (commit `fa83c87`). The key check
  `HEPAID_SECRET_KEY` must still start with `hp_test_`; live keys are rejected.
- **CI fixes:** `db:validate` now receives `DATABASE_URL`/`DIRECT_DATABASE_URL` (commit
  `639c0a8`), and `packages/api-client/openapi.json` was regenerated for the updated
  controller description (commit `61d44a6`).
- **Live providers:** `pnpm proof:providers` returned 3 blocked, 0 passed, 0 failed (see §4).
  No live HePaid, Dojah or SMTP call was made because `.env` has placeholders for those
  variables. No wildcard/failure trigger in HePaid or Dojah sandbox was exercised.
- **Secret scan (masked):** working tree scan (excluding `.env`, `node_modules`, `.git`,
  `.next`, `dist`, lockfile, images) for `hp_test_sk_`, `whsec_`, `emailapikey`, `npg_`,
  `sk_test_`, `sk_live_` found only `.env.example` placeholders and test/CI fixtures
  (`hp_test_sk_abc***`, `whsec_abc***`, `sk_test_abc***`, `sk_test_ci`). No real secrets in the
  tree or in the pushed commits.
- **Deploy:** still blocked on the Render dashboard (no Render credential here). The old
  services on `paysplit-web.onrender.com` (page last modified 2026-12-11) and
  `paysplit-api.onrender.com` (404 on `/health`, CORS origin `paysplit-hazel.vercel.app`) are
  not this build. Live URLs, Clerk sign-up, HePaid webhook registration, payout, Dojah KYC and
  SMTP delivery remain unproven.

## 8. Live Render deployment (executed 2026-12-19)

Both Render services are live on the free plan in Frankfurt. API and web were verified from
this environment with `curl`; results are sanitized.

| Check | Result | Evidence |
| --- | --- | --- |
| API deployed (`paysplit-api-live`) | PASS | Render deploy of commit `4a57d77` (1m 28s, trigger: Environment updated); `prisma migrate deploy` ran against Neon (`No pending migrations to apply`) |
| `GET /health` | PASS | HTTP 200, body `{"status":"ok","service":"paysplit-api"}` |
| `GET /docs` | PASS | HTTP 200, Swagger UI page |
| `GET /sandbox/status` without a Clerk token | PASS (401 as designed) | HTTP 401 `Authentication required` — the route is protected by the Clerk guard |
| CORS for the web origin | PASS | `GET /health` and `OPTIONS /health` with `Origin: https://paysplit-web-live.onrender.com` returned `access-control-allow-origin: https://paysplit-web-live.onrender.com` (OPTIONS: 204) |
| Web deployed (`paysplit-web-live`) | PASS | `GET /` HTTP 200, title `PaySplit — your salary, split automatically`; `GET /sign-in` HTTP 200, title `Sign in · PaySplit` |
| CI on `4a57d77` | PASS | GitHub Actions `verify` concluded `success` |
| `NEXT_PUBLIC_API_URL` on web | PASS | The web build calls `https://paysplit-api-live.onrender.com`; CORS allows its origin |

Blocked live items on 2026-12-19 (nothing below was executed):

- **Clerk sign-up → dashboard:** `/sign-in` returns the page, but it shows "Clerk is not
  configured for this deployment." The Render env still holds a placeholder
  `NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY`. Needs real Clerk publishable + secret keys, JWKS URL,
  issuer, allowed origins (`https://paysplit-web-live.onrender.com`) and redirect URLs.
- **Real provider proof:** KYC (Dojah), collection account, real credit + signed HePaid webhook,
  payout and SMTP email all remain blocked. Render env holds placeholder values for `DOJAH_*`,
  `HEPAID_*`, `SMTP_*` and `INTERNAL_TICK_SECRET`.
- **Scheduler tick / GitHub Actions secrets:** `API_PUBLIC_URL`, `WEB_URL` and
  `INTERNAL_TICK_SECRET` repo secrets are not set yet.
- **Old Render services:** `paysplit-api` and `paysplit-web` (pre-rename hostnames) still exist
  and should be deleted in the Render dashboard.

## 9. Hygiene check (executed 2026-12-19)

- Local git identity: `aigbagbobila <aigbagbobila34@gmail.com>`; last 5 commits have no
  co-author or tool trailers.
- Masked secret scan of tracked files (`git grep -E "hp_test_sk_|emailapikey|npg_|whsec_|sk_test_"`)
  returned only placeholders and test/CI fixtures (`replace_me`, `abc`, `ci`, `openapi`,
  `dummy`, `test_secret`). No real values.
- CI `verify` on `4a57d77`: success.
