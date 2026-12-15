# PaySplit

PaySplit splits an incoming salary into savings and payments to beneficiaries automatically, every
pay cycle, and keeps a double-entry record of every kobo.

**Status: backend Stages A4 and B1–B8 implemented locally (profile/onboarding, KYC options,
wallet targets, named rules, unified transactions, dashboard analytics, provider rate limiter,
OpenAPI typed client and tests); Stage A live provider proof, hosted Neon verification and
Stage C Figma-driven Next.js UI remain outstanding.** Test mode only — no real money moves.
What has actually been executed versus blocked is recorded in [`docs/PROOF.md`](docs/PROOF.md).
The design and provider contract are in [`docs/DESIGN.md`](docs/DESIGN.md).

## Stack

| Layer           | Choice                                                                                                       |
| --------------- | ------------------------------------------------------------------------------------------------------------ |
| Monorepo        | pnpm workspaces, TypeScript strict                                                                           |
| Web             | Next.js App Router, Tailwind, shadcn-style primitives, TanStack Query (Phase 1+)                             |
| API             | NestJS REST, zod-validated env, OpenAPI at `/docs`                                                           |
| DB              | PostgreSQL (Neon) + Prisma                                                                                   |
| Queue/scheduler | Durable Postgres `jobs` table (`FOR UPDATE SKIP LOCKED`) + in-process worker, plus external `/internal/tick` |
| Auth            | Clerk                                                                                                        |
| KYC             | Dojah sandbox                                                                                                |
| Payments        | HePaid sandbox                                                                                               |
| Email           | Nodemailer over SMTP                                                                                         |

Deviations from the original brief, and why, are recorded in `docs/DESIGN.md` §1 — notably that
HePaid has no pay-in simulation endpoint, credits virtual accounts into the organisation balance,
and requires BVN/NIN before a virtual account can be reserved.

## Layout

```
apps/api          NestJS API, Prisma schema + migrations
apps/web          Next.js front end (landing shell in Phase 0)
packages/shared   Money, split allocation, state machines (used by API, workers, tests)
packages/api-client  Generated OpenAPI document + typed TS client for the web app
docs/DESIGN.md    Provider contract, ERD, ledger, algorithm, plan
docs/DEPLOYMENT.md  Neon + Render + Vercel deployment runbook
docs/DEMO.md      Seeded demo and sandbox walkthrough
render.yaml       Render web + cron blueprint
scripts/          demo.sh, tick.sh
```

## Auth and KYC (Phase 1)

Every route is protected by a global Clerk guard except `@Public()` ones (`/health`, future
webhooks and the internal tick). The guard verifies the session JWT against the Clerk JWKS
(issuer and optional `azp` allow-list), provisions the local user on first sight, and attaches
`request.user`. Every query is scoped by that user id.

| Endpoint                    | Purpose                                                                             |
| --------------------------- | ----------------------------------------------------------------------------------- |
| `GET /profile`              | Profile fields, onboarding step and checklist progress                              |
| `PATCH /profile`            | Update name/phone, employer, expected salary/payday, verification country/location  |
| `GET /onboarding/checklist` | Persisted checklist (profile, KYC, collection, wallet, beneficiary, rule, schedule) |
| `GET /kyc/options`          | Supported IDs (`BVN`, `NIN`) and clearly marked unsupported international IDs       |
| `GET /kyc/verifications/me` | Current status: `NOT_STARTED`, `PENDING`, `VERIFIED`, `FAILED`                      |
| `POST /kyc/verifications`   | `{ idType, idNumber, selfieImage }` → Dojah selfie match; 5/min                     |

KYC calls `POST /api/v1/kyc/{bvn|nin}/verify` on Dojah synchronously with the selfie match
threshold. Only the status, provider reference, ID type and last four digits are stored; the
BVN/NIN, selfie and provider response are never persisted or logged. Sandbox values: BVN
`22222222222`, NIN `70123456789`. Passport and driver's licence submissions return
`422 KYC_ID_TYPE_NOT_SUPPORTED` rather than calling a fabricated endpoint; the UI should use
`GET /kyc/options` to show their unsupported state. Updating `expectedPayday` in the profile
creates/updates the pay schedule for that day.

Money-moving endpoints must use `DisbursementGuard` (or `DISBURSEMENT_GATE`), which throws
`403 KYC_REQUIRED` unless the user's KYC is `VERIFIED`. The check lives on the server; the UI
cannot bypass it.

