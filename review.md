# PaySplit — Implementation Review

Date: 2026-12-15
Branch: `main` @ `1f087eb`
Remote: `https://github.com/aigbagbobila/Paysplit.git`
Status: **Stages A/B backend work implemented and pushed; live provider proof and Stage C web app remain outstanding.**
Test mode only — no real money moves.

This file is a local review report. It is intentionally not committed or pushed.

---

## 1. Executive summary

PaySplit is a pnpm monorepo for a salary-splitting product: a salary arrives in a dedicated
collection account, rules move fixed amounts and percentages to savings and beneficiaries, and a
double-entry ledger records every kobo.

Recent commit `1f087eb` (`feat(api): verify ledger on real Postgres and add reliable async workers`)
closed the backend reliability gaps and, for the first time in this repo, exercised the database,
migrations, seed, ledger triggers and integration flows against a real PostgreSQL engine.

What is complete:

- Integer-only money core, deterministic allocator and shared state machines.
- Clerk authentication, Dojah KYC (now with mandatory liveness) and server-side disbursement gate.
- HePaid sandbox client, collection accounts, savings wallets, pay-ins and payouts.
- Beneficiaries with name enquiry, split-rule builder with preview, and a pay schedule.
- Durable Postgres job queue + in-process worker (webhooks, splits, transfer reconciliation,
  missed pay-in polling, balance reconciliation, cleanup).
- Database-backed split-run locking, fee-reconciliation journals, PDF receipts/statements,
  persistent Postgres rate limiting and idempotency records with TTL cleanup.
- Embedded-Postgres verification (`pnpm verify:db`, 9/9 passing) and DB integration tests
  (splits, authorization, workers). **146 API tests** and **31 shared tests** pass.
- Sanitized live-proof script (`pnpm proof:providers`) and `docs/PROOF.md`.

What is not verified / not done:

- No hosted Postgres (Neon) was available; local verification uses embedded PGlite over a TCP
  socket (single connection). Real multi-connection concurrency and hosted deployment remain
  unexercised.
- No HePaid, Dojah or SMTP live call was made (no credentials, no public tunnel). No signed
  provider webhook delivery occurred against a running API.
- The Next.js web app is still the Phase 0 shell (not installed/built); Figma screens were not
  accessible and disk space is constrained. No Playwright run.
- The Render/Neon/Vercel deployment has not been executed.

Commits are authored and committed by `aigbagbobila <aigbagbobila34@gmail.com>` with no AI or
third-party attribution. `review.md` remains untracked.

---

## 2. Repository and history

```
9b0dcea  Initial commit
5814783  chore: scaffold paysplit monorepo with ledger core
4de4e17  test(shared): verify money core and add workspace lockfile
4c2f79c  feat(api): add Clerk auth, Dojah KYC and disbursement gate
58d1445  feat(api): add collection accounts, savings wallets and HePaid pay-ins
797fc2f  feat(api): add beneficiaries, split rules and pay schedule
96dc148  feat(api): add split engine and HePaid payouts
0ab493a  feat(api): auto-split pay-ins and add scheduler and dashboard
a8f0a42  feat(api): add notifications, receipts, statements and settings
dc0158e  chore(deploy): add Render blueprint, demo seed and run scripts
1f087eb  feat(api): verify ledger on real Postgres and add reliable async workers
```

`1f087eb` is on `origin/main`. The working tree is clean except for this untracked `review.md`.

### Layout

```
apps/api                 NestJS API, Prisma schema/migrations/seed
apps/api/scripts         verify-db.ts, proof-providers.ts
apps/api/src/jobs        Durable queue, worker, reconcilers, poller
apps/api/src/integration DB integration tests (splits, authz, workers)
apps/api/src/testing     PGlite harness and fixtures (test-only)
apps/web                 Next.js shell (not installed or built)
packages/shared          Money, allocation, state machines
docs/DESIGN.md           Provider contract, ERD, ledger rules, plan + implementation update
docs/DEPLOYMENT.md       Neon + Render + Vercel runbook (updated for workers)
docs/DEMO.md             Seeded demo and sandbox walkthrough
docs/PROOF.md            Executed local evidence vs blocked live proof checklist
render.yaml              Render web + cron blueprint (updated env vars)
scripts/demo.sh|tick.sh  Demo and scheduler helpers
.github/workflows/ci.yml Install, shared build, Prisma generate, typecheck, lint, validate, test
```

---

## 3. Phase-by-phase implementation

### Phase 0 — Foundations

