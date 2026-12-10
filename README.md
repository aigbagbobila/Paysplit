# PaySplit

PaySplit splits an incoming salary into savings and payments to beneficiaries automatically, every
pay cycle, and keeps a double-entry record of every kobo.

**Status: Phase 7 deployment readiness (Render blueprint, seed, demo script, deployment docs).**
Test mode only — no real money moves. The design and provider contract are in
[`docs/DESIGN.md`](docs/DESIGN.md). The Next.js app is still the Phase 0 shell (auth, KYC and
account UI are next), so the web deployment and Playwright pass remain outstanding.

## Stack

| Layer | Choice |
| --- | --- |
| Monorepo | pnpm workspaces, TypeScript strict |
| Web | Next.js App Router, Tailwind, shadcn-style primitives, TanStack Query (Phase 1+) |
| API | NestJS REST, zod-validated env, OpenAPI at `/docs` |
| DB | PostgreSQL (Neon) + Prisma |
| Queue/scheduler | pg-boss on the same Postgres (planned Phase 4) |
| Auth | Clerk |
| KYC | Dojah sandbox |
| Payments | HePaid sandbox |
| Email | Nodemailer over SMTP |

Deviations from the original brief, and why, are recorded in `docs/DESIGN.md` §1 — notably that
HePaid has no pay-in simulation endpoint, credits virtual accounts into the organisation balance,
and requires BVN/NIN before a virtual account can be reserved.

## Layout