## Accounts and pay-ins (Phase 2)

| Endpoint                         | Purpose                                                                                   |
| -------------------------------- | ----------------------------------------------------------------------------------------- |
| `POST /accounts/collection`      | Reserve the user's HePaid virtual account (`{ idType, idNumber }`, verified KYC required) |
| `GET /accounts/collection`       | Account details plus the ledger-derived balance                                           |
| `GET /accounts/savings`          | Wallets with balance, type, purpose, target and target progress                           |
| `POST /accounts/savings`         | Create a wallet (`{ name, type?, purpose?, targetKobo? }`)                                |
| `PATCH /accounts/savings/:id`    | Update name, type (`SAVINGS\|BILLS\|GOAL`), purpose or target                             |
| `DELETE /accounts/savings/:id`   | Archive an empty wallet                                                                   |
| `POST /webhooks/hepaid`          | Signed provider webhook (raw body, HMAC-SHA256, 5-minute window)                          |
| `POST /sandbox/pay-ins/simulate` | Dev-only salary credit through the real pay-in handler                                    |

A verified KYC submission automatically provisions the collection account while the BVN/NIN is
still in memory; `POST /accounts/collection` retries it. The account reference is
`ps_col_<userId>` and the write uses a stable `Idempotency-Key`, so a retry or a duplicate
provider response cannot create a second account. The Wema (`035`) number is preferred because
it is the one Monnify's Bank Simulator can pay.