- Strict TypeScript monorepo with pnpm workspaces, ESLint, Prettier and CI.
- `packages/shared`:
  - `money.ts`: `bigint` kobo + currency, integer-only arithmetic, parsing and formatting, no
    float path.
  - `allocation.ts`: fixed and percentage rules, percentages of gross in basis points, largest
    remainder rounding, priority funding, partial-at-most-one rule, provider minimum, remainder.
  - `state-machines.ts`: transfer, split run, split run item and KYC transitions with
    `assertTransition`.
- Prisma schema now has 21 models and 16 enums after the reliability migrations (see §5).
- Next.js landing shell with tokens; never installed on this machine.
- 31 shared tests, including a 500-case property test.

### Phase 1 — Auth, KYC and the gate

- Global `AuthGuard` verifies Clerk session JWTs against the JWKS with issuer/`azp` checks and
  provisions the local user on first sight.
- `@Public()` exempts `/health`, provider webhooks and the internal tick.
- Dojah client calls `POST /api/v1/kyc/{bvn|nin}/verify` synchronously with the selfie and match
  threshold. Only status, provider reference, ID type, last four digits, score and timestamps are
  stored; the BVN/NIN, selfie and raw provider response are never persisted or logged.
- **New:** `POST /api/v1/ml/liveness` is called first (`checkLiveness`). A liveness failure rejects
  verification with `LIVENESS_FAILED`; `VERIFIED` requires a passed liveness check plus the
  ID/selfie match. The normalized liveness score is stored (`liveness_score`).
- Outcomes map to `VERIFIED`, `FAILED` or provider error codes; 429 → 429, rejection → 422,
  outage → 503.
- `KycDisbursementGate` + `DisbursementGuard` enforce VERIFIED KYC on money-moving routes.
- Every decision writes an audit row; audit failure never fails the decision.
- Migration `20261215120000_kyc_liveness` adds `liveness_score`. Tests updated for the gate.

### Phase 2 — Collection accounts, savings and pay-ins

- Typed HePaid client for virtual accounts, credits, balances, banks, name enquiry, transfers and
  transfer lookup; bearer test key, `Idempotency-Key` on writes, 20-second timeout, typed errors.
- **Fix from docs check:** `POST /v1/virtual-accounts` payload now explicitly includes
  `currency: 'NGN'` (matches HePaid OpenAPI example; still optional in their schema).
- `POST /accounts/collection` requires VERIFIED KYC, uses reference `ps_col_<userId>` and
  idempotency key `provision_<userId>`, prefers Wema (`035`) for the Monnify simulator, and
  recovers `duplicate_reference` by fetching the existing account.
- Provisioning creates the user's `collection` ledger liability in the same transaction. KYC
  triggers provisioning best-effort while the BVN/NIN is still in memory.
- Savings wallets have one ledger liability each; archiving is soft and refused while non-zero.
- `POST /webhooks/hepaid` verifies raw-body HMAC (`t=…,v1=…`, constant-time, 300-second window),
  deduplicates on provider event id, persists `webhook_events` as `RECEIVED`, enqueues
  `webhook.process`, and returns 2xx quickly. Replays return 2xx with `queued: false`.
- The worker then ingests the credit (idempotent on provider transaction id), notifies
  `PAY_IN_RECEIVED`, and enqueues `split.run`. Invalid payloads are recorded `FAILED` and
  acknowledged; transient failures retry via job attempts.
- Pay-in mapping is strict (integer kobo, fee ≤ amount, NGN only, sender last four). One provider
  transaction id creates one pay-in and one balanced journal.
- Dev/demo `POST /sandbox/pay-ins/simulate` is clearly labelled: returns `demoOnly: true`,
  `providerFundsMoved: false`, is blocked when `ENABLE_SANDBOX_SIMULATION=false`/production, and
  runs the same ingest + notification + queued split path.

### Phase 3 — Beneficiaries, rules and schedule

- `GET /banks` caches HePaid's NGN bank list for an hour.
- Beneficiary create resolves the account name with HePaid first; responses mask account numbers
  to the last four. Duplicate active accounts return `409 BENEFICIARY_EXISTS`; re-adding an
  archived account revives it; archiving one used by an enabled rule returns
  `409 BENEFICIARY_IN_USE`.
- `PUT /split-rules` atomically replaces the ordered set; array order is priority. Every
  destination is ownership-checked and validated with the shared `validateSplitRules`.
- `POST /split-rules/preview` accepts an unsaved set and gross amount, returns per-line
  requested/allocated kobo, status, skip reason, masked destination labels, remainder and warnings.
- `GET/PUT /split-schedule` stores day 1–28, Lagos timezone and the next 09:00 Lagos occurrence
  (08:00 UTC, no DST), rolling correctly across months and years.

### Phase 4 — Split engine and payouts

- `POST /splits/run` requires an idempotency key and VERIFIED KYC. It snapshots the collection
  balance, loads enabled rules, re-checks destinations, validates and runs the shared allocator in
  a serializable transaction.
