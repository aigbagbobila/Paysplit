# PaySplit

PaySplit is a test-mode fintech app that takes a salary credit, splits it across savings wallets and beneficiary bank transfers using rules you set up, and keeps a double-entry ledger that proves where every kobo went. No real money moves.

- **Public repo:** https://github.com/aigbagbobila/Paysplit
- **Demo video (Loom):** https://www.loom.com/share/85c409241df44b94a89ba3e521afc186
- **Live app:** https://paysplit-web-live.onrender.com
- **Live API:** https://paysplit-api-live.onrender.com (Swagger UI at `/docs`, health at `/health`)

## What PaySplit does

Here is the whole flow in plain language:

1. You sign up through Clerk, then verify your identity with a BVN or NIN plus a liveness selfie (Dojah sandbox). A verified KYC unlocks money movement.
2. PaySplit reserves a Wema virtual collection account for you through HePaid (sandbox). Your salary is paid into that account.
3. When a credit lands — from a signed HePaid webhook, the missed-pay-in poller, or the labelled "Simulate salary (demo)" button — it is recorded once as a pay-in in the ledger.
4. The split engine applies your saved rules in priority order. Savings rules move money into your wallets with an internal ledger entry. Beneficiary rules send a HePaid payout. Whatever is not allocated stays in your collection account.
5. You see everything in the dashboard and the unified transactions feed, and you can download receipts (PDF/JSON) and statements (CSV/PDF). In-app and email notifications keep you posted.

## How I approached it

These are the decisions I made first, because they shape everything else:

- **A salary is the only trigger.** A split always runs against a pay-in, never against "whatever is in the collection account". The webhook worker, the scheduler catch-up and the manual "Run split now" button all split a pay-in under the same cycle key (`payin:<payInId>`). One salary can only ever be split once. Leftover money stays where it is until the next salary arrives.
- **All or nothing per rule.** Rules are funded in priority order, and each rule is paid in full or skipped. Once the salary cannot cover a rule, that rule and every later rule are skipped with `INSUFFICIENT_FUNDS`. There is never a partial deduction. The run finishes `PARTIALLY_COMPLETED` and tells you how much moved and how much stayed.
- **Money is integer kobo, everywhere.** No floats. Allocation is a pure function in `packages/shared`: percentages are taken from the gross salary with floor, leftover kobo are handed out by largest remainder (ties go to the higher-priority rule), and fixed amounts are exact.
- **A real double-entry ledger.** Every movement posts balanced journals (pay-in, savings allocation, payout initiation, failure reversal, fee adjustment). Postgres triggers reject unbalanced journals, block updates and deletes on ledger lines, and stop account balances from going negative. Transactions and receipts are derived from the ledger, not stored twice.
- **Idempotency is built in, not bolted on.** Provider references and idempotency keys are derived from our own row ids, webhooks are deduplicated on the provider event id, pay-ins are deduplicated on the provider transaction id, and a Postgres advisory lock plus the unique cycle key serialise concurrent split runs across API instances.
- **Honest failures.** Timeouts and 5xx from HePaid leave a transfer `PROCESSING` and let the reconciler poll; only a definite failure reverses principal and fee. Email is a side effect that can never fail a split or a webhook. The UI shows loading, empty and error states, and the main pages pass axe accessibility checks.
- **Real sandboxes, free tooling.** Auth, KYC and payments talk to real sandbox providers (Clerk, Dojah, HePaid). Everything else runs on free tiers or in-repo code: Render free web services, Neon free Postgres, GitHub Actions for CI and the tick, and no paid queue, cron or PDF service. Secrets live in environment variables and the Render dashboard, never in the repo.

The full provider contract, database design, ledger rules and allocation algorithm are in [`docs/DESIGN.md`](docs/DESIGN.md).

## Is it live?

Yes. The API and the Next.js web app are deployed on Render's free plan from `main`, and Neon is migrated and seeded. Test mode only — no real money moves.

**Verified live on 2026-12-20:** with a real Clerk test session the app completed KYC through the Dojah sandbox (sandbox BVN `22222222222`, including the in-page camera selfie and a large uploaded photo compressed client-side), provisioned a HePaid Wema collection account, saved a wallet, beneficiary and rules, simulated a ₦600,000 salary credit and ran the split — ₦60,000 moved to a savings wallet, a ₦100,000 HePaid payout succeeded, ₦440,000 stayed in the collection account, and PDF receipts, CSV/PDF statements and in-app notifications came back. The split fix (each salary splits once, rules paid in full or skipped) is deployed in commit `d220b48`, and the live API and web bundle were checked after that deploy. `/health` returns 200 and `/health/auth` reports `ok: true` with a reachable Clerk JWKS.

**Still to prove live:** real SMTP email delivery (no real inbox was checked) and a signed inbound HePaid webhook (the live run used the demo salary simulator, so no provider webhook arrived). For a real sandbox credit, send money to the collection account's Wema number from Monnify's Bank Simulator with a public webhook URL registered.

What has actually been executed versus what is blocked is recorded in [`docs/PROOF.md`](docs/PROOF.md).

### Try the live demo