```
apps/api          NestJS API, Prisma schema + migrations
apps/web          Next.js front end (landing shell in Phase 0)
packages/shared   Money, split allocation, state machines (used by API, workers, tests)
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

| Endpoint | Purpose |
| --- | --- |
| `GET /kyc/verifications/me` | Current status: `NOT_STARTED`, `PENDING`, `VERIFIED`, `FAILED` |
| `POST /kyc/verifications` | `{ idType: "BVN" \| "NIN", idNumber, selfieImage }` → Dojah selfie match; 5/min |

KYC calls `POST /api/v1/kyc/{bvn|nin}/verify` on Dojah synchronously with the selfie match
threshold. Only the status, provider reference, ID type and last four digits are stored; the
BVN/NIN, selfie and provider response are never persisted or logged. Sandbox values: BVN
`22222222222`, NIN `70123456789`.

Money-moving endpoints must use `DisbursementGuard` (or `DISBURSEMENT_GATE`), which throws
`403 KYC_REQUIRED` unless the user's KYC is `VERIFIED`. The check lives on the server; the UI
cannot bypass it.

## Accounts and pay-ins (Phase 2)

| Endpoint | Purpose |
| --- | --- |
| `POST /accounts/collection` | Reserve the user's HePaid virtual account (`{ idType, idNumber }`, verified KYC required) |
| `GET /accounts/collection` | Account details plus the ledger-derived balance |
| `GET /accounts/savings` | Savings wallets with balances |
| `POST /accounts/savings` | Create a wallet (`{ name }`) |
| `PATCH /accounts/savings/:id` | Rename a wallet |
| `DELETE /accounts/savings/:id` | Archive an empty wallet |
| `POST /webhooks/hepaid` | Signed provider webhook (raw body, HMAC-SHA256, 5-minute window) |
| `POST /sandbox/pay-ins/simulate` | Dev-only salary credit through the real pay-in handler |

A verified KYC submission automatically provisions the collection account while the BVN/NIN is
still in memory; `POST /accounts/collection` retries it. The account reference is
`ps_col_<userId>` and the write uses a stable `Idempotency-Key`, so a retry or a duplicate
provider response cannot create a second account. The Wema (`035`) number is preferred because
it is the one Monnify's Bank Simulator can pay.

`virtual_account.credited` webhooks are verified on the raw bytes, deduplicated on the provider
event id, and stored in `webhook_events`. One provider transaction id maps to one pay-in row; the
pay-in and its balanced ledger entry are written in one transaction (debit provider balance net
plus fee expense, credit the user's collection liability with gross). Invalid payloads are
recorded as `FAILED` and acknowledged, so the provider stops retrying; transient database
failures return 503 and are retried.

The sandbox simulator runs the same mapping and ledger path with a synthetic transaction id and
reports `providerFundsMoved: false`. It is not a provider pay-in: for a real sandbox credit, send
the collection account's Wema number money from Monnify's Bank Simulator. `GET /accounts/collection`
and the simulator are scoped to the authenticated user.

## Beneficiaries, rules and schedule (Phase 3)

| Endpoint | Purpose |
| --- | --- |
| `GET /banks` | Payout bank list (cached for an hour) |
| `GET /beneficiaries` | Active recipients, masked account numbers |
| `POST /beneficiaries` | `{ bankCode, accountNumber, label? }` → provider name enquiry |
| `PATCH /beneficiaries/:id` | Rename a recipient |
| `DELETE /beneficiaries/:id` | Archive an unused recipient |
| `GET /split-rules` | Rules in funding order |
| `PUT /split-rules` | Replace all rules; array order becomes priority |
| `POST /split-rules/preview` | Run an unsaved rule set against a salary |
| `GET /split-schedule` | Current schedule (or `null`) |
| `PUT /split-schedule` | `{ dayOfMonth: 1–28, enabled }`, Lagos time |

Adding a recipient resolves the account name with HePaid before saving it; the full account
number is stored for payouts but list/create responses return only the last four digits.
Re-adding an archived account revives it, and an active duplicate returns
`409 BENEFICIARY_EXISTS`. Archiving is refused with `409 BENEFICIARY_IN_USE` while an enabled
rule still points at the recipient.

Rule writes are a single atomic replace, so the stored set is never half-updated. Array order is
the funding priority; every beneficiary and savings wallet is ownership-checked, and the set is
validated with the same `validateSplitRules` the engine will use (percentages of gross, total
≤ 100%, fixed ≥ ₦1, unique priorities). `POST /split-rules/preview` accepts a draft set and a
`grossKobo` amount, returns per-line `requestedKobo`/`amountKobo`/`status`/`skipReason`, the
unallocated remainder, and allocator warnings. It does not write anything.

The schedule stores `dayOfMonth`, `enabled`, `nextRunAt` and `Africa/Lagos`. Salary day runs at
09:00 local time (08:00 UTC); saving recomputes the next occurrence, rolling to the next month
when this month's run has passed. Days are limited to 1–28 so every month is valid.

## Split engine and payouts (Phase 4)

| Endpoint | Purpose |
| --- | --- |
| `POST /splits/run` | Split the current collection balance; requires `Idempotency-Key` and VERIFIED KYC |
| `GET /splits/runs` | Recent runs with item and transfer statuses |
| `GET /splits/runs/:id` | One run |
| `POST /transfers/:id/refresh` | Poll HePaid for a transfer and apply the result |

A manual run snapshots the collection balance, loads the enabled rules, and runs the same
`allocate` used by preview. It creates a `SplitRun` plus one item per rule inside a serializable
transaction, then executes the items: savings destinations move money by an internal ledger
entry (`collection` → `savings:<wallet>`), and beneficiary destinations create a HePaid transfer.
Skipped lines are recorded with their reason, and the unallocated remainder stays in the
collection account. Array order from the rule builder is the funding order.

The run cycle key is derived from the user and the `Idempotency-Key`, so retries return the same
run instead of paying twice. Runs are serialized per user in-process, and the database's
negative-balance trigger remains the backstop.

Transfers are written before the provider call: a `PENDING` transfer row, the initiation journal
(debit collection + fee expense, credit provider balance) and the item's `PROCESSING` state are
committed first. The provider reference and idempotency key are derived from the item id, so a
retry cannot double-pay. Results apply through the shared transfer state machine:

| Provider result | Transfer | Item | Ledger |
| --- | --- | --- | --- |
| `Succeeded` | `SUCCEEDED` | `SUCCEEDED` | unchanged (already posted) |
| `Failed` | `FAILED` | `FAILED` | principal + fee returned to collection/fee expense |
| `Reversed` | `REVERSED` | `REVERSED` | principal returned; fee stays spent |
| timeout / 5xx | stays `PROCESSING` | `PROCESSING` | none — never reverse an unknown outcome |

`transfer.succeeded`, `transfer.failed` and `transfer.reversed` webhooks reuse the same path, and
illegal or out-of-order transitions are ignored. Run status is recomputed from its items
(`COMPLETED`, `PARTIALLY_COMPLETED`, `FAILED`, or still `PROCESSING`).

## Automation and overview (Phase 5)

| Endpoint | Purpose |
| --- | --- |
| `POST /internal/tick` | Run due schedules; `x-internal-tick-secret` header |
| `GET /dashboard` | Collection balance, savings total, next run, recent pay-ins/runs |
| `GET /pay-ins` | Recent salary credits (`?limit=1–50`) |
| `GET /transfers/:id` | Transfer detail with recipient and run |

When a `virtual_account.credited` webhook is ingested, the engine immediately plans and executes a
run with cycle key `payin:<payInId>`, gross equal to the pay-in, and marks the pay-in
`SPLIT_TRIGGERED`. Retries are harmless: the pay-in is deduplicated by provider transaction id and
the run by its cycle key. If the user has no rules or no balance the automatic run is skipped and
the pay-in stays in the collection account; a provider or database error fails the webhook so
HePaid retries it. Transfers run inline, so a slow provider uses part of the 10-second webhook
budget.

`POST /internal/tick` is public but requires the shared `INTERNAL_TICK_SECRET` compared in
constant time. Each tick finds enabled schedules whose `nextRunAt` is due (up to 25), runs one
split per schedule for the latest due cycle, then moves `nextRunAt` to the next occurrence after
now. Missing several months therefore catches up with a single run instead of replaying every
missed month. The tick is designed for an external cron; no pg-boss worker is installed.

`GET /dashboard` composes the collection account (masked number), summed savings balances, the
schedule, the five latest runs and five latest pay-ins. History and detail endpoints scope every
query by the authenticated user.

## Notifications, email, receipts and settings (Phase 6)

| Endpoint | Purpose |
| --- | --- |
| `GET /notifications` | Latest notifications and unread count (`?limit=1–100`) |
| `POST /notifications/:id/read` | Mark one read |
| `POST /notifications/read-all` | Mark all read |
| `GET/PUT /notifications/preferences` | In-app and email preferences |
| `GET /pay-ins/:id/receipt` | Receipt for a salary credit and its split |
| `GET /statements/transactions.csv?from&to` | Download pay-ins and payouts as CSV |
| `GET/PATCH /settings` | Display name and phone |

Notifications are created for salary received, split completed/partially completed/failed,
transfer failed, KYC result and rule changes. Each category is gated by the user's preferences,
and `emailEnabled` gates the matching email. Delivery is a side effect: the notification service
swallows/logs failures, and an SMTP outage can never fail a split or webhook. Email is sent with
Nodemailer using the `SMTP_*` settings, with the title/body escaped into a minimal HTML template.

Receipts are deterministic (`PS-<pay-in id prefix>`) and include gross, provider fee, net, sender
last four and the split run summary; the sender's full account number is never stored. Statements
stream a quoted CSV with ISO timestamps and kobo integers, support an optional `from`/`to` window
and neutralise spreadsheet formula injection. Profile settings cover the fields PaySplit owns;
the email address stays with Clerk.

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

| Command | What it does |
| --- | --- |
| `pnpm test` | All unit/property tests (Vitest + fast-check) |
| `pnpm typecheck` | Strict TypeScript across packages |
| `pnpm lint` / `pnpm format` | ESLint / Prettier |
| `pnpm build` | Build shared, API and web |
| `pnpm db:generate` | Prisma client |
| `pnpm db:migrate` | Apply migrations |
| `pnpm db:seed` | Idempotent demo data (user, wallets, rules, schedule, ₦600,000 credit) |
| `pnpm --filter @paysplit/api db:validate` | Validate the Prisma schema |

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
`HEPAID_WEBHOOK_SECRET`, `HEPAID_FEE_ESTIMATE_KOBO`, `DOJAH_BASE_URL`, `DOJAH_APP_ID`,
`DOJAH_SECRET_KEY`, `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, `SMTP_FROM`,
`INTERNAL_TICK_SECRET`, `ENABLE_SANDBOX_SIMULATION`.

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