- Creates a `SplitRun` plus one item per line (including skipped lines and reasons). Repeating the
  idempotency key returns/resumes the same run.
- **Concurrency fix:** the in-process per-user lock map was replaced with a transaction-scoped
  Postgres advisory lock (`pg_advisory_xact_lock(hashtext('split:' || userId))`), an in-transaction
  cycle-key re-check and retries on serializable/unique conflicts (`P2034`, `P2002`). The
  negative-balance trigger remains the backstop.
- **New:** manual-run idempotency records persist in `idempotency_keys` (24h TTL cleanup) while
  `split_runs.cycle_key` stays the permanent double-spend guard.
- Savings destinations post `SAVINGS_ALLOCATION` and succeed immediately; beneficiary
  destinations create HePaid payouts.
- Transfers reserve a row, post `TRANSFER_INITIATED` and set the item `PROCESSING` before calling
  HePaid. Provider reference and idempotency key derive from the item id.
- Provider result handling:
  - `Succeeded`: transfer/item succeed, no extra journal.
  - `Failed`: return principal and fee, mark item failed.
  - `Reversed`: return principal only, fee stays spent.
  - Timeout/5xx/429/unresolved 409: mark transfer `PROCESSING` with `nextRetryAt`, never reverse an
    unknown outcome.
- **Fee reconciliation:** when the provider's actual fee differs from
  `HEPAID_FEE_ESTIMATE_KOBO`, an append-only `FEE_ADJUSTMENT` journal posts `actual − estimate`
  and `transfers.fee_kobo` is updated. `provider_fee_expense` ends at the actual fee; webhook
  replay posts nothing new. Added to `ledger/postings.ts` and `TransfersService`.
- **Reconciler:** `POST /transfers/:id/refresh` remains; additionally the background
  `TransferReconcilerService` polls due `PENDING/PROCESSING` transfers whose `nextRetryAt <= now`,
  applies `GET /transfers/{ref}` through the same state machine, and records failures with
  exponential backoff (1m, 2m, 4m, 8m, 16m cap). On the 5th attempt it marks `FAILED` with
  `manual_review`, reverses principal + fee and notifies, persisting the terminal attempt count.
- All transitions use the shared transfer state machine; illegal or out-of-order webhooks are
  ignored. Run status aggregates to `COMPLETED`, `PARTIALLY_COMPLETED`, `FAILED` or `PROCESSING`.
- `GET /splits/runs`, `GET /splits/runs/:id` expose run details.

### Phase 5 — Automation, overview and workers

- **One double-run rule (documented in `DESIGN.md` and `README.md`):** a split run is triggered
  only by a pay-in. Webhook/poll ingestion enqueues `split.run` using cycle key
  `payin:<payInId>`. The scheduler never splits an arbitrary collection balance; each tick catches
  up pay-ins still `status='RECEIVED'` via the same `engine.runForPayIn(payInId)`, then advances
  `nextRunAt`. `POST /internal/tick` remains for external cron (constant-time secret check).
- **Durable job queue:** a Postgres `jobs` table (no pg-boss, no Redis, no new runtime dependency)
  with `FOR UPDATE SKIP LOCKED` claiming, dedupe key per queue, retry/backoff/max attempts and
  cleanup. Queues: `webhook.process`, `split.run`. `WorkerService` runs inside the API process when
  `ENABLE_WORKERS=true` (default), ticking every `WORKER_INTERVAL_MS` (default 3000ms).
- **Worker jobs:**
  - drain queued webhook/split jobs;
  - reconcile due transfers (`TransferReconcilerService`);
  - poll stale collection accounts via `GET /virtual-accounts/{ref}/transactions` and ingest unseen
    `Succeeded` credits (`source=POLL`), notify and enqueue `split.run`
    (`PayInPollerService`, `CollectionAccount.lastPolledAt`);
  - reconcile ledger `provider_balance` against `GET /balances.available`, writing a
    `PROVIDER_BALANCE_DRIFT` audit alert on mismatch without auto-correcting the ledger
    (`BalanceReconcilerService`);
  - prune finished/old jobs (`JOB_RETENTION_DAYS`), processed/failed webhooks
    (`WEBHOOK_EVENT_RETENTION_DAYS`), expired rate-limit rows and expired idempotency keys.
- The worker is safe across multiple instances because jobs are claimed with `SKIP LOCKED`;
  advisory locks serialize split runs per user. Integration smoke test booted the full Nest
  application context with PGlite and resolved `WorkerService`.
- `GET /dashboard` composes masked collection account + balance, savings total and wallets,
  schedule, five latest runs and five latest pay-ins.