1. Open https://paysplit-web-live.onrender.com and sign up with a real Clerk test email. The seeded user `demo@paysplit.test` (Clerk id `demo_clerk_user`) cannot sign in through Clerk; it only exists for backend and curl checks. Demo data: name `Ada Obi`, KYC verified, four rules, a ₦600,000 credit.
2. Complete KYC (sandbox BVN `22222222222`, or NIN `70123456789`) and set up a wallet, a recipient and at least one rule. Preview shows exactly what each rule would receive before you save.
3. Click **Simulate salary (demo)**. It is enabled because `render.yaml` sets `ENABLE_SANDBOX_SIMULATION=true` for the submission demo; it moves no real funds and creates a new synthetic salary credit each time. The split runs automatically in a few seconds. Clicking **Run split now** afterwards answers "This salary was already split" instead of deducting again.

Both Render services are on the free plan in Frankfurt, so they sleep after 15 idle minutes and wake in about a minute. The tick workflow or a free uptime monitor on `/health` keeps them warm during a demo.

## Tools, sandboxes and platforms I used — and why

This is the tool-choice writeup. The short version lives here; [`docs/TOOL_CHOICES.md`](docs/TOOL_CHOICES.md) has the same choices with a little more detail on trade-offs and free-tier limits.

### Language and workspace

| Tool                      | Why I picked it                                                                                                                                                |
| ------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **TypeScript (strict)**   | One language from database types to UI. Strict mode plus `bigint` kobo makes money bugs show up at compile time.                                               |
| **pnpm workspaces**       | Fast installs, strict dependency resolution and simple links between `apps/*` and `packages/*`. Version pinned in `packageManager`.                            |
| **`packages/shared`**     | One home for the money helpers, the split allocator and the transfer/run/KYC state machines, so the API, workers and tests can never disagree about the rules. |
| **`packages/api-client`** | The OpenAPI document is generated from the NestJS controllers and the web app uses a typed client built from it. CI fails if the generated files are stale.    |

### Backend

| Tool                                               | Why I picked it                                                                                                                                                                                                                                         |
| -------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **NestJS 10**                                      | Modules, dependency injection, guards and decorators keep auth, KYC, payments and workers tidy, and Swagger gives a live `/docs` for free. Heavier than bare Express, but the structure paid off.                                                       |
| **Prisma 6 + PostgreSQL**                          | Type-safe schema, migrations and transactions. Raw SQL migrations add the triggers Prisma cannot express: balanced journals, append-only ledger, no negative balances.                                                                                  |
| **Neon Postgres (free tier)**                      | Serverless Postgres with pooled and direct connection strings. The app uses the pooled URL; migrations use the direct URL. Idle computes sleep, so both URLs carry `connect_timeout=15` and the API retries the first connection.                       |
| **Postgres `jobs` table instead of Redis/pg-boss** | A durable queue with `FOR UPDATE SKIP LOCKED`, attempts, backoff and dedupe keys. It reuses the database we already run, so there is no extra service to host or pay for. Polling every few seconds is a bit more DB load, which is fine at this scale. |
| **In-process worker**                              | `ENABLE_WORKERS=true` drains `webhook.process` and `split.run`, reconciles transfers and provider balances, polls missed pay-ins and prunes old rows. Multiple instances are safe thanks to `SKIP LOCKED` and advisory locks.                           |
| **`/internal/tick` + shared secret**               | Lets GitHub Actions (or any free pinger) catch up due schedules and unsplit pay-ins without a paid cron service. The endpoint compares the secret in constant time.                                                                                     |
| **zod env validation**                             | The API refuses to boot on a missing or malformed variable, names the variable, and never prints its value.                                                                                                                                             |
| **Nodemailer over SMTP**                           | Provider-neutral email with a small HTML template. Failures are logged, never thrown, so an SMTP outage cannot break a split.                                                                                                                           |
| **`@nestjs/throttler` + Postgres storage**         | Rate limits survive restarts and are shared across instances.                                                                                                                                                                                           |
| **Small in-repo PDF/CSV writers**                  | Receipts and statements with no paid PDF service and no heavy dependency. The PDF writer is basic PDF 1.4, ASCII-safe and paginated — not pixel-perfect typesetting, which is fine for receipts.                                                        |
| **Helmet + CORS allow-list**                       | Security headers and a single configured web origin.                                                                                                                                                                                                    |

### Identity, KYC and payments (all sandbox/test)

| Tool                                                         | Why I picked it                                                                                                                                                                                                                                                                                                                                                              |
| ------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Clerk**                                                    | Hosted sign-up and sign-in with session JWTs and JWKS verification. The API guard verifies tokens, provisions the local user on first sight and scopes every query by that user id.                                                                                                                                                                                          |
| **Dojah sandbox**                                            | Nigerian BVN/NIN lookup, selfie match and liveness (`POST /api/v1/ml/liveness`) in one provider. I only store status, provider reference, ID type and last four digits — never the BVN/NIN, selfie or raw response. Only BVN and NIN are supported; passport and driver's licence return `422 KYC_ID_TYPE_NOT_SUPPORTED` rather than calling an endpoint that doesn't exist. |
| **HePaid sandbox**                                           | Virtual collection accounts, bank list, name enquiry, transfers and balances. Test mode only: `hp_test_` keys are enforced. HePaid has no separate sandbox host and no pay-in simulation endpoint, so real sandbox credits are sent to the virtual account from Monnify's Bank Simulator, and outbound calls pass through a 240/min token bucket with concurrency 4.         |
| **Monnify Bank Simulator**                                   | Creates a real sandbox pay-in into the Wema (`035`) virtual account so a signed HePaid webhook is actually delivered.                                                                                                                                                                                                                                                        |
| **Demo salary simulator (`POST /sandbox/pay-ins/simulate`)** | A clearly labelled demo-only path through the same ingest, notification and split code, so the UI can be exercised quickly without provider funds. Disabled unless `ENABLE_SANDBOX_SIMULATION=true`; responses say `demoOnly: true` and `providerFundsMoved: false`.                                                                                                         |