Current suite:

- `shared` — Money (precision, parsing, formatting), allocation (worked example, rounding,
  priority shortfall, provider minimum, 500-case property test), state machines.
- `api` — 112 tests across 23 files: ledger postings and pay-in journal balance, HePaid webhook
  HMAC (tampering, wrong secret, stale timestamp), credit-event mapping, pay-in idempotency,
  collection-account gating and duplicate recovery, savings archive rules, beneficiary name
  enquiry/duplicate/archive rules, rule ownership and shared-allocation validation, preview
  amounts and masking, schedule next-run math, split-run planning and idempotency, transfer
  mapping, failure/reversal journals and run aggregation, automatic pay-in runs, scheduler
  catch-up and advancement, notification preference gating and email escaping, CSV quoting and
  formula injection, env validation, Clerk guard and profile mapping, Dojah client, KYC
  decisions/PII minimisation, disbursement gate.

`prisma validate` passes, and the hand-written init migration was compared against Prisma's
generated SQL: 18 tables, 15 enums, zero column/type differences.

Integration tests against a real Postgres (ledger triggers, row locking, concurrency) and
Playwright flows arrive with Phases 1–5.

## Known limitations (Phase 7)

- **No database has been migrated yet.** `prisma validate` and the offline schema/migration
  comparison pass, but no Postgres was available, so the migrations have not been applied, the
  seed has never run and the ledger triggers, KYC queries and user provisioning have not been
  exercised against a real DB.