- `GET /pay-ins` lists credits; `GET /transfers/:id` returns transfer, run and masked recipient.

### Phase 6 — Notifications, receipts, statements and settings

- Notifications for salary received (including simulated), split complete/partial/failed, transfer
  failure, KYC result and rule changes, gated by user preferences; `emailEnabled` separately gates
  mail. Delivery failures are swallowed so notifications never fail a money operation.
- Nodemailer sends escaped HTML/text through `SMTP_*`, lazily creating the transport.
- `GET /notifications` (unread + latest), mark one/all read, `GET/PUT /notifications/preferences`.
- `GET /pay-ins/:id/receipt` returns deterministic `PS-…` JSON receipts with gross, provider fee,
  net, sender last four and split summary.
- **New PDF output:** dependency-free PDF 1.4 writer (`apps/api/src/common/pdf.ts`) producing
  ASCII-safe, paginated documents. Endpoints:
  - `GET /pay-ins/:id/receipt.pdf`
  - `GET /transfers/:id/receipt.pdf`
  - `GET /statements/transactions.pdf?from&to`
- `GET /statements/transactions.csv?from&to` still merges pay-ins and payouts in date order, quotes
  fields, guards formula injection, and streams a download. CSV/PDF share the same row query.
- `GET/PATCH /settings` updates display name and phone; email stays Clerk-owned.

### Phase 7 — Deployment readiness and demo

- `render.yaml`: free Frankfurt API + five-minute cron. Build installs, builds shared and API;
  start runs `prisma migrate deploy` (direct URL) then `node apps/api/dist/main.js`; `/health`.
  Added `ENABLE_WORKERS=true`, `WORKER_INTERVAL_MS=3000`, `WEBHOOK_EVENT_RETENTION_DAYS=30`,
  `JOB_RETENTION_DAYS=7`.
- `main.ts` binds `0.0.0.0` and honours `PORT`.
- Prisma schema declares `directUrl = env("DIRECT_DATABASE_URL")` for Neon.
- `docs/DEPLOYMENT.md`: Neon, Render secrets, worker settings, Vercel, webhook setup, cron, smoke
  checks, rollback, Neon wake-up risk, proof-script step.
- `apps/api/prisma/seed.ts` via `pnpm db:seed`: idempotent demo user, verified KYC, active
  collection account, two wallets, two beneficiaries, four rules, day-25 schedule and a ₦600,000
  credit with a balanced pay-in journal.
- `docs/DEMO.md`, `scripts/demo.sh`, `scripts/tick.sh`.
- `.env.example` updated with worker/cleanup env vars and optional proof inputs.
- `docs/PROOF.md` records executed local evidence, HePaid/Dojah doc checks, and the blocked live
  checklist.

### Stage A/B (new in `1f087eb`) — Verification and reliability

- **A2 local DB verification:** `pnpm verify:db` applies all migrations, runs the seed twice on
  embedded Postgres (PGlite 0.6.3 + pglite-socket over TCP) and proves 9 checks:
  1. seed collection balance is `60,000,000` kobo (₦600,000.00);
  2. seed creates one pay-in and one journal;
  3. seed twice is idempotent;
  4. unbalanced journal fails at COMMIT;
  5. `UPDATE ledger_lines` rejected (append-only);
  6. `DELETE ledger_lines` rejected (append-only);
  7. `UPDATE journal_entries` rejected (append-only);
  8. `DELETE journal_entries` rejected (append-only);
  9. collection debit below zero fails at COMMIT.
- **Testing infrastructure:** `src/testing/db-harness.ts` starts the embedded DB, applies all
  migrations, exposes a Prisma client (`connection_limit=1&pgbouncer=true` to fit the persistent
  PGlite session), and reset helpers. `src/testing/fixtures.ts` provides a fake HePaid client
  (unit-test double), builder for services, and seed helpers.
- **A3 DB integration tests:**
  - `src/integration/splits.integration.test.ts` (10 tests): full split, manual idempotent replay,
    webhook replay, duplicate provider transaction with a new event id, concurrent same-cycle
    runs, credit + scheduler tick one run, scheduler catch-up once, failure reversal principal +
    fee, reversal fee kept, insufficient funds priority truncation, no balance refusal. Updated
    for async webhook processing by draining the worker.
  - `src/integration/authorization.integration.test.ts` (8 tests): cross-user scoping for
    beneficiaries, rules, runs, transfers, pay-ins/receipts, notifications, settings,
    savings/collection and statements.
  - `src/integration/workers.integration.test.ts` (9 tests): queued webhook → worker end-to-end;
    transfer reconciliation to failure + ledger reversal; retry cap → `manual_review` + money
    returned; missed pay-in via `listCredits` → notification → queued split; provider balance
    drift audit without ledger edit; fee adjustment journal idempotence; PDF receipts/statement
    contents; persistent Postgres throttler counters across storage instances; cleanup of
    expired/old rows.