`virtual_account.credited` webhooks are verified on the raw bytes, deduplicated on the provider
event id, persisted in `webhook_events` and acknowledged quickly (2xx); a durable `webhook.process`
job is enqueued. The worker then ingests the credit (idempotent on provider transaction id) and
enqueues `split.run`. One provider transaction id maps to one pay-in row; the pay-in and its
balanced ledger entry are written in one transaction (debit provider balance net plus fee
expense, credit the user's collection liability with gross). Invalid payloads are recorded as
`FAILED` and acknowledged, so the provider stops retrying; transient database failures return
503 and are retried. Replays return 2xx with `queued: false`.

The sandbox simulator is clearly labelled demo-only, blocked in production, returns
`demoOnly: true` and `providerFundsMoved: false`, and runs the same ingest + notification +
queued split path with a synthetic transaction id. It is not a provider pay-in: for a real
sandbox credit, send the collection account's Wema number money from Monnify's Bank Simulator.
`GET /accounts/collection` and the simulator are scoped to the authenticated user.

## Beneficiaries, rules and schedule (Phase 3)

| Endpoint                    | Purpose                                                            |
| --------------------------- | ------------------------------------------------------------------ |
| `GET /banks`                | Payout bank list (cached for an hour)                              |
| `GET /beneficiaries`        | Active recipients, masked account numbers                          |
| `POST /beneficiaries`       | `{ bankCode, accountNumber, label? }` → provider name enquiry      |
| `PATCH /beneficiaries/:id`  | Rename a recipient                                                 |
| `DELETE /beneficiaries/:id` | Archive an unused recipient                                        |
| `GET /split-rules`          | Rules in funding order                                             |
| `PUT /split-rules`          | Replace all named rules atomically; array order becomes priority   |
| `POST /split-rules/preview` | Run an unsaved rule set against a salary; lines include `ruleName` |
| `GET /split-schedule`       | Current schedule (or `null`)                                       |
| `PUT /split-schedule`       | `{ dayOfMonth: 1–28, enabled }`, Lagos time                        |

Adding a recipient resolves the account name with HePaid before saving it; the full account
number is stored for payouts but list/create responses return only the last four digits.
Re-adding an archived account revives it, and an active duplicate returns
`409 BENEFICIARY_EXISTS`. Archiving is refused with `409 BENEFICIARY_IN_USE` while an enabled
rule still points at the recipient.

Every rule requires a `name`. Rule writes are a single atomic replace, so the stored set is
never half-updated and can be replaced after historical runs: run items snapshot `sourceRuleId`
and `ruleName`, while `rule_id` is nullable with `ON DELETE SET NULL`. Array order is the
funding priority; every beneficiary and savings wallet is ownership-checked, and the set is
validated with the same `validateSplitRules` the engine will use (percentages of gross, total
≤ 100%, fixed ≥ ₦1, unique priorities). `POST /split-rules/preview` accepts a draft set and a
`grossKobo` amount, returns per-line `requestedKobo`/`amountKobo`/`status`/`skipReason`, the
unallocated remainder, and allocator warnings. It does not write anything.

The schedule stores `dayOfMonth`, `enabled`, `nextRunAt` and `Africa/Lagos`. Salary day runs at
09:00 local time (08:00 UTC); saving recomputes the next occurrence, rolling to the next month
when this month's run has passed. Days are limited to 1–28 so every month is valid.

## Split engine and payouts (Phase 4)

| Endpoint                      | Purpose                                                                           |
| ----------------------------- | --------------------------------------------------------------------------------- |
| `POST /splits/run`            | Split the current collection balance; requires `Idempotency-Key` and VERIFIED KYC |
| `GET /splits/runs`            | Recent runs with item and transfer statuses                                       |
| `GET /splits/runs/:id`        | One run                                                                           |
| `POST /transfers/:id/refresh` | Poll HePaid for a transfer and apply the result                                   |

A manual run snapshots the collection balance, loads the enabled rules, and runs the same
`allocate` used by preview. It creates a `SplitRun` plus one item per rule inside a serializable
transaction, then executes the items: savings destinations move money by an internal ledger
entry (`collection` → `savings:<wallet>`), and beneficiary destinations create a HePaid transfer.
Skipped lines are recorded with their reason, and the unallocated remainder stays in the
collection account. Array order from the rule builder is the funding order.

The run cycle key is derived from the user and the `Idempotency-Key`, so retries return the same
run instead of paying twice. A transaction-scoped Postgres advisory lock
(`pg_advisory_xact_lock(hashtext('split:' || userId))`), an in-transaction cycle-key re-check and
serializable retries serialize runs across API instances; the negative-balance trigger remains
the backstop. Manual idempotency records are persisted in `idempotency_keys` (24h TTL cleanup)
while `split_runs.cycle_key` stays the permanent double-spend guard.

Transfers are written before the provider call: a `PENDING` transfer row, the initiation journal
(debit collection + fee expense, credit provider balance) and the item's `PROCESSING` state are
committed first. The provider reference and idempotency key are derived from the item id, so a
retry cannot double-pay. Results apply through the shared transfer state machine:

| Provider result | Transfer           | Item         | Ledger                                             |
| --------------- | ------------------ | ------------ | -------------------------------------------------- |
| `Succeeded`     | `SUCCEEDED`        | `SUCCEEDED`  | unchanged (already posted)                         |
| `Failed`        | `FAILED`           | `FAILED`     | principal + fee returned to collection/fee expense |
| `Reversed`      | `REVERSED`         | `REVERSED`   | principal returned; fee stays spent                |
| timeout / 5xx   | stays `PROCESSING` | `PROCESSING` | none — never reverse an unknown outcome            |

If the provider's actual fee differs from `HEPAID_FEE_ESTIMATE_KOBO`, an append-only
`FEE_ADJUSTMENT` journal posts the difference and `transfers.fee_kobo` is updated; replays do
not post twice. `transfer.succeeded`, `transfer.failed` and `transfer.reversed` webhooks reuse
the same path, and illegal or out-of-order transitions are ignored. Run status is recomputed
from its items (`COMPLETED`, `PARTIALLY_COMPLETED`, `FAILED`, or still `PROCESSING`).

A reconciler worker polls due `PENDING/PROCESSING` transfers with backoff (1m, 2m, 4m, 8m, 16m)
up to 5 attempts, then marks the transfer `FAILED` (`manual_review`), returns principal + fee to
the collection and notifies the user. Transfers and webhooks are processed by the worker queue.
Outbound provider calls pass through an in-process token bucket + concurrency gate
(`HEPAID_RATE_LIMIT_PER_MIN`, default 240 and capped at 300; `HEPAID_MAX_CONCURRENCY`,
default 4). A provider `429` with `Retry-After` penalizes the limiter and surfaces
`rate_limited` with `retryAfterMs`. Item claims and transfer transitions use conditional
`updateMany` claims so duplicate webhooks/workers are idempotent no-ops.

## Automation and overview (Phase 5)

| Endpoint                | Purpose                                                                                           |
| ----------------------- | ------------------------------------------------------------------------------------------------- |
| `POST /internal/tick`   | Run due schedules; `x-internal-tick-secret` header                                                |
| `GET /dashboard`        | Collection, wallet total, next split, salary, salary distribution, cash flow, recent pay-ins/runs |
| `GET /transactions`     | Unified pay-in/transfer/wallet-allocation feed with filters and cursor pagination                 |
| `GET /transactions/:id` | One transaction with timeline and ledger entries                                                  |
| `GET /pay-ins`          | Recent salary credits (`?limit=1–50`)                                                             |
| `GET /transfers/:id`    | Transfer detail with recipient and run                                                            |

**One double-run rule:** a split run is triggered only by a pay-in. Webhooks ingest the pay-in
and enqueue `split.run` with cycle key `payin:<payInId>`; the worker executes the split and the
pay-in is deduplicated by provider transaction id, so replays are harmless. If the user has no
rules the run is skipped and the pay-in stays in the collection account.

`POST /internal/tick` is public but requires the shared `INTERNAL_TICK_SECRET` compared in
constant time. Each tick finds enabled schedules whose `nextRunAt` is due (up to 25) and calls
the same `runForPayIn` path for any pay-in of that cycle still `status='RECEIVED'` (same
`payin:<payInId>` cycle key), then advances `nextRunAt` to the next occurrence after now. The
scheduler never splits an arbitrary collection balance, and missing ticks/months catches up
once instead of replaying every missed period.

`ENABLE_WORKERS=true` starts an in-process loop (interval `WORKER_INTERVAL_MS`) that drains the
`jobs` table (`webhook.process`, `split.run`), reconciles due transfers, polls stale collection
accounts via `listCredits` to recover missed pay-ins, reconciles provider balance against the
ledger (audit alert only, no auto-correction), and periodically prunes finished jobs, expired
rate-limit counters, expired idempotency keys and old processed webhook payloads.

`GET /dashboard` composes the collection account (masked number), summed savings balances, the
schedule, the five latest runs and five latest pay-ins, plus `totalWalletBalanceKobo`,
`nextExpectedSplitDate`, salary details, the latest salary's per-destination distribution
(kobo + basis points), 30/90-day cash flow and last-salary outflow. History and detail
endpoints scope every query by the authenticated user.

`GET /transactions` merges pay-ins, payouts and savings allocations into one newest-first feed
with `type`, `status`, `from`, `to`, `destinationType`, `destinationId`, `cursor` and `limit`
(1–100). The opaque cursor is a `(occurredAt, id)` pair; `nextCursor` is null on the last page.
Detail returns status timeline events and the related ledger entries.

## Notifications, email, receipts and settings (Phase 6)

| Endpoint                                   | Purpose                                                |
| ------------------------------------------ | ------------------------------------------------------ |
| `GET /notifications`                       | Latest notifications and unread count (`?limit=1–100`) |
| `POST /notifications/:id/read`             | Mark one read                                          |
| `POST /notifications/read-all`             | Mark all read                                          |
| `GET/PUT /notifications/preferences`       | In-app and email preferences                           |
| `GET /pay-ins/:id/receipt`                 | JSON receipt for a salary credit and its split         |
| `GET /pay-ins/:id/receipt.pdf`             | PDF salary receipt                                     |
| `GET /transfers/:id/receipt.pdf`           | PDF payout receipt                                     |
| `GET /statements/transactions.csv?from&to` | Download pay-ins and payouts as CSV                    |
| `GET /statements/transactions.pdf?from&to` | Download pay-ins and payouts as PDF                    |
| `GET/PATCH /settings`                      | Display name and phone                                 |

Notifications are created for salary received, split completed/partially completed/failed,
transfer failed, KYC result and rule changes. Each category is gated by the user's preferences,
and `emailEnabled` gates the matching email. Delivery is a side effect: the notification service
swallows/logs failures, and an SMTP outage can never fail a split or webhook. Email is sent with
Nodemailer using the `SMTP_*` settings, with the title/body escaped into a minimal HTML template.

Receipts are deterministic (`PS-<pay-in id prefix>`) and include gross, provider fee, net, sender
last four and the split run summary; the sender's full account number is never stored. Statements
stream a quoted CSV with ISO timestamps and kobo integers, support an optional `from`/`to` window
and neutralise spreadsheet formula injection. PDF receipts/statements are produced by a small
dependency-free PDF 1.4 writer (`apps/api/src/common/pdf.ts`, ASCII-safe, paginated). Profile
settings cover the fields PaySplit owns; the email address stays with Clerk.

## Prerequisites

- Node.js >= 22
- pnpm 10.34.9 (`npm i -g pnpm@10.34.9`)
- A PostgreSQL database (Neon free tier works). Docker is optional.

## Setup

```bash
cp .env.example .env          # fill in; never commit .env
pnpm install
pnpm --filter @paysplit/shared build
pnpm db:generate              # prisma client
pnpm db:migrate               # creates schema + ledger triggers
pnpm db:seed                  # optional demo user, rules, wallets and credit
```

Run:

```bash
pnpm dev:api                  # http://localhost:3001, OpenAPI at /docs
pnpm dev:web                  # http://localhost:3000
```

## Scripts

| Command                                   | What it does                                                                                                                                                                                                         |
| ----------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `pnpm test`                               | All tests (unit, property, DB integration via embedded PGlite)                                                                                                                                                       |
| `pnpm typecheck`                          | Strict TypeScript across packages                                                                                                                                                                                    |
| `pnpm lint` / `pnpm format`               | ESLint / Prettier                                                                                                                                                                                                    |
| `pnpm build`                              | Build shared, API and web                                                                                                                                                                                            |
| `pnpm db:generate`                        | Prisma client                                                                                                                                                                                                        |
| `pnpm db:migrate`                         | Apply migrations                                                                                                                                                                                                     |
| `pnpm db:seed`                            | Idempotent demo data (user, wallets, rules, schedule, ₦600,000 credit)                                                                                                                                               |
| `pnpm verify:db`                          | Apply all migrations + run seed twice and prove 9 ledger/trigger checks on PGlite; set `VERIFY_DATABASE_URL` (or `ALLOW_REMOTE_VERIFY=true` with `DATABASE_URL`) to run against a disposable hosted Postgres instead |
| `pnpm openapi:generate`                   | Regenerate `packages/api-client/openapi.json` and the operation map; CI fails if stale                                                                                                                               |
| `pnpm proof:providers`                    | Sanitized live HePaid/Dojah/SMTP proof checks (reports BLOCKED when credentials are absent)                                                                                                                          |
| `pnpm --filter @paysplit/api db:validate` | Validate the Prisma schema                                                                                                                                                                                           |

## Deployment and demo

- [`docs/DEPLOYMENT.md`](docs/DEPLOYMENT.md) — Neon, Render (`render.yaml`), Vercel, secrets,
  migrations, HePaid webhook setup, cron for `/internal/tick`, smoke checks and rollback.
- [`docs/DEMO.md`](docs/DEMO.md) — seeded walkthrough, real Monnify simulator flow and curl calls.
- `scripts/demo.sh` and `scripts/tick.sh` — runnable helpers for a local demo and a cron tick.

The API honours Render's `PORT`, binds `0.0.0.0`, and runs `prisma migrate deploy` (through
`DIRECT_DATABASE_URL`) before starting. The blueprint schedules a five-minute tick; missing a tick
is safe because the scheduler catches up from `nextRunAt`.

