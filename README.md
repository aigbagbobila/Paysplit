# PaySplit

PaySplit splits an incoming salary into savings and payments to beneficiaries automatically, every
pay cycle, and keeps a double-entry record of every kobo.

**DEMO VIDEO:** https://www.loom.com/share/85c409241df44b94a89ba3e521afc186

**Status: API and Next.js web app are live on Render; Neon is migrated and seeded; the full
test-mode flow works on the live deployment (verified 2026-12-20).** With a real Clerk test
session the live app completed KYC through the Dojah sandbox, provisioned a HePaid Wema
collection account, saved a wallet/beneficiary/rules, simulated a ₦600,000 salary credit and
ran the split: ₦60,000 moved to a savings wallet, a ₦100,000 HePaid payout succeeded, ₦440,000
stayed in the collection account, and PDF receipts, CSV/PDF statements and in-app notifications
were returned. Web unit tests, Playwright flows and axe accessibility checks pass against the
mocked API, and the API unit/integration suites pass locally. **Not yet evidenced live: real
SMTP email delivery and a signed HePaid webhook delivery** (the live run used the demo salary
simulator) — see [Live URLs and demo access](#live-urls-and-demo-access). Test mode only — no
real money moves. What has actually been executed versus blocked is recorded in
[`docs/PROOF.md`](docs/PROOF.md).
The design and provider contract are in [`docs/DESIGN.md`](docs/DESIGN.md).

## Live URLs and demo access

- **API:** https://paysplit-api-live.onrender.com (`/health` returns 200, `/docs` returns the
  Swagger UI)
- **Web:** https://paysplit-web-live.onrender.com (`/` and `/sign-in` return 200)

Verified 2026-12-20 on the deploy of commit `68c26f7`: `/health` returns 200 and `/health/auth`
reports `ok: true` with a reachable JWKS. The API derives the Clerk issuer/JWKS from
`CLERK_PUBLISHABLE_KEY` and falls back across candidate JWKS URLs, so a stale `CLERK_JWKS_URL`
no longer breaks sign-in. With a real Clerk test session:

- **Display name:** `/profile` and the dashboard show the Clerk name (falling back to Clerk
  `username`, then the email local part) instead of the old "PaySplit user" placeholder;
  existing users with a blank name are backfilled once on their next authenticated request.
- **KYC:** the live KYC step offers **Take selfie** (in-page camera capture with
  `getUserMedia`) and **Upload photo**. A 5.7 MB PNG upload is compressed client-side and
  accepted (no 413), and sandbox BVN `22222222222` was verified `VERIFIED` through Dojah.
- **Provider flow:** `/banks` returns the HePaid bank list (200), beneficiary name enquiry
  resolved account `0123456789` at bank `044`, a Wema collection account was provisioned, and
  the demo salary split produced a `COMPLETED` run with a `SUCCEEDED` HePaid payout.
- **Artifacts:** pay-in and transfer receipt PDFs, transaction statement CSV/PDF and in-app
  notifications (salary received, split complete, rules updated, identity verified) were
  returned by the live API.
- **Pages:** `/analytics`, `/destinations/wallets/:id` and `/destinations/beneficiaries/:id`
  exist, and `/dashboard`, `/transactions`, `/destinations`, `/split-rules`, `/analytics`,
  `/settings` and `/notifications` load with real data and no "Failed to fetch" errors.