- **A4 partial:** Dojah liveness gate, HePaid endpoint/doc verification and sanitized proof script
  (`pnpm proof:providers`) complete. Live provider/SMTP proof remains blocked without credentials
  and a public tunnel (script currently reports 3 blocked sections).
- **B6:** PDF receipts/statements as above; unit tests for PDF writer.
- **B8:** `PostgresThrottlerStorage` wired into `ThrottlerModule.forRootAsync` in `AppModule`
  using `rate_limit_counters`; `index` on `expires_at` and cleanup in worker. Idempotency records
  in `idempotency_keys` with cleanup.
- **New migrations:**
  - `20261215120000_kyc_liveness` — `kyc_verifications.liveness_score`.
  - `20261215130000_jobs_and_rate_limits` — `jobs` table + `JobStatus` enum,
    `rate_limit_counters`, `collection_accounts.last_polled_at`.
  - `20261215140000_idempotency_keys` — `idempotency_keys`.
- **Env additions:**
  - `ENABLE_WORKERS` (default `true`, production/test validation mindful)
  - `WORKER_INTERVAL_MS` (500..300000, default 3000)
  - `WEBHOOK_EVENT_RETENTION_DAYS` (default 30)
  - `JOB_RETENTION_DAYS` (default 7)
- **Other reliability fix:** `LedgerService` normalizes raw ledger account balance rows through
  `toKobo()` because PGlite returns Prisma Decimal-like objects for bigint aggregates.

---

## 4. Runtime architecture

```
Clerk JWT ──► AuthGuard ──► user-scoped controllers
                              │
        ┌─────────────────────┼──────────────────────────┐
        ▼                     ▼                          ▼
   Accounts/KYC         Rules/Beneficiaries         Splits engine
        │                     │                    advisory lock + cycle key
        ▼                     ▼                          │
   HePaid client        shared allocator          ledger + transfers
        │                                                │
        ▼                                                ▼
   signed webhook ──► webhook_events ──► jobs table ──► WorkerService
   (2xx quickly)       (deduped)        (FOR UPDATE     │
                                         SKIP LOCKED)   ├─ webhook.process → pay-in + split.run
                                                        ├─ split.run → transfers
                                                        ├─ transfer reconciler (backoff)
                                                        ├─ pay-in poller (listCredits)
                                                        ├─ provider balance audit
                                                        └─ cleanup (jobs/webhooks/limits/idempotency)
```

Modules: `auth`, `kyc`, `accounts`, `banks`, `beneficiaries`, `splits` (rules, engine,
scheduler), `transfers`, `payins`, `webhooks`, `sandbox`, `dashboard`, `notifications`,
`settings`, `statements`, `internal`, `jobs` (queue, worker, reconcilers, poller), `ledger`,
`audit`, `prisma`, `config`.

Global providers: validated env, Prisma, audit, ledger, HePaid client, notifications/email,
QueueModule (`JobQueueService`). `JobsModule` is wired in `AppModule` and exports worker services.

---

## 5. Data model changes (new in `1f087eb`)

- `kyc_verifications.liveness_score numeric` (nullable) — stores normalized 0–100 liveness score.
- `jobs`: `id`, `queue`, `payload jsonb`, `dedupe_key` (nullable), `status`
  (`PENDING|PROCESSING|DONE|FAILED`), `attempts`, `max_attempts`, `run_at`, `locked_at`,
  `last_error`, timestamps; indexes for queue/status/run_at and dedupe.
- `rate_limit_counters`: `key` (throttler name + client key), `total_hits`, `expires_at`,
  `blocked_until`, index on `expires_at`.
- `idempotency_keys`: `key` (cycle key), `user_id`, `endpoint`, `resource_id`, timestamps,
  `expires_at`, index on `expires_at`.
- `collection_accounts.last_polled_at` — poller staleness marker.

Existing ledger constraints/triggers and append-only rules remain unchanged and are now actually
exercised by `verify:db`.

---

## 6. API surface

All routes require a Clerk JWT except `/health`, `/webhooks/hepaid` and `/internal/tick`.