## Environment variables (names only)

`NODE_ENV`, `LOG_LEVEL`, `API_PORT`, `API_PUBLIC_URL`, `WEB_ORIGIN`, `DATABASE_URL`,
`DIRECT_DATABASE_URL`, `CLERK_SECRET_KEY`, `CLERK_PUBLISHABLE_KEY`, `CLERK_JWKS_URL`,
`NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY`, `HEPAID_BASE_URL`, `HEPAID_SECRET_KEY`,
`HEPAID_WEBHOOK_SECRET`, `HEPAID_FEE_ESTIMATE_KOBO`, `HEPAID_RATE_LIMIT_PER_MIN`,
`HEPAID_MAX_CONCURRENCY`, `DOJAH_BASE_URL`, `DOJAH_APP_ID`, `DOJAH_SECRET_KEY`, `SMTP_HOST`,
`SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, `SMTP_FROM`, `INTERNAL_TICK_SECRET`,
`ENABLE_SANDBOX_SIMULATION`, `ENABLE_WORKERS`, `WORKER_INTERVAL_MS`,
`WEBHOOK_EVENT_RETENTION_DAYS`, `JOB_RETENTION_DAYS`, `VERIFY_DATABASE_URL`,
`REMOTE_TEST_DATABASE_URL`.

All are validated with zod at API boot; the process refuses to start on a missing or malformed
value and never prints the value. `.env.example` contains placeholders only. Production secrets
belong in the host dashboard (Vercel/Render), never in the repo.

## Money, ledger and idempotency (implemented in Phase 0)

- All amounts are `bigint` kobo with an explicit currency. `packages/shared/src/money.ts` has no
  float path and parses/format without `Number` arithmetic.
- Split allocation is pure: percentages of gross with floor, leftover kobo by largest remainder
  (tie-break priority), fixed amounts exact, funding truncated strictly by priority, unallocated
  remainder left in the collection account.
- Double-entry postings are built and balanced in `apps/api/src/ledger/postings.ts`; the migration
  adds deferred constraint triggers that reject unbalanced entries, forbid UPDATE/DELETE on
  `ledger_lines`, and stop asset/liability accounts going negative.
- Transfer/run/KYC state machines are shared, so a provider webhook cannot move an item through an
  illegal transition.

## Testing

Current suite (`pnpm --filter @paysplit/api test`): **29 test files passed, 160 tests passed**
(plus one remote-only race file skipped locally), and the shared package tests. CI also starts a
real Postgres service, applies migrations, runs the
`REMOTE_TEST_DATABASE_URL` two-connection race test and checks the generated API client is not
stale.

- `shared` — Money (precision, parsing, formatting), allocation (worked example, rounding,
  priority shortfall, provider minimum, 500-case property test), state machines.
- `api` — ledger postings and pay-in journal balance, HePaid webhook HMAC (tampering, wrong
  secret, stale timestamp), credit-event mapping, pay-in idempotency, collection-account gating
  and duplicate recovery, savings archive rules, beneficiary name enquiry/duplicate/archive
  rules, rule ownership and shared-allocation validation, preview amounts and masking, schedule
  next-run math, split-run planning and idempotency, transfer mapping, failure/reversal journals
  and run aggregation, automatic pay-in runs, scheduler catch-up and advancement, notification
  preference gating and email escaping, CSV/PDF output, env validation, Clerk guard and profile
  mapping, Dojah client with liveness, KYC decisions/PII minimisation, disbursement gate.
- **DB integration (embedded real Postgres via PGlite)** — full split runs, idempotent replay,
  webhook replay, concurrent same-cycle runs, scheduler catch-up, transfer failure/reversal,
  insufficient funds, cross-user authorization across every resource, queued webhook → worker
  processing, transfer reconciler success/failure/max-attempts, missed pay-in poller, provider
  balance drift alert, fee adjustment journal, PDF receipts/statements, Postgres rate-limit
  persistence and TTL cleanup. `pnpm verify:db` additionally proves migrations, seed
  ₦600,000.00 balance, seed idempotency, unbalanced journal rejection, append-only ledger and
  negative-balance rejection (9/9). See [`docs/PROOF.md`](docs/PROOF.md).

`prisma validate` passes. Playwright flows remain blocked on the unbuilt web app.

## Known limitations

- **Live provider/SMTP proof is blocked in this environment.** No HePaid/Dojah/SMTP/Clerk/Neon
  credentials, no public tunnel and no hosted Postgres account were available. HePaid/Dojah
  endpoints were checked against current docs and `pnpm proof:providers` is ready, but no live
  sandbox credit, signed webhook delivery, transfer or real email has been executed here. See
  [`docs/PROOF.md`](docs/PROOF.md) for the exact checklist and how to capture sanitized evidence.
- **Local database verification uses embedded PGlite**, not Neon. It is real Postgres SQL
  (migrations, triggers, constraints, seed idempotency all pass), but single-connection locally.
  A two-connection race test is wired for CI's Postgres service via `REMOTE_TEST_DATABASE_URL`;
  hosted Neon execution remains unverified until credentials are supplied.
- **No hosted deployment has been executed.** `render.yaml` and `docs/DEPLOYMENT.md` are updated
  for the worker env vars but no Render/Neon deployment, webhook tunnel or external cron has run.
- **Stage C web app is not built.** The Figma file is not public and no MCP/screenshots were
  available; `apps/web` remains the Phase 0 shell. The typed client is ready in
  `packages/api-client`, but Clerk sign-in, the 10 screens, TanStack Query, forms and Playwright
  flows are still outstanding, and the development disk has limited free space.
- **Email has never been sent for real.** Nodemailer is wired to `SMTP_*` and unit-tested with a
  fake transport; delivery remains a side effect that never fails a webhook/split. Test mode keys
  and a sandbox mailbox are required for live proof.
- **Dojah has no webhook in this build.** Verification is synchronous, so there is no pending
  webhook to reconcile; a timeout is recorded as `FAILED` with a provider error code and the user
  can retry. Liveness is required before `VERIFIED` (`LIVENESS_FAILED`).
- **Figma screens were not supplied**, so `apps/web` uses baseline shadcn-compatible tokens in
  `app/globals.css`.