### Front end

| Tool                                               | Why I picked it                                                                                                             |
| -------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------- |
| **Next.js 15 (App Router) + React 19**             | Server and client components in one app, first-class Clerk integration, and routes that map cleanly to the design screens.  |
| **Tailwind CSS**                                   | Utility classes plus tokens in `app/globals.css` to match the supplied screenshots without dragging in a component library. |
| **TanStack Query**                                 | Caching, refetching, mutations and invalidation for the dashboard, rules, transactions and notifications.                   |
| **react-hook-form + zod**                          | Form state and client-side validation that mirrors the API inputs.                                                          |
| **shadcn-style primitives in `components/ui.tsx`** | A few accessible building blocks owned by the repo instead of a heavy dependency.                                           |
| **Local dev auth bridge**                          | Lets Playwright and local development sign in without Clerk. It is compiled out of production builds.                       |

### Infrastructure and quality

| Tool                                     | Why I picked it                                                                                                                                                                                                   |
| ---------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Render Blueprint (`render.yaml`)**     | One file declares both free web services in Frankfurt with their env vars. Free instances sleep after 15 idle minutes and there are no free cron jobs, which is why the tick is a GitHub Action.                  |
| **GitHub Actions (CI)**                  | Typecheck, lint, Prisma validation, migrations against a Postgres 16 service, OpenAPI staleness check, all tests, the two-connection concurrency race test, Playwright and axe. Free for public repos.            |
| **GitHub Actions (tick workflow)**       | Every 10 minutes it calls `/health`, `/internal/tick` and the web root — a free stand-in for Render cron. Missing a tick is safe because the scheduler catches up from `nextRunAt`.                               |
| **UptimeRobot (or similar free pinger)** | Optional external HTTP monitor as a backup keep-warm and tick caller.                                                                                                                                             |
| **Playwright**                           | Browser flows for onboarding, KYC, salary setup, rule preview, simulate salary, split, transactions and receipts, run against a stateful mocked API (`e2e/mock-api.ts`) so no credentials or database are needed. |
| **axe-core (`@axe-core/playwright`)**    | Automated WCAG checks on the main pages. It catches only part of accessibility issues; manual review still matters.                                                                                               |
| **Vitest**                               | Unit and integration tests for shared, API and web logic.                                                                                                                                                         |
| **PGlite + pglite-socket**               | Embedded real Postgres for local DB integration tests without Docker or a hosted database. It is single-connection and test-only; multi-connection concurrency is proven on Neon and on CI's Postgres service.    |
| **fast-check**                           | Property tests for the money and allocation invariants.                                                                                                                                                           |
| **ESLint + Prettier**                    | Consistent style and static checks.                                                                                                                                                                               |

### AI assistant

I used the **Freebuff / Codebuff coding agent** for planning, code generation, refactors, tests, CI configuration and documentation in this repository. Every change was typechecked, linted and tested locally or in CI before commit, and the results are recorded in [`docs/PROOF.md`](docs/PROOF.md). Provider and dashboard credentials were never shared with the assistant; real values live only in `.env` and the Render dashboard. Commits carry no AI co-author trailer.

### Things I deliberately left out

- **No Redis or managed queue** — the Postgres `jobs` table does the job without another service.
- **No Render cron or paid always-on instance** — GitHub Actions tick plus a free pinger instead.
- **No Vercel Pro or paid hosting** — Render Blueprint free plan.
- **No paid SMS, email or PDF API** — Nodemailer over SMTP and a small in-repo PDF writer.
- **No live payment keys and no real money movement** — this build is test mode only.

## Setup

### Prerequisites