| Area | Endpoints |
| --- | --- |
| Health | `GET /health` |
| KYC | `GET /kyc/verifications/me`, `POST /kyc/verifications` |
| Accounts | `GET/POST /accounts/collection`, `GET/POST /accounts/savings`, `PATCH/DELETE /accounts/savings/:id` |
| Banks | `GET /banks` |
| Beneficiaries | `GET/POST /beneficiaries`, `PATCH/DELETE /beneficiaries/:id` |
| Rules | `GET/PUT /split-rules`, `POST /split-rules/preview` |
| Schedule | `GET/PUT /split-schedule` |
| Splits | `POST /splits/run`, `GET /splits/runs`, `GET /splits/runs/:id` |
| Transfers | `GET /transfers/:id`, `POST /transfers/:id/refresh`, `GET /transfers/:id/receipt.pdf` |
| Pay-ins | `GET /pay-ins`, `GET /pay-ins/:id/receipt`, `GET /pay-ins/:id/receipt.pdf` |
| Dashboard | `GET /dashboard` |
| Notifications | `GET /notifications`, `POST /notifications/:id/read`, `POST /notifications/read-all`, `GET/PUT /notifications/preferences` |
| Statements | `GET /statements/transactions.csv`, `GET /statements/transactions.pdf` |
| Settings | `GET/PATCH /settings` |
| Webhooks | `POST /webhooks/hepaid` |
| Sandbox | `POST /sandbox/pay-ins/simulate` (returns `demoOnly: true`, `providerFundsMoved: false`) |
| Internal | `POST /internal/tick` |

OpenAPI is served at `/docs`. Global rate limiting is 100/min via persistent Postgres storage;
KYC is 5/min and sandbox simulation 10/min. Webhooks are exempt (HMAC is the auth).

---

## 7. Money and ledger

All amounts are `bigint` kobo with `NGN`. Journal builders reject unbalanced entries, mixed
currencies, non-positive amounts and missing references. The database repeats these checks.

| Event | Debit | Credit |
| --- | --- | --- |
| Pay-in | `provider_balance` net, `provider_fee_expense` fee | `user:<id>:collection` gross |
| Savings allocation | `user:<id>:collection` | `user:<id>:savings:<wallet>` |
| Transfer initiated | `user:<id>:collection` amount, `provider_fee_expense` fee estimate | `provider_balance` amount + fee estimate |
| Fee adjustment | `provider_fee_expense` difference (if actual > estimate) or reverse as needed | `provider_balance` difference (append-only `FEE_ADJUSTMENT`) |
| Transfer failed | `provider_balance` amount + fee | collection amount, fee expense fee |
| Transfer reversed | `provider_balance` amount | collection amount (fee stays spent) |
| Correction | mirrored entry referencing the original | |

Migration `20261210120100_ledger_invariants` adds deferred triggers that reject unbalanced
journals, forbid UPDATE/DELETE on ledger lines and journal entries, enforce account/line currency,
and stop asset/liability accounts going negative. It also creates the `ledger_account_balances`
view and seeds platform accounts. `pnpm verify:db` confirms these triggers fire at COMMIT and
reject direct mutation.

Unique constraints carry idempotency guarantees: pay-ins by provider transaction id, split runs by
cycle key and pay-in, transfers by provider reference/idempotency key/item, webhooks by provider
event id, beneficiaries by `(user, bank, account)`. Manual idempotency records live in
`idempotency_keys`; cleanup deletes expired records only.

---

## 8. Security and privacy

- No secrets in git. `.env` is ignored; `.env.example` has placeholders only; zod validates env at
  boot and never prints values.
- Test mode enforced by env: `HEPAID_SECRET_KEY` must start with `hp_test_`, webhook secret with
  `whsec_`, sandbox simulation must be off in production, and production cannot use the HePaid
  development host.
- Every query is scoped by the authenticated user id; path ids are never trusted for ownership.
  Cross-user authorization is now DB-tested across all resource endpoints.
- KYC stores only last four digits, ID type and liveness score. Sender account numbers are stored
  only as last four. API responses mask account numbers. Proof script masks account tails.
- Webhooks are verified on raw bytes with constant-time comparison and a 300-second window;
  duplicate deliveries are ignored/deduped; processing happens asynchronously from persisted rows.
- Helmet/CSP, CORS allow-list, global validation and persistent throttling are enabled.
- The internal tick compares its secret in constant time.
- CSV export neutralises spreadsheet formula injection; PDF writer sanitizes/ASCII-escapes text;
  email templates escape HTML.
- Rate-limit counters persist in Postgres, so restarting an instance does not reset limits.

---

## 9. Verification performed

Environment: Node 22.18, pnpm 10.34.9, Windows. `C:` disk space limited; no Docker, no `psql`.