Still needs live proof: real email delivery (`SMTP_*` in Render) and a signed inbound HePaid
webhook (`HEPAID_WEBHOOK_SECRET` + a sandbox credit from Monnify's simulator). Never commit
secrets. `GET /health/auth` is a public, secret-free diagnostic for Clerk configuration.

Demo steps (see [`docs/DEPLOYMENT.md`](docs/DEPLOYMENT.md) and [`docs/DEMO_SCRIPT.md`](docs/DEMO_SCRIPT.md)):

1. Open the web URL (`https://paysplit-web-live.onrender.com/`).
2. Click **Get started** and sign up with a real Clerk test email. The seeded user
   `demo@paysplit.test` has Clerk id `demo_clerk_user` and cannot sign in through Clerk; it is
   for backend/curl checks only. Demo data: name `Ada Obi`, KYC verified, 4 rules, ₦600,000
   seeded credit.
3. The **Simulate salary (demo)** button is enabled because `render.yaml` sets
   `ENABLE_SANDBOX_SIMULATION=true` for the submission demo. It moves no real funds.

`paysplit-api-live` and `paysplit-web-live` both use the Render free plan in Frankfurt. Free instances
sleep after 15 idle minutes and wake in about 1 minute. The tick workflow or an UptimeRobot
monitor on `/health` every 5 minutes keeps them warm during the demo.

## Stack

| Layer           | Choice                                                                                                       |
| --------------- | ------------------------------------------------------------------------------------------------------------ |
| Monorepo        | pnpm workspaces, TypeScript strict                                                                           |
| Web             | Next.js App Router, Clerk, Tailwind, shadcn-style primitives, TanStack Query                                  |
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
apps/web          Next.js App Router web app (Clerk, TanStack Query, Playwright e2e)
packages/shared   Money, split allocation, state machines (used by API, workers, tests)
packages/api-client  Generated OpenAPI document + typed TS client for the web app
docs/DESIGN.md    Provider contract, ERD, ledger, algorithm, plan
docs/DEPLOYMENT.md  Neon + Render Blueprint + GitHub Actions tick runbook
docs/TOOL_CHOICES.md  Every tool, platform and framework used, and why
docs/DEMO_SCRIPT.md   Five-minute live demo script with click paths
docs/REQUIREMENTS_CHECKLIST.md  Requirement to code/test/live evidence map
docs/DEMO.md      Seeded demo and sandbox walkthrough (backend/curl)
render.yaml       Render Blueprint: API + web web services, no cron
.github/workflows/tick.yml  Scheduled keep-warm and /internal/tick caller
scripts/          demo.sh, tick.sh
```

## Auth and KYC (Phase 1)

Every route is protected by a global Clerk guard except `@Public()` ones (`/health`, `/health/auth`,
`/webhooks/hepaid` and `/internal/tick`). The guard verifies the session JWT against the Clerk JWKS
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
`GET /kyc/options` to show their unsupported state. The KYC page can capture the liveness selfie
from the device camera (`getUserMedia`, compressed client-side to a 1280px JPEG) or accept an
uploaded image; the API accepts JSON bodies up to 8 MB so normal base64 selfies never hit the
Express default 100 kB limit. Display names come from Clerk's `first_name`/`last_name`, falling
back to Clerk `username` and then the email local part; existing users with a blank name are
backfilled once on their next authenticated request. Updating `expectedPayday` in the profile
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

The sandbox simulator is clearly labelled demo-only, is disabled unless
`ENABLE_SANDBOX_SIMULATION=true` (set to `true` in `render.yaml` for the demo), returns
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
| `POST /splits/run`            | Apply the saved rules once to the oldest unsplit salary credit; requires `Idempotency-Key` and VERIFIED KYC |
| `GET /splits/runs`            | Recent runs with item and transfer statuses                                       |
| `GET /splits/runs/:id`        | One run                                                                           |
| `POST /transfers/:id/refresh` | Poll HePaid for a transfer and apply the result                                   |

A salary credit is split at most once. Automatic splits, scheduler catch-up and the manual
`POST /splits/run` all split a pay-in under the same cycle key (`payin:<payInId>`), and the
manual endpoint picks the oldest pay-in still waiting to be split — it never re-splits what
is left in the collection account. When every credit is already split it answers
`400 ALREADY_SPLIT`; when there is no credit yet it answers `400 NO_BALANCE`.

A run loads the enabled rules and the pay-in's gross amount and uses the same `allocate` as
preview. Allocation is **all-or-nothing**: each rule is paid in full or skipped. Rules are
funded in priority order, and once the balance cannot cover a rule, that rule and every rule
after it are `SKIPPED` with `INSUFFICIENT_FUNDS`, so a partial amount is never deducted. The
run creates a `SplitRun` plus one item per rule inside a serializable transaction, then
executes the items: savings destinations move money by an internal ledger entry
(`collection` → `savings:<wallet>`), and beneficiary destinations create a HePaid transfer.
Skipped lines are recorded with their reason, and the unallocated remainder stays in the
collection account. Array order from the rule builder is the funding order. A run that
skipped rules for insufficient funds finishes `PARTIALLY_COMPLETED` and notifies the user
how much was split and how much stayed in the collection account.

Retries of a manual request with the same `Idempotency-Key` return the same run instead of
paying twice, and a transaction-scoped Postgres advisory lock
(`pg_advisory_xact_lock(hashtext('split:' || userId))`), an in-transaction cycle-key re-check
and serializable retries serialize runs across API instances; the negative-balance trigger
remains the backstop. Manual idempotency records are persisted in `idempotency_keys` (24h TTL
cleanup) while `split_runs.cycle_key` stays the permanent double-spend guard.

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

**One double-run rule:** a split run is triggered only by a pay-in, under cycle key
`payin:<payInId>`. Webhooks ingest the pay-in and enqueue `split.run`; the worker executes the
split and the pay-in is deduplicated by provider transaction id, so replays are harmless. The
manual endpoint and scheduler catch-up apply the rules to pay-ins still unsplit under the same
key, so a salary can never be split twice. If the user has no rules the run is skipped and the
pay-in stays in the collection account.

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

- [`docs/DEPLOYMENT.md`](docs/DEPLOYMENT.md) — Neon, the Render Blueprint (API + web, no cron),
  secrets, migrations, HePaid webhook setup, the GitHub Actions tick workflow, UptimeRobot and
  smoke checks.
- [`docs/DEMO_SCRIPT.md`](docs/DEMO_SCRIPT.md) — five-minute web demo script with click paths.
- [`docs/DEMO.md`](docs/DEMO.md) — seeded backend walkthrough, real Monnify simulator flow and
  curl calls.
- [`docs/TOOL_CHOICES.md`](docs/TOOL_CHOICES.md) — every tool and platform choice with trade-offs.
- [`docs/REQUIREMENTS_CHECKLIST.md`](docs/REQUIREMENTS_CHECKLIST.md) — requirement to evidence map.
- `scripts/demo.sh` and `scripts/tick.sh` — runnable helpers for a local demo and a tick.

The API honours Render's `PORT`, binds `0.0.0.0`, and runs `prisma migrate deploy` (through
`DIRECT_DATABASE_URL`) before starting. `.github/workflows/tick.yml` calls `/health` and
`/internal/tick` every 10 minutes; missing a tick is safe because the scheduler catches up
from `nextRunAt`.

## Environment variables (names only)

`NODE_ENV`, `LOG_LEVEL`, `API_PORT`, `API_PUBLIC_URL`, `WEB_ORIGIN`, `DATABASE_URL`,
`DIRECT_DATABASE_URL`, `CLERK_SECRET_KEY`, `CLERK_PUBLISHABLE_KEY`, `CLERK_JWKS_URL`,
`CLERK_ISSUER`, `CLERK_API_URL`, `CLERK_AUTHORIZED_PARTIES`,
`NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY`, `HEPAID_BASE_URL`, `HEPAID_SECRET_KEY`,
`HEPAID_WEBHOOK_SECRET`, `HEPAID_FEE_ESTIMATE_KOBO`, `HEPAID_RATE_LIMIT_PER_MIN`,
`HEPAID_MAX_CONCURRENCY`, `DOJAH_BASE_URL`, `DOJAH_APP_ID`, `DOJAH_SECRET_KEY`, `SMTP_HOST`,
`SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, `SMTP_FROM`, `INTERNAL_TICK_SECRET`,
`ENABLE_SANDBOX_SIMULATION`, `ENABLE_WORKERS`, `WORKER_INTERVAL_MS`,
`WEBHOOK_EVENT_RETENTION_DAYS`, `JOB_RETENTION_DAYS`, `VERIFY_DATABASE_URL`,
`REMOTE_TEST_DATABASE_URL`.

All are validated with zod at API boot; the process refuses to start on a missing or malformed
value and never prints the value. `.env.example` contains placeholders only. Production secrets
belong in the Render dashboard, never in the repo. The web service also reads `NEXT_PUBLIC_API_URL`
and `NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY` at build time. `CLERK_JWKS_URL` and `CLERK_ISSUER` are
optional when `CLERK_PUBLISHABLE_KEY` is set: the API derives `https://<frontend-api-host>` from
the publishable key and falls back across candidate JWKS URLs. Blank env values (`""`) are
treated as unset.

## Money, ledger and idempotency (implemented in Phase 0)

- All amounts are `bigint` kobo with an explicit currency. `packages/shared/src/money.ts` has no
  float path and parses/format without `Number` arithmetic.
- Split allocation is pure: percentages of gross with floor, leftover kobo by largest remainder
  (tie-break priority), fixed amounts exact, rules funded strictly by priority and all or
  nothing (a rule is paid in full or skipped; once one cannot be covered, it and every later
  rule are `SKIPPED INSUFFICIENT_FUNDS`), unallocated remainder left in the collection account.
- Double-entry postings are built and balanced in `apps/api/src/ledger/postings.ts`; the migration
  adds deferred constraint triggers that reject unbalanced entries, forbid UPDATE/DELETE on
  `ledger_lines`, and stop asset/liability accounts going negative.
- Transfer/run/KYC state machines are shared, so a provider webhook cannot move an item through an
  illegal transition.

## Testing

API suite (`pnpm --filter @paysplit/api test`): **33 test files passed, 186 tests passed**
(plus one remote-only race file skipped locally). Shared package: **3 test files, 34 tests**.
Web unit tests (`pnpm --filter @paysplit/web test`): **3 test files, 21 tests**. Playwright
flows and axe accessibility checks (`pnpm --filter @paysplit/web test:e2e`): **7/7 pass**
(4 axe checks + 3 flows, including camera selfie capture with a fake media stream) against a
stateful mocked API. CI also starts a real Postgres service,
applies migrations, runs
the `REMOTE_TEST_DATABASE_URL` two-connection race test, checks the generated API client is not
stale, and runs the Playwright/axe suite.

- `shared` — Money (precision, parsing, formatting), allocation (worked example, rounding,
  all-or-nothing priority shortfall, provider minimum, 500-case property test), state machines.
- `api` — ledger postings and pay-in journal balance, HePaid webhook HMAC (tampering, wrong
  secret, stale timestamp), credit-event mapping, pay-in idempotency, collection-account gating
  and duplicate recovery, savings archive rules, beneficiary name enquiry/duplicate/archive
  rules, rule ownership and shared-allocation validation, preview amounts and masking, schedule
  next-run math, split-run planning and idempotency, transfer mapping, failure/reversal journals
  and run aggregation, automatic pay-in runs, scheduler catch-up and advancement, notification
  preference gating and email escaping, CSV/PDF output, env validation, Clerk guard and profile
  mapping, Dojah client with liveness, KYC decisions/PII minimisation, disbursement gate, Clerk
  display-name lookup and existing-user name backfill.
- **DB integration (embedded real Postgres via PGlite)** — full split runs, idempotent replay,
  webhook replay, concurrent same-cycle runs, scheduler catch-up, transfer failure/reversal,
  insufficient funds, cross-user authorization across every resource, queued webhook → worker
  processing, transfer reconciler success/failure/max-attempts, missed pay-in poller, provider
  balance drift alert, fee adjustment journal, PDF receipts/statements, Postgres rate-limit
  persistence and TTL cleanup. `pnpm verify:db` additionally proves migrations, seed
  ₦600,000.00 balance, seed idempotency, unbalanced journal rejection, append-only ledger and
  negative-balance rejection (9/9). See [`docs/PROOF.md`](docs/PROOF.md).

`prisma validate` passes.

## Free-tier behaviour

- **Render free web services sleep after 15 minutes of no traffic** and wake in about one
  minute. The Plan is free, so this applies to both `paysplit-api-live` and `paysplit-web-live`.
- **750 shared instance hours per workspace per month.** Two always-on services use about
  1,440 hours, so they cannot both stay awake all month for free. The tick workflow keeps the
  API warm during demos; reduce or disable it between demos to stay inside the free hours.
- **Keep-warm and tick backup.** `.github/workflows/tick.yml` calls `/health`, `/internal/tick`
  and the web root every 10 minutes when the repo secrets `API_PUBLIC_URL`, `WEB_URL` and
  `INTERNAL_TICK_SECRET` are set. An external free uptime pinger (for example UptimeRobot) can
  also call `GET /health` every 5 minutes as a backup, and a second pinger can call
  `POST /internal/tick` with the secret header.
- **Webhook retry versus cold starts.** HePaid expects a 2xx answer in under 10 seconds. A cold
  Render instance plus Neon scale-to-zero can take longer than that on the first request. HePaid
  retries webhooks with the same event id, and the API deduplicates on the provider event id,
  so retries are harmless. The missed-pay-in poller also recovers credits with
  `GET /virtual-accounts/{ref}/transactions` on the next worker interval.
- **Neon free tier** suspends idle computes. Both connection URLs carry `connect_timeout=15`;
  the API retries the first connection with backoff and the worker retries on the next tick.
- **Render cron jobs are not free**, so there is no cron service in `render.yaml`; GitHub
  Actions (free for public repos) calls the tick endpoint instead.

## Known limitations

- **Live proof is partial.** Verified live on 2026-12-20 (commit `68c26f7`): Clerk auth, the
  dashboard, Dojah sandbox BVN KYC with liveness, HePaid banks/name enquiry/virtual account and
  a sandbox payout, the demo salary split, receipts/statements and in-app notifications. Not yet
  evidenced live: real SMTP email delivery (no real inbox was checked) and a signed HePaid
  webhook delivery (the live run used the demo salary simulator, so no inbound provider webhook
  occurred). See [`docs/PROOF.md`](docs/PROOF.md) for the exact checklist. Any key or password
  pasted in chat earlier must be rotated before relying on it.
- **Neon is verified (2026-12-16).** Migrations, double seed, `pnpm verify:db` (9/9), the
  pooled-connection worker/job-queue checks and the two-connection race test passed against
  project `shy-salad-46006533`; see [`docs/PROOF.md`](docs/PROOF.md) §1.1. Local unit and
  integration tests still use embedded PGlite.
- **Deployed on Render.** `paysplit-api-live` and `paysplit-web-live` run from `main` on the
  new public repo; commit `68c26f7` was deployed and verified on 2026-12-20. The Clerk test
  account used for verification is fully onboarded (7/7 checklist) with ₦440,000 in its
  collection account, ₦60,000 in a "Rent" savings wallet and one completed split run.
- **Playwright flows use the mocked API.** The e2e suite covers the web UI and axe checks
  against `apps/web/e2e/mock-api.ts`, not the live API.
- **Email has never been sent for real.** Nodemailer is wired to `SMTP_*` and unit-tested with a
  fake transport; delivery remains a side effect that never fails a webhook/split. Test mode keys
  and a sandbox mailbox are required for live proof.
- **Dojah has no webhook in this build.** Verification is synchronous, so there is no pending
  webhook to reconcile; a timeout is recorded as `FAILED` with a provider error code and the user
  can retry. Liveness is required before `VERIFIED` (`LIVENESS_FAILED`).
- **Design reference screenshots only.** `apps/web` uses baseline tokens in `app/globals.css`
  derived from the supplied Figma/screenshots; there is no live Figma connection.