- Node.js 22 or newer
- pnpm 10.34.9 (`npm i -g pnpm@10.34.9`)
- A PostgreSQL database (Neon's free tier works). Docker is optional.

### First-time setup

```bash
cp .env.example .env          # fill it in; never commit .env
pnpm install
pnpm --filter @paysplit/shared build
pnpm db:generate              # Prisma client
pnpm db:migrate               # schema + ledger triggers
pnpm db:seed                  # optional demo user, rules, wallets and a ₦600,000 credit
```

You will need sandbox credentials for Clerk, Dojah and HePaid, plus an SMTP account if you want email. `.env.example` lists every variable with placeholders. Keep `ENABLE_SANDBOX_SIMULATION=false` outside a demo.

### How to run it

```bash
pnpm dev:api                  # API on http://localhost:3001, Swagger at /docs
pnpm dev:web                  # web app on http://localhost:3000
```

### Handy scripts

| Command                                   | What it does                                                                                                                                                |
| ----------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `pnpm test`                               | All tests (unit, property, DB integration on embedded PGlite)                                                                                               |
| `pnpm typecheck`                          | Strict TypeScript across every package                                                                                                                      |
| `pnpm lint` / `pnpm format`               | ESLint / Prettier                                                                                                                                           |
| `pnpm build`                              | Build shared, API and web                                                                                                                                   |
| `pnpm db:generate`                        | Generate the Prisma client                                                                                                                                  |
| `pnpm db:migrate`                         | Apply migrations                                                                                                                                            |
| `pnpm db:seed`                            | Idempotent demo data (user, wallets, rules, schedule, ₦600,000 credit)                                                                                      |
| `pnpm verify:db`                          | Apply all migrations, run the seed twice and prove 9 ledger/trigger checks on PGlite; set `VERIFY_DATABASE_URL` to run against a disposable hosted Postgres |
| `pnpm openapi:generate`                   | Regenerate `packages/api-client/openapi.json` and the operation map; CI fails if stale                                                                      |
| `pnpm proof:providers`                    | Sanitised live HePaid/Dojah/SMTP checks (reports BLOCKED when credentials are missing)                                                                      |
| `pnpm --filter @paysplit/api db:validate` | Validate the Prisma schema                                                                                                                                  |

## Project layout

```
apps/api               NestJS API, Prisma schema + migrations
apps/web               Next.js App Router web app (Clerk, TanStack Query, Playwright e2e)
packages/shared        Money, split allocation, state machines (used by API, workers, tests)
packages/api-client    Generated OpenAPI document + typed TS client for the web app
docs/DESIGN.md         Provider contract, ERD, ledger, allocation algorithm, plan
docs/DEPLOYMENT.md     Neon + Render Blueprint + GitHub Actions tick runbook
docs/TOOL_CHOICES.md   Every tool, platform and framework used, and why
docs/DEMO_SCRIPT.md    Five-minute live demo script with click paths
docs/DEMO.md           Seeded demo and sandbox walkthrough (backend/curl)
docs/REQUIREMENTS_CHECKLIST.md  Requirement to code/test/live evidence map
docs/PROOF.md          What was actually executed, and what is still blocked
render.yaml            Render Blueprint: API + web services, no cron
.github/workflows/     CI and the scheduled tick/keep-warm workflow
scripts/               demo.sh, tick.sh
```

## What each part does

### Auth and KYC

Every route is protected by a global Clerk guard except the `@Public()` ones (`/health`, `/health/auth`, `/webhooks/hepaid` and `/internal/tick`). The guard verifies the session JWT against the Clerk JWKS (issuer and optional `azp` allow-list), provisions the local user on first sight and attaches `request.user`. Every query is scoped by that user id.

| Endpoint                    | Purpose                                                                             |
| --------------------------- | ----------------------------------------------------------------------------------- |
| `GET /profile`              | Profile fields, onboarding step and checklist progress                              |
| `PATCH /profile`            | Update name/phone, employer, expected salary/payday, verification country/location  |
| `GET /onboarding/checklist` | Persisted checklist (profile, KYC, collection, wallet, beneficiary, rule, schedule) |
| `GET /kyc/options`          | Supported IDs (`BVN`, `NIN`) and clearly marked unsupported international IDs       |
| `GET /kyc/verifications/me` | Current status: `NOT_STARTED`, `PENDING`, `VERIFIED`, `FAILED`                      |
| `POST /kyc/verifications`   | `{ idType, idNumber, selfieImage }` → Dojah liveness + selfie match; 5/min          |

KYC calls Dojah synchronously: liveness first, then the ID/selfie match. Only status, provider reference, ID type and the last four digits are stored; the BVN/NIN, selfie and provider response are never persisted or logged. Sandbox values are BVN `22222222222` and NIN `70123456789`. Passport and driver's licence return `422 KYC_ID_TYPE_NOT_SUPPORTED`; the UI reads `GET /kyc/options` to show them as unsupported. The KYC page can capture the selfie from the device camera (`getUserMedia`, compressed client-side to a 1280px JPEG) or accept an upload, and the API accepts JSON bodies up to 8 MB so normal base64 selfies stay clear of Express's 100 kB default. Display names come from Clerk's `first_name`/`last_name`, then `username`, then the email local part; existing users with a blank name are backfilled once on their next request. Updating `expectedPayday` in the profile creates or updates the pay schedule for that day.

Money-moving endpoints use `DisbursementGuard` (or `DISBURSEMENT_GATE`), which throws `403 KYC_REQUIRED` unless the user's KYC is `VERIFIED`. The check lives on the server, so the UI cannot bypass it.

### Accounts and pay-ins

| Endpoint                         | Purpose                                                                                   |
| -------------------------------- | ----------------------------------------------------------------------------------------- |
| `POST /accounts/collection`      | Reserve the user's HePaid virtual account (`{ idType, idNumber }`, verified KYC required) |
| `GET /accounts/collection`       | Account details plus the ledger-derived balance                                           |
| `GET /accounts/savings`          | Wallets with balance, type, purpose, target and target progress                           |
| `POST /accounts/savings`         | Create a wallet (`{ name, type?, purpose?, targetKobo? }`)                                |
| `PATCH /accounts/savings/:id`    | Update name, type (`SAVINGS\|BILLS\|GOAL`), purpose or target                             |
| `DELETE /accounts/savings/:id`   | Archive an empty wallet                                                                   |
| `POST /webhooks/hepaid`          | Signed provider webhook (raw body, HMAC-SHA256, 5-minute window)                          |
| `POST /sandbox/pay-ins/simulate` | Demo-only salary credit through the real pay-in handler                                   |

A verified KYC submission provisions the collection account automatically while the BVN/NIN is still in memory; `POST /accounts/collection` retries it if needed. The account reference is `ps_col_<userId>` and the create call uses a stable `Idempotency-Key`, so a retry or a duplicate provider response cannot create a second account. Wema (`035`) is preferred because it is the bank Monnify's Bank Simulator can pay.

`virtual_account.credited` webhooks are verified on the raw bytes, deduplicated on the provider event id, stored in `webhook_events` and acknowledged quickly; a durable `webhook.process` job is queued. The worker ingests the credit (idempotent on provider transaction id) and queues `split.run`. One provider transaction id maps to one pay-in row, and the pay-in plus its balanced ledger entry are written in one transaction (debit provider balance net plus fee expense, credit the user's collection liability with gross). Invalid payloads are recorded as `FAILED` and acknowledged so the provider stops retrying; transient database failures return 503 and are retried. Replays return 2xx with `queued: false`.

The sandbox simulator is clearly labelled demo-only and is disabled unless `ENABLE_SANDBOX_SIMULATION=true` (set in `render.yaml` for the demo). It returns `demoOnly: true` and `providerFundsMoved: false`, and runs the same ingest, notification and queued split path with a synthetic transaction id. Both the collection lookup and the simulator are scoped to the authenticated user.

### Beneficiaries, rules and schedule

| Endpoint                    | Purpose                                                            |
| --------------------------- | ------------------------------------------------------------------ |
| `GET /banks`                | Payout bank list (cached for an hour)                              |
| `GET /beneficiaries`        | Active recipients with masked account numbers                      |
| `POST /beneficiaries`       | `{ bankCode, accountNumber, label? }` → provider name enquiry      |
| `PATCH /beneficiaries/:id`  | Rename a recipient                                                 |
| `DELETE /beneficiaries/:id` | Archive an unused recipient                                        |
| `GET /split-rules`          | Rules in funding order                                             |
| `PUT /split-rules`          | Replace all named rules atomically; array order becomes priority   |
| `POST /split-rules/preview` | Run an unsaved rule set against a salary; lines include `ruleName` |
| `GET /split-schedule`       | Current schedule (or `null`)                                       |
| `PUT /split-schedule`       | `{ dayOfMonth: 1–28, enabled }`, Lagos time                        |

Adding a recipient resolves the account name with HePaid before saving. The full account number is kept for payouts, but list and create responses only return the last four digits. Re-adding an archived account revives it, an active duplicate returns `409 BENEFICIARY_EXISTS`, and archiving is refused with `409 BENEFICIARY_IN_USE` while an enabled rule still points at that recipient.

Every rule has a `name`. Rule writes are a single atomic replace, so the stored set is never half-updated, and rules can be replaced after historical runs: run items snapshot `sourceRuleId` and `ruleName`, while `rule_id` is nullable with `ON DELETE SET NULL`. Array order is the funding priority; every beneficiary and wallet is ownership-checked, and the set is validated with the same `validateSplitRules` the engine uses (percentages of gross, total ≤ 100%, fixed ≥ ₦1, unique priorities). Preview takes a draft set and a `grossKobo`, returns per-line `requestedKobo`/`amountKobo`/`status`/`skipReason`, the unallocated remainder and allocator warnings, and writes nothing.

The schedule stores `dayOfMonth`, `enabled`, `nextRunAt` and `Africa/Lagos`. Salary day runs at 09:00 Lagos time (08:00 UTC); saving recomputes the next occurrence, rolling to the next month when this month's run has passed. Days are capped at 1–28 so every month is valid.

### Split engine and payouts

| Endpoint                      | Purpose                                                                                                  |
| ----------------------------- | -------------------------------------------------------------------------------------------------------- |
| `POST /splits/run`            | Apply the saved rules once to the oldest unsplit salary credit; needs `Idempotency-Key` and VERIFIED KYC |
| `GET /splits/runs`            | Recent runs with item and transfer statuses                                                              |
| `GET /splits/runs/:id`        | One run                                                                                                  |
| `POST /transfers/:id/refresh` | Poll HePaid for a transfer and apply the result                                                          |

A salary credit is split at most once. Automatic splits, scheduler catch-up and the manual `POST /splits/run` all split a pay-in under the same cycle key (`payin:<payInId>`), and the manual endpoint picks the oldest pay-in still waiting to be split — it never re-splits what is left in the collection account. When every credit is already split it answers `400 ALREADY_SPLIT`; when there is no credit yet it answers `400 NO_BALANCE`.

A run loads the enabled rules and the pay-in's gross amount and uses the same `allocate` as preview. Allocation is **all-or-nothing**: each rule is paid in full or skipped. Rules are funded in priority order, and once the balance cannot cover a rule, that rule and every later rule are `SKIPPED` with `INSUFFICIENT_FUNDS`, so a partial amount is never deducted. The run creates a `SplitRun` plus one item per rule inside a serializable transaction, then executes the items: savings destinations move money by an internal ledger entry (`collection` → `savings:<wallet>`), and beneficiary destinations create a HePaid transfer. Skipped lines keep their reason, and the unallocated remainder stays in the collection account. Array order from the rule builder is the funding order. A run that skipped rules for insufficient funds finishes `PARTIALLY_COMPLETED` and tells the user how much was split and how much stayed.

Retrying a manual request with the same `Idempotency-Key` returns the same run instead of paying twice. A transaction-scoped advisory lock (`pg_advisory_xact_lock(hashtext('split:' || userId))`), an in-transaction cycle-key re-check and serializable retries serialise runs across API instances, with the negative-balance trigger as the backstop. Manual idempotency records live in `idempotency_keys` (24h TTL cleanup); `split_runs.cycle_key` stays the permanent double-spend guard.

Transfers are written before the provider call: a `PENDING` transfer row, the initiation journal (debit collection + fee expense, credit provider balance) and the item's `PROCESSING` state are committed first. The provider reference and idempotency key are derived from the item id, so a retry cannot double-pay. Results move through the shared transfer state machine:

| Provider result | Transfer           | Item         | Ledger                                             |
| --------------- | ------------------ | ------------ | -------------------------------------------------- |
| `Succeeded`     | `SUCCEEDED`        | `SUCCEEDED`  | unchanged (already posted)                         |
| `Failed`        | `FAILED`           | `FAILED`     | principal + fee returned to collection/fee expense |
| `Reversed`      | `REVERSED`         | `REVERSED`   | principal returned; fee stays spent                |
| timeout / 5xx   | stays `PROCESSING` | `PROCESSING` | none — never reverse an unknown outcome            |

If the provider's actual fee differs from `HEPAID_FEE_ESTIMATE_KOBO`, an append-only `FEE_ADJUSTMENT` journal posts the difference and `transfers.fee_kobo` is updated; replays don't post twice. `transfer.succeeded`, `transfer.failed` and `transfer.reversed` webhooks reuse the same path, and illegal or out-of-order transitions are ignored. Run status is recomputed from its items (`COMPLETED`, `PARTIALLY_COMPLETED`, `FAILED`, or still `PROCESSING`).

A reconciler worker polls due `PENDING`/`PROCESSING` transfers with backoff (1m, 2m, 4m, 8m, 16m) up to 5 attempts, then marks the transfer `FAILED` (`manual_review`), returns principal and fee to the collection and notifies the user. Outbound provider calls pass through an in-process token bucket and concurrency gate (`HEPAID_RATE_LIMIT_PER_MIN`, default 240, capped at 300; `HEPAID_MAX_CONCURRENCY`, default 4). A provider `429` with `Retry-After` penalises the limiter and surfaces `rate_limited` with `retryAfterMs`. Item claims and transfer transitions use conditional `updateMany` claims, so duplicate webhooks or workers are idempotent no-ops.

### Dashboard, transactions and automation

| Endpoint                | Purpose                                                                                           |
| ----------------------- | ------------------------------------------------------------------------------------------------- |
| `POST /internal/tick`   | Run due schedules; requires the `x-internal-tick-secret` header                                   |
| `GET /dashboard`        | Collection, wallet total, next split, salary, salary distribution, cash flow, recent pay-ins/runs |
| `GET /transactions`     | Unified pay-in/transfer/wallet-allocation feed with filters and cursor pagination                 |
| `GET /transactions/:id` | One transaction with timeline and ledger entries                                                  |
| `GET /pay-ins`          | Recent salary credits (`?limit=1–50`)                                                             |
| `GET /transfers/:id`    | Transfer detail with recipient and run                                                            |

**The one rule that matters most:** a split run is triggered only by a pay-in, under cycle key `payin:<payInId>`. Webhooks ingest the pay-in and queue `split.run`; the worker executes the split and the pay-in is deduplicated by provider transaction id, so replays are harmless. The manual endpoint and scheduler catch-up apply the rules to pay-ins still unsplit under the same key, so a salary can never be split twice. If the user has no rules the run is skipped and the pay-in stays in the collection account.

`POST /internal/tick` is public but requires the shared `INTERNAL_TICK_SECRET` compared in constant time. Each tick finds enabled schedules whose `nextRunAt` is due (up to 25), calls the same `runForPayIn` path for any pay-in of that cycle still `status='RECEIVED'` (same `payin:<payInId>` key), then advances `nextRunAt` to the next occurrence after now. It never splits an arbitrary collection balance, and missing ticks or months catch up once instead of replaying every missed period.

`ENABLE_WORKERS=true` starts an in-process loop (interval `WORKER_INTERVAL_MS`) that drains the `jobs` table (`webhook.process`, `split.run`), reconciles due transfers, polls stale collection accounts via `listCredits` to recover missed pay-ins, compares the provider balance with the ledger (audit alert only, never auto-corrects), and prunes finished jobs, expired rate-limit counters, expired idempotency keys and old processed webhook payloads.

`GET /dashboard` brings together the collection account (masked number), summed savings balances, the schedule, the five latest runs and pay-ins, `totalWalletBalanceKobo`, `nextExpectedSplitDate`, salary details, the latest salary's per-destination distribution (kobo + basis points), 30/90-day cash flow and last-salary outflow.

`GET /transactions` merges pay-ins, payouts and savings allocations into one newest-first feed with `type`, `status`, `from`, `to`, `destinationType`, `destinationId`, `cursor` and `limit` (1–100). The opaque cursor is a `(occurredAt, id)` pair; `nextCursor` is null on the last page. Detail returns status timeline events and the related ledger entries.

### Notifications, email, receipts and settings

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

Notifications are created for salary received, split completed/partially completed/failed, transfer failed, KYC result and rule changes. Each category is gated by the user's preferences, and `emailEnabled` gates the matching email. Delivery is a side effect: the notification service logs failures instead of throwing, so an SMTP outage can never fail a split or a webhook. Email goes out through Nodemailer using `SMTP_*`, with the title and body escaped into a minimal HTML template.

Receipts are deterministic (`PS-<pay-in id prefix>`) and include gross, provider fee, net, sender last four and the split summary; the sender's full account number is never stored. Statements stream a quoted CSV with ISO timestamps and kobo integers, support an optional `from`/`to` window and neutralise spreadsheet formula injection. PDF receipts and statements come from a small dependency-free PDF 1.4 writer (`apps/api/src/common/pdf.ts`). Profile settings cover the fields PaySplit owns; the email address stays with Clerk.

## Money rules and the ledger

- All amounts are `bigint` kobo with an explicit currency. `packages/shared/src/money.ts` has no float path and parses/formats without `Number` arithmetic.
- Split allocation is pure: percentages of gross with floor, leftover kobo by largest remainder (tie-break priority), fixed amounts exact, rules funded strictly by priority and all or nothing, unallocated remainder left in the collection account.
- Double-entry postings are built and balanced in `apps/api/src/ledger/postings.ts`. Migrations add deferred constraint triggers that reject unbalanced entries, forbid UPDATE/DELETE on `ledger_lines`, and stop asset/liability accounts going negative.
- Transfer, run and KYC state machines are shared, so a provider webhook cannot move an item through an illegal transition.

## Testing

The numbers from the last full run:

- **API** (`pnpm --filter @paysplit/api test`): 33 test files, **186 tests passed**, plus one remote-only race test skipped locally.
- **Shared** (`pnpm --filter @paysplit/shared test`): 3 test files, **34 tests passed**.
- **Web unit** (`pnpm --filter @paysplit/web test`): 3 test files, **21 tests passed**.
- **Playwright + axe** (`pnpm --filter @paysplit/web test:e2e`): **7/7 passed** — 4 axe WCAG checks on the main pages and 3 browser flows, including camera selfie capture with a fake media stream, against a stateful mocked API.
- `pnpm typecheck`, `pnpm lint` and the web production build pass. CI also boots a real Postgres service, applies migrations, runs the two-connection concurrency race test, checks the generated API client is not stale, and runs Playwright/axe.

What's covered:

- **`shared`** — money precision/parsing/formatting, allocation (worked example, rounding, all-or-nothing priority shortfall, provider minimum, 500-case property test), state machines.
- **`api`** — ledger postings and pay-in journal balance, HePaid webhook HMAC (tampering, wrong secret, stale timestamp), credit-event mapping, pay-in idempotency, collection-account gating and duplicate recovery, savings archive rules, beneficiary name enquiry/duplicate/archive rules, rule ownership and shared-allocation validation, preview amounts and masking, schedule next-run math, split-run planning and idempotency, transfer mapping, failure/reversal journals and run aggregation, automatic pay-in runs, scheduler catch-up and advancement, notification preference gating and email escaping, CSV/PDF output, env validation, Clerk guard and profile mapping, Dojah client with liveness, KYC decisions and PII minimisation, disbursement gate, Clerk display-name lookup and backfill.
- **DB integration (embedded real Postgres via PGlite)** — full split runs, idempotent replay, webhook replay, concurrent same-cycle runs, scheduler catch-up, transfer failure/reversal, insufficient funds (rules skipped, never partially deducted; a second manual run answers `ALREADY_SPLIT`), cross-user authorization on every resource, queued webhook → worker processing, transfer reconciler success/failure/max-attempts, missed pay-in poller, provider balance drift alert, fee adjustment journal, PDF receipts/statements, Postgres rate-limit persistence and TTL cleanup.
- `pnpm verify:db` proves migrations, the ₦600,000.00 seed balance, seed idempotency, unbalanced journal rejection, append-only ledger and negative-balance rejection (9/9). `prisma validate` passes.

Details and commands are in [`docs/PROOF.md`](docs/PROOF.md).

## Deployment and free-tier notes

- [`docs/DEPLOYMENT.md`](docs/DEPLOYMENT.md) — Neon, the Render Blueprint (API + web, no cron), secrets, migrations, HePaid webhook setup, the GitHub Actions tick workflow and smoke checks.
- [`docs/DEMO_SCRIPT.md`](docs/DEMO_SCRIPT.md) — five-minute web demo script with click paths.
- [`docs/DEMO.md`](docs/DEMO.md) — seeded backend walkthrough, the real Monnify simulator flow and curl calls.
- [`docs/REQUIREMENTS_CHECKLIST.md`](docs/REQUIREMENTS_CHECKLIST.md) — requirement-to-evidence map.
- `scripts/demo.sh` and `scripts/tick.sh` — runnable helpers for a local demo and a tick.

The API honours Render's `PORT`, binds `0.0.0.0`, and runs `prisma migrate deploy` (through `DIRECT_DATABASE_URL`) before starting. `.github/workflows/tick.yml` calls `/health` and `/internal/tick` every 10 minutes; a missed tick is safe because the scheduler catches up from `nextRunAt`.

Things to know about the free tiers:

- **Render free web services sleep after 15 minutes of no traffic** and wake in about a minute. That applies to both `paysplit-api-live` and `paysplit-web-live`.
- **750 shared instance hours per workspace per month.** Two always-on services would use about 1,440 hours, so they cannot both stay awake all month for free. Keep the tick on during demos and reduce or disable it in between.
- **Keep-warm and tick backup.** The tick workflow calls `/health`, `/internal/tick` and the web root every 10 minutes when the repo secrets `API_PUBLIC_URL`, `WEB_URL` and `INTERNAL_TICK_SECRET` are set. A free uptime pinger on `/health` every 5 minutes works as a backup.
- **Webhook retries versus cold starts.** HePaid expects a 2xx answer within 10 seconds, but a cold Render instance plus Neon scale-to-zero can take longer on the first request. HePaid retries with the same event id and the API deduplicates on it, so retries are harmless; the missed-pay-in poller also recovers credits via `GET /virtual-accounts/{ref}/transactions` on the next worker interval.
- **Neon free tier** suspends idle computes. Both connection URLs carry `connect_timeout=15`; the API retries the first connection with backoff and the worker retries on the next tick.
- **No Render cron** — it isn't free, so GitHub Actions (free for public repos) calls the tick endpoint instead.

## Environment variables (names only)

`NODE_ENV`, `LOG_LEVEL`, `API_PORT`, `API_PUBLIC_URL`, `WEB_ORIGIN`, `DATABASE_URL`, `DIRECT_DATABASE_URL`, `CLERK_SECRET_KEY`, `CLERK_PUBLISHABLE_KEY`, `CLERK_JWKS_URL`, `CLERK_ISSUER`, `CLERK_API_URL`, `CLERK_AUTHORIZED_PARTIES`, `NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY`, `HEPAID_BASE_URL`, `HEPAID_SECRET_KEY`, `HEPAID_WEBHOOK_SECRET`, `HEPAID_FEE_ESTIMATE_KOBO`, `HEPAID_RATE_LIMIT_PER_MIN`, `HEPAID_MAX_CONCURRENCY`, `DOJAH_BASE_URL`, `DOJAH_APP_ID`, `DOJAH_SECRET_KEY`, `DOJAH_MATCH_THRESHOLD`, `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, `SMTP_FROM`, `INTERNAL_TICK_SECRET`, `ENABLE_SANDBOX_SIMULATION`, `ENABLE_WORKERS`, `WORKER_INTERVAL_MS`, `WEBHOOK_EVENT_RETENTION_DAYS`, `JOB_RETENTION_DAYS`, `VERIFY_DATABASE_URL`, `REMOTE_TEST_DATABASE_URL`.

All are validated with zod when the API boots: the process refuses to start on a missing or malformed value and never prints the value. `.env.example` contains placeholders only. Production secrets belong in the Render dashboard, never in the repo. The web service also reads `NEXT_PUBLIC_API_URL` and `NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY` at build time. `CLERK_JWKS_URL` and `CLERK_ISSUER` are optional when `CLERK_PUBLISHABLE_KEY` is set: the API derives `https://<frontend-api-host>` from the publishable key and falls back across candidate JWKS URLs. Blank env values (`""`) are treated as unset.

## Known limitations

- **Live proof is partial.** Verified live on 2026-12-20: Clerk auth, the dashboard, Dojah sandbox BVN KYC with liveness, HePaid banks/name enquiry/virtual account and a sandbox payout, the demo salary split, the split fix, receipts/statements and in-app notifications. Not yet evidenced live: real SMTP email delivery (no real inbox was checked) and a signed HePaid webhook delivery (the live run used the demo salary simulator, so no inbound provider webhook occurred). Any key or password that was pasted in chat earlier must be rotated before relying on it.
- **Neon is verified.** Migrations, double seed, `pnpm verify:db` (9/9), the pooled-connection worker/job-queue checks and the two-connection race test passed against the Neon project on 2026-12-16; see [`docs/PROOF.md`](docs/PROOF.md) §1.1. Local unit and integration tests still use embedded PGlite.
- **Playwright flows use the mocked API.** The e2e suite covers the web UI and axe checks against `apps/web/e2e/mock-api.ts`, not the live API.
- **Email has never been sent for real.** Nodemailer is wired to `SMTP_*` and unit-tested with a fake transport; delivery stays a side effect that never fails a webhook or split.
- **Dojah has no webhook in this build.** Verification is synchronous, so a timeout is recorded as `FAILED` with a provider error code and the user can retry. Liveness is required before `VERIFIED` (`LIVENESS_FAILED`).
- **Design reference was screenshots only.** `apps/web` uses baseline tokens in `app/globals.css` derived from the supplied Figma/screenshots; there is no live Figma connection.