| Check | Result |
| --- | --- |
| Shared tests | **31 passed** (3 files) |
| Shared `tsc` | Clean |
| API tests | **146 passed, 27 files** (includes 18 + 9 DB integration tests) |
| API `tsc` (app + seed) | Clean |
| API build (`tsc -p tsconfig.build.json`) | Clean |
| `pnpm lint` | Clean |
| `prisma validate` | Valid, with `directUrl` |
| `pnpm verify:db` | **9/9 passed** on embedded PGlite |
| Prisma generate after schema changes | Passed |
| Nest application context boot smoke (PGlite) | Passed (`WorkerService` resolved) |
| Provider docs check | HePaid endpoint paths/payloads + Dojah liveness verified 2026-12-15 |
| `pnpm proof:providers` (no credentials) | Ran; 3 sections BLOCKED as expected |
| Live HePaid/Dojah/SMTP proof | **Blocked** — no credentials, no tunnel |
| Hosted Neon/Postgres deployment | **Not run** — no account/credentials |
| Web build/typecheck | **Not run** (`apps/web` uninstalled); root `pnpm typecheck` fails there on missing `@types/node` |
| Playwright | **Not written/run** |
| Render/Vercel deploy | **Not run** |

Note: local DB verification uses PGlite 0.6.3 over a local TCP socket (single connection).
It is real Postgres SQL for migrations, triggers, constraints, seed and Prisma queries, but it
cannot prove true multi-connection isolation/throughput. Concurrency scenarios are exercised
sequentially through real locks/unique constraints on that connection.

Recent test additions (new in `1f087eb`):

- `src/integration/splits.integration.test.ts` — 10 tests.
- `src/integration/authorization.integration.test.ts` — 8 tests.
- `src/integration/workers.integration.test.ts` — 9 tests.
- `src/common/pdf.test.ts` — 2 tests.
- Updated unit tests for Dojah liveness, KYC decisions, scheduler catch-up, engine lock/idempotency.

Remaining warnings observed during concurrent tests: `TransfersService` illegal transition /
split item stays pending logs during interleaved concurrent runs; tests still pass. Worth
hardening if more concurrency paths are added.

---

## 10. Known gaps and risks

1. **Live proof is still outstanding.** The database is now verified locally, but HePaid virtual
   account creation, real Monnify sandbox credit, signed webhook delivery, transfer success/forced
   failure, Dojah liveness/ID match and real SMTP delivery have not been observed with live
   credentials. `docs/PROOF.md` lists the exact steps and `pnpm proof:providers` is ready.
2. **Embedded PGlite, not hosted Postgres.** Single-connection engine; Neon pooling, Render cold
   starts and true multi-instance contention are unverified. Hosted deployment has not run.
3. **Figma/Stage C.** The Figma file is not public and no MCP/screenshots were supplied; the
   Next.js app remains the Phase 0 shell. Clerk sign-in, the 10 screens/flows, TanStack Query,
   react-hook-form + zod, empty/loading/error states, responsive/keyboard/a11y checks and
   Playwright are outstanding. Disk space is constrained.
4. **Email not truly sent.** SMTP is wired and unit-tested with a fake transport; real delivery
   proof is blocked.
5. **Dojah has no webhook.** Verification remains synchronous; timeouts record `FAILED` and users
   can retry.
6. **Commingled provider balance.** Per-user ring-fencing is ledger-only; provider balance
   reconciliation now alerts on drift but does not auto-correct.
7. **Fee estimate edge cases.** Actual fee reconciliation is implemented and tested with a
   positive/negative difference path; live provider fee rules may need observation.
8. **Worker single-loop nature.** `WorkerService` runs in-process per API instance. Jobs are safe
   with `SKIP LOCKED` and advisory locks, but provider call volume/rate limiting (<300 req/min) is
   not yet throttled by a token bucket.
9. **Free-tier wake-up.** Render/Neon sleeping can exceed webhook timeouts; keep the instance warm
   for demos.
10. **Test-mode only.** No live keys, no real disbursement path, no production hardening review.

---

## 11. How to continue (handoff)

### Immediate: close live proof

1. Copy `.env.example` to `.env` (never commit) and fill test credentials:
   - `HEPAID_SECRET_KEY`, `HEPAID_WEBHOOK_SECRET`, `DOJAH_APP_ID`, `DOJAH_SECRET_KEY`, `SMTP_*`,
     Clerk/Neon values.
   - Optional proof inputs: `PROOF_BANK_CODE`, `PROOF_ACCOUNT_NUMBER`, `PROOF_ACCOUNT_NAME`,
     `PROOF_SELFIE_BASE64`, `PROOF_ID_TYPE`, `PROOF_ID_NUMBER`, `PROOF_EMAIL_TO`,
     `PROOF_RUN_TRANSFERS=true`.