- **The deployment has not been executed.** `render.yaml` and `docs/DEPLOYMENT.md` are written but
  no Render/Neon deployment, webhook tunnel or external cron has been exercised.
- **No Playwright pass.** The E2E suite depends on `apps/web`, which still cannot be installed.
- **`apps/web` is uninstalled and unbuilt.** Clerk's Next.js SDK, TanStack Query and the KYC
  form depend on it; the web install did not fit on the development machine's drive.
- **No PDF receipts.** Receipts are JSON and statements are CSV; PDF generation was deliberately
  cut (the design's cut line) to avoid a native rendering dependency.
- **Email has never been sent.** Nodemailer is wired to `SMTP_*`, but no real mailbox or sandbox
  SMTP server has been exercised, and email delivery is inline with the triggering request.
- **Webhooks are untested against the provider.** Signature verification, dedupe and mapping are
  unit-tested, but no HePaid delivery has reached this API. The sandbox simulator exists so the
  ledger path can be exercised without a provider session.
- **Dojah has no webhook in this build.** Verification is synchronous, so there is no pending
  webhook to reconcile; a timeout is recorded as `FAILED` with a provider error code and the user
  can retry.
- **No pay-in recovery job yet.** A missed webhook can be recovered from
  `GET /virtual-accounts/{reference}/transactions`, but no job schedules that poll.
- **Rate limiting is in-memory** (`@nestjs/throttler` default storage). A multi-instance deploy
  needs shared storage.
- Figma screens were not supplied, so `apps/web` uses baseline shadcn-compatible tokens in
  `app/globals.css`. Swapping them is a single-file change.
- **Webhook work is synchronous.** The credit webhook performs transfers inline; a slow provider
  can push the response past HePaid's 10-second expectation even though the event is deduplicated.
- **No missed-pay-in poller.** `listCredits` exists but nothing schedules it, so a webhook that is
  never delivered leaves the credit unrecorded until recovered manually.
- **Transfer fee is an estimate.** The initiation journal uses `HEPAID_FEE_ESTIMATE_KOBO`; the
  provider's actual fee is logged when it differs but not reconciled, so the platform fee float
  can drift.
- **No retry worker.** An unknown provider outcome stays `PROCESSING` with `nextRetryAt` set;
  `POST /transfers/:id/refresh` reconciles it manually. The tick only handles schedules, and
  pg-boss is not installed.
- **The per-user run lock is in-process.** Multiple API instances could plan concurrently; the
  database's negative-balance trigger is the only cross-instance protection.
- Bank list and name enquiry are written against HePaid but have never been called with real
  credentials.