2. Run `pnpm proof:providers`, then follow `docs/PROOF.md` for:
   - provisioning a collection account (note Wema `035` number);
   - exposing the API through a free HTTPS tunnel and registering the HePaid webhook;
   - paying the collection account from Monnify's Bank Simulator;
   - confirming webhook 2xx, queued jobs, pay-in, split run, payout statuses;
   - forcing a transfer failure and confirming principal + fee return;
   - confirming Dojah liveness rejection (`LIVENESS_FAILED`) and successful verification;
   - real SMTP delivery.
3. Update `docs/PROOF.md` with sanitized observed outputs.
4. Provision Neon, run `pnpm --filter @paysplit/api db:deploy` / seed, and re-run the DB checks
   against the hosted instance.

### Then: web app (Stage C)

On a machine with sufficient disk space and Figma access/screenshots:

```bash
pnpm install
pnpm --filter @paysplit/web dev
```

Build Clerk sign-in, onboarding/KYC, collection account, beneficiaries, rule builder + preview,
schedule, dashboard, history/detail, notifications, settings and receipts/statements screens
matching the Figma design, with loading/empty/error states, toasts, validation, responsive and
keyboard accessibility. Add Playwright flows and deploy via `render.yaml` + Vercel using
`docs/DEPLOYMENT.md`.

---

## 12. Bottom line

`1f087eb` materially reduces the project's biggest uncertainty: the database, migrations, seed,
ledger triggers and end-to-end money paths are now executed against real Postgres SQL locally,
with 146 API tests and 9/9 verification checks passing. The backend has a coherent async worker,
database-level locking, reconciliation, PDFs and persistent rate limiting. What remains is proof
against live provider/SMTP credentials and hosted Postgres, plus the entire Stage C web app.



screenshot for the the frontend;![alt text](Screenshot_2026-12-15-17-50-29-933_com.android.chrome.jpg) ![alt text](Screenshot_2026-12-15-17-50-35-580_com.android.chrome.jpg) ![alt text](Screenshot_2026-12-15-17-50-39-215_com.android.chrome.jpg) ![alt text](Screenshot_2026-12-15-17-50-48-097_com.android.chrome.jpg) ![alt text](Screenshot_2026-12-15-17-51-07-153_com.android.chrome.jpg) ![alt text](Screenshot_2026-12-15-17-51-15-350_com.android.chrome.jpg) ![alt text](Screenshot_2026-12-15-17-51-22-615_com.android.chrome.jpg) ![alt text](Screenshot_2026-12-15-17-51-35-175_com.android.chrome.jpg) ![alt text](Screenshot_2026-12-15-17-51-42-116_com.android.chrome.jpg) ![alt text](Screenshot_2026-12-15-17-52-05-069_com.android.chrome.jpg) ![alt text](Screenshot_2026-12-15-17-52-13-980_com.android.chrome.jpg) ![alt text](Screenshot_2026-12-15-17-52-19-467_com.android.chrome.jpg) ![alt text](Screenshot_2026-12-15-17-52-29-161_com.android.chrome.jpg) ![alt text](Screenshot_2026-12-15-17-52-49-852_com.android.chrome.jpg) ![alt text](Screenshot_2026-12-15-17-52-57-410_com.android.chrome.jpg) ![alt text](Screenshot_2026-12-15-17-53-21-266_com.android.chrome.jpg) ![alt text](Screenshot_2026-12-15-17-53-32-964_com.android.chrome.jpg) ![alt text](Screenshot_2026-12-15-17-53-39-624_com.android.chrome.jpg) ![alt text](Screenshot_2026-12-15-17-53-50-745_com.android.chrome.jpg) ![alt text](Screenshot_2026-12-15-17-53-55-890_com.android.chrome.jpg) ![alt text](Screenshot_2026-12-15-17-53-59-662_com.android.chrome.jpg) ![alt text](Screenshot_2026-12-15-17-30-05-542_com.android.chrome-1.jpg) ![alt text](Screenshot_2026-12-15-17-32-37-406_com.android.chrome-1.jpg) ![alt text](Screenshot_2026-12-15-17-32-52-877_com.android.chrome-1.jpg) ![alt text](Screenshot_2026-12-15-17-33-01-156_com.android.chrome-1.jpg) ![alt text](Screenshot_2026-12-15-17-34-34-407_com.android.chrome-1.jpg) ![alt text](Screenshot_2026-12-15-17-34-42-899_com.android.chrome-1.jpg) ![alt text](Screenshot_2026-12-15-17-48-23-841_com.android.chrome-1.jpg) ![alt text](Screenshot_2026-12-15-17-50-00-866_com.android.chrome-1.jpg) ![alt text](Screenshot_2026-12-15-17-50-04-335_com.android.chrome-1.jpg) ![alt text](Screenshot_2026-12-15-17-50-10-616_com.android.chrome.jpg) ![alt text](Screenshot_2026-12-15-17-50-17-264_com.android.chrome.jpg)