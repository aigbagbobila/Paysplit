# PaySplit — Design

Status: **API and Next.js web app implemented; Neon verified; Playwright/axe pass against a
mocked API; API and web live on Render (`paysplit-api-live`, `paysplit-web-live`, 2026-12-19);
live Clerk sign-in and provider proof still open.** See
[`PROOF.md`](PROOF.md) for what has actually been executed and what is blocked, and
`README.md` for the current endpoints and run instructions.

Scope: Monorepo layout, provider contracts, data model, ledger, split algorithm,
idempotency/scheduler design, delivery plan, open questions.

## 0. Implementation update (2026-12-15)

Where the implemented backend intentionally differs from or clarifies the original proposal:

- **Event bus / queue**: instead of pg-boss, the repo ships a durable Postgres `jobs` table
  (`FOR UPDATE SKIP LOCKED`, `attempts`, exponential backoff, `max_attempts`, `DONE/FAILED`)
  processed by an in-process `WorkerService` when `ENABLE_WORKERS=true`. Queues:
  `webhook.process` and `split.run`. No Redis and no new dependency.
- **Webhook path is asynchronous**: `POST /webhooks/hepaid` verifies the signature on raw
  bytes, dedupes and persists `webhook_events` (`RECEIVED`), enqueues `webhook.process`, and
  returns 2xx. The worker applies transfer events, or ingests the credit + notification and
  enqueues `split.run`. Replays return 2xx with `queued: false`.
- **Single double-run rule (B1)**: a split run is triggered **only** by a pay-in, and every
  path uses the same cycle key `payin:<payInId>`. The webhook path splits the credit it
  ingested; the manual button (`POST /splits/run`) applies the saved rules to the oldest
  pay-in still in `status='RECEIVED'` under that same `payin:<payInId>` key and records the
  request's `Idempotency-Key` (hashed) in `idempotency_keys` so a replay returns the same run.
  When every credit is already split the manual run answers 400 `ALREADY_SPLIT`: leftover
  collection money is never re-split, and a second click can never deduct the same salary
  again. The scheduler **never** splits an arbitrary collection balance: each tick catches up
  pay-ins still in `status='RECEIVED'` via the same `engine.runForPayIn(payInId)` path (same
  cycle key) and advances `nextRunAt`; `/internal/tick` remains available for external cron.
  `jobs` are deduplicated by queue+dedupe key.
- **Cross-instance lock (B2)**: `SplitEngineService` takes a transaction-scoped Postgres
  advisory lock (`pg_advisory_xact_lock(hashtext('split:' || userId))`), re-checks the cycle
  key inside a serializable transaction, and retries `P2034`/`P2002` conflicts. No in-process
  lock map. Collection balance is still protected by the negative-balance trigger.
- **Transfers reconciler (B4)**: `TransferReconcilerService` polls due
  `PENDING/PROCESSING` transfers with `nextRetryAt <= now`, applies `GET /transfers/{ref}`
  via the shared state machine, and backs off 1m, 2m, 4m, 8m, 16m (cap) up to 5 attempts,
  then marks `FAILED` with `manual_review`, reverses principal + fee and notifies.
- **Missed pay-in poller (B4)**: `PayInPollerService` polls active collection accounts whose
  `lastPolledAt` is stale using `GET /virtual-accounts/{ref}/transactions` (`listCredits`),
  ingests unseen `Succeeded` credits via the same `PayInsService.ingestCredit`
  (`source=POLL`), notifies and enqueues `split.run`.
- **Provider balance reconciliation (B5)**: `BalanceReconcilerService` compares ledger
  `provider_balance` with `GET /balances.available` and writes an audit alert on drift; it
  never auto-corrects the ledger.
- **Fee reconciliation (B5)**: the initiation journal uses `HEPAID_FEE_ESTIMATE_KOBO`; when
  the provider returns an actual fee, `TransfersService` posts an append-only
  `FEE_ADJUSTMENT` journal for `actual - estimated` and updates `transfers.fee_kobo`.
  Provider-fee expense ends at the actual fee; replays are idempotent.
- **KYC liveness**: Dojah `POST /api/v1/ml/liveness` runs first; `VERIFIED` requires a passed
  liveness check plus the ID/selfie match. Liveness score (0–100) is stored; raw images and
  ID numbers are never stored/logged. Failed liveness → `FAILED` with `LIVENESS_FAILED`.
- **PDFs (B6)**: dependency-free PDF 1.4 writer (`src/common/pdf.ts`) backs `GET
  /pay-ins/:id/receipt.pdf`, `GET /transfers/:id/receipt.pdf` and
  `GET /statements/transactions.pdf` alongside JSON/CSV.
- **Demo action (B7)**: `POST /sandbox/pay-ins/simulate` is clearly labelled demo-only,
  disabled unless `ENABLE_SANDBOX_SIMULATION=true` (set to `true` in `render.yaml` for the
demo), returns `demoOnly: true, providerFundsMoved: false`, and runs the
  same ingest + notification + queued split path. Real sandbox credits still require
  Monnify's Bank Simulator paying the Wema (`035`) account.
- **Rate limiting and idempotency (B8)**: global throttling uses
  `PostgresThrottlerStorage` backed by `rate_limit_counters` so counters survive restarts and
  are shared across instances. Manual-run idempotency records are persisted in
  `idempotency_keys` (24h TTL cleanup); `split_runs.cycle_key` remains the permanent
  double-spend guard. Cleanup also prunes finished jobs, expired counters and processed
  webhooks using `JOB_RETENTION_DAYS` / `WEBHOOK_EVENT_RETENTION_DAYS`.
- **Local DB verification**: embedded PGlite over a socket (`pnpm verify:db`) is used for local
tests; Neon is verified separately (see `PROOF.md` §1.1). Real multi-connection concurrency is
proven on Neon's pooled URL and in CI's Postgres service.


---

## 1. Provider contract — what HePaid actually offers (read 2026-12-10)

Docs: https://hepaid-docs.tobee.dev — Test base URL `https://hepaid-be-dev-14573850302.europe-west1.run.app/v1`.

Auth: `Authorization: Bearer hp_test_sk_…`. Every write requires an `Idempotency-Key` header (≤255 chars, scoped to org+mode). Envelope is always `{ success, data, error }`; branch on `error.code`. Amounts are **integers in kobo**. Rate limit 300 req/min per key.

### Endpoints we will use

| # | Endpoint | Why we need it |
|---|---|---|
| 1 | `POST /v1/virtual-accounts` | Reserve the user's dedicated collection account. Body: `reference`, `customer {email, name, externalId}`, `accountName`, `currency: NGN`, `identity {type: Bvn\|Nin, number}`, optional `metadata`. Returns `accounts[]` (bankCode, bankName, accountNumber, accountName), `status` (`Pending`→`Active`/`Failed`), `identityType`, `gateway`. Requires BVN or NIN. |
| 2 | `GET /v1/virtual-accounts/{reference}` | Poll provisioning status / re-read details. |
| 3 | `GET /v1/virtual-accounts/{reference}/transactions?page&pageSize` | Recovery path: recover pay-ins whose webhook was missed or arrived while asleep. |
| 4 | `GET /v1/banks?currency=NGN` | Populate the beneficiary bank picker with real codes. Cached 1 hr. Live list has 374 banks with 3-, 5- or 6-digit codes (do not assume 3 digits). |
| 5 | `GET /v1/banks/resolve?currency=NGN&bankCode&accountNumber` | Name enquiry before saving a beneficiary and before a transfer. Returns resolved `accountName` only (no bank name; resolve it from the bank list). Test mode only confirms sandbox test accounts, e.g. `044` + `0123456789`. Must be sent back on the transfer. |
| 6 | `POST /v1/transfers` | Outbound payout. Body: `reference` (our deterministic key), `amount`, `currency`, `recipient {bankCode, accountNumber, accountName}`, `narration`, `metadata`. Returns `status`, `fee`, provider `id`. Fee is charged **on top of** the amount from our balance. |
| 7 | `GET /v1/transfers/{reference}` | Poll when a webhook is late and as the reconciliation source of truth. |
| 8 | `GET /v1/balances` | Pre-flight: org `available` must cover all principal **plus** transfer fees, else every transfer will 422 `insufficient_balance`. |

Not used: checkout transactions, refunds, plans, subscriptions, wallets, payment requests, invitations, person credits — none of them fit salary splitting.

### Webhooks we consume

`POST /webhooks/hepaid` (raw body). `HePaid-Signature: t=<unix>,v1=<hex hmac>` is `HMAC-SHA256(secret, "{t}.{raw body}")`, secret includes the `whsec_` prefix. Reject if `|now − t| > 300s`. Headers also carry `HePaid-Event-Id` (stable across retries) and `HePaid-Event-Type`. Answer 2xx in <10 s, dedupe on `event.id`, never trust order.

| Event | Used for |
|---|---|
| `virtual_account.credited` | Salary arrived → create pay-in → trigger split. `data.transaction` has `id`, `reference`, `amountPaid`, `fee`, `sender {accountName, accountNumber, bankCode, sessionId}`; `data.virtualAccount.reference` maps to our user. |
| `transfer.succeeded` | Item → SUCCEEDED, persist provider ref. |
| `transfer.failed` | Item → FAILED, reverse ledger postings, notify, allow retry. |
| `transfer.reversed` | Item → REVERSED, principal returns, fee stays charged. |
| `ping` | 200, ignore. All other types: 200, ignore. |

### Findings that change the spec

1. **There is no pay-in simulation endpoint in HePaid.** Test credits are created by transferring to the virtual account's **Wema (bank code `035`)** number from Monnify's Bank Simulator (`https://websim.sdk.monnify.com`, linked from HePaid's docs). That is the *real* sandbox pay-in and it produces a real signed webhook. A UI "Simulate salary credit" button can therefore only do one honest thing: call our own pay-in handler with a synthetic provider transaction id, clearly labelled **"Simulated (no provider funds)"**. The demo will use the real simulator; the button exists for fast UI iteration and for reviewers without a Monnify session.
2. **Virtual-account money lands in the organisation's HePaid balance, not in a per-user wallet.** The virtual account identifies who paid, but the funds are commingled at the provider. Per-user ring-fencing therefore exists only in our double-entry ledger. Alternative (HePaid `wallets`, transfer with `sourceWallet`) gives real per-customer balances but adds a top-up fee, a second account construct, and wallet-specific failure modes. **Recommendation: virtual account per user + ledger liability per user**, with a daily reconciliation against `GET /v1/balances`.
3. **Inbound pay-ins are also charged a fee** (`feeBearer: Organization`, sample shows 2 %). The org balance is credited `amountPaid − fee`. If we credit the user their gross salary we create a hole. **Decision needed (Q3).** Default: credit the user **net**, show gross + fee in the UI.
4. **Transfers break down if our org balance can't cover fees.** Pre-flight against `/v1/balances` with `amount + feeEstimate` per item, and block the run with a clear error instead of letting items fail one by one.
5. **Virtual accounts require BVN/NIN**, so **KYC must complete before account provisioning**. The spec's "(or signup)" provisioning is not possible against this provider. Ordering becomes: signup → KYC → provision collection account.
6. Transfers must be **≥ 100 kobo** (₦1) and ≤ ₦100,000,000. Rule validation must reject fixed amounts below ₦1 and payouts above the cap.
7. Webhooks are HTTPS-only and refuse localhost → local development needs a tunnel (cloudflared quick tunnel is free and needs no account).
8. HePaid has no fee-preview endpoint; fee is only known from the transfer response. We need an estimate constant for pre-flight and must handle actual ≠ estimate.

### Dojah contract (sandbox is free, mock data)

Base `https://sandbox.dojah.io`. Headers: `AppId: <app id>` and `Authorization: <secret key>` — **raw key, no `Bearer`** (prefixing `Bearer` returns 401).

| Endpoint | Use |
|---|---|
| `GET /api/v1/kyc/bvn/full?bvn=…` (legacy, still usable) or `GET /api/v1/kyc/nin?nin=…` | Identity lookup. Sandbox values: BVN `22222222222`, NIN `70123456789`. |
| `POST /api/v1/kyc/bvn/verify` / `POST /api/v1/kyc/nin/verify` body `{ bvn\|nin, selfie_image (base64), threshold }` | Selfie-to-identity match **and** identity record in one call — this is the liveness gate we should use. |
| `POST /api/v1/ml/liveness` body `{ image }` | Optional standalone liveness score (>50 = live) if we want a pre-check before the match call. |

We store: status, provider reference, `idType`, `idLast4`, match score, timestamp. Never the BVN/NIN, never the selfie.

Phase 1 implementation note: `/verify` is synchronous, so no Dojah webhook or polling job is needed. A provider failure records `FAILED` with the error class and the user may resubmit.

---

## 2. Monorepo layout

```
paysplit/
  apps/
    api/                      # NestJS REST API (Render free tier)
      src/
        main.ts               # helmet, CSP, CORS allow-list, validation pipe, OpenAPI
        config/env.ts         # zod schema, validated at boot, fails fast
        common/               # guards, decorators, interceptors, filters, pagination
        modules/
          auth/               # Clerk JWT verification (JWKS), @CurrentUser(), ownership guards
          users/
          kyc/                # Dojah client, state machine, webhook/poll
          accounts/           # collection accounts (HePaid VA), savings wallets
          beneficiaries/      # CRUD + name enquiry
          rules/              # split rules, schedule, preview calculator
          payins/             # HePaid webhook → pay-in → enqueue split
          splits/             # split engine, SplitRun/SplitRunItem, manual trigger
          transfers/          # HePaid transfer client, state machine, retry/poll
          ledger/             # Money, postings, reversal, reconciliation
          webhooks/           # signature verification, dedupe, raw-body route
          notifications/      # in-app centre + email queue
          audit/
          sandbox/            # dev-only simulate-credit endpoint (non-production guard)
        jobs/                 # Postgres job-queue workers: webhook.process, split.run, reconcilers, cleanup
      test/                   # integration + concurrency tests, test DB
      prisma/                 # schema.prisma, migrations (SQL for triggers/partial indexes)
    web/                      # Next.js App Router + Tailwind + shadcn/ui + TanStack Query
      app/
        (marketing)/          landing
        (auth)/sign-in, sign-up, forgot-password
        (app)/dashboard, onboarding, kyc, accounts, beneficiaries, rules,
              splits, history, history/[id], settings, notifications
      components/             # ui/ (shadcn), domain components, layout
      lib/                    # api client (typed), auth, money formatting, query keys
      e2e/                    # Playwright
    docs/                     # this file, ERD, runbook
  packages/
    shared/                   # Money helpers, zod DTOs, enums, state machines, constants
  .github/workflows/ci.yml
  pnpm-workspace.yaml
  package.json
  .env.example
  README.md
```

Money never appears as `number` in a DTO boundary without being named `…Kobo`. `packages/shared` owns `Money` (`{ amount: bigint, currency: 'NGN' }`), the split calculator, and the transfer/run state machines so API, workers and tests all use one implementation.

---

## 3. Data model (ERD)

```mermaid
erDiagram
  users ||--o| kyc_verifications : has
  users ||--o| collection_accounts : has
  users ||--o{ savings_wallets : owns
  users ||--o{ beneficiaries : owns
  users ||--o{ split_rules : defines
  users ||--o| pay_schedules : configures
  users ||--o{ pay_ins : receives
  users ||--o{ split_runs : has
  users ||--o{ notifications : receives
  users ||--o| notification_preferences : has
  users ||--o{ audit_logs : acts_in

  pay_schedules ||--o{ split_runs : schedules
  pay_ins ||--o| split_runs : triggers
  split_runs ||--|{ split_run_items : contains
  split_rules ||--o{ split_run_items : snapshots
  split_run_items ||--o| transfers : pays_out
  beneficiaries ||--o{ split_run_items : destination
  savings_wallets ||--o{ split_run_items : destination

  journal_entries ||--|{ ledger_lines : posts
  ledger_accounts ||--o{ ledger_lines : accumulates
  savings_wallets ||--|| ledger_accounts : backs
  users ||--|| ledger_accounts : collection_liability

  split_run_items ||--o{ transfers : "1:0..1"
```

### Tables (columns in brief; all money `BIGINT` + `currency CHAR(3)`)

**users** — `id uuid pk`, `clerk_user_id text unique`, `email citext unique`, `full_name`, `phone`, `onboarding_status`, `created_at`, `updated_at`.

**kyc_verifications** — `id`, `user_id fk`, `provider` (`dojah`), `provider_reference unique`, `id_type` (`BVN|NIN`), `id_last4 char(4)`, `status` (`NOT_STARTED|PENDING|VERIFIED|FAILED`), `selfie_match_score numeric(5,2) null`, `failure_reason`, `submitted_at`, `decided_at`. Partial unique index: one non-FAILED row per user.

**collection_accounts** — `id`, `user_id unique fk`, `provider` (`hepaid`), `provider_reference unique`, `account_name`, `bank_name`, `bank_code`, `account_number` (full; never logged, masked in every list response), `status` (`PENDING|ACTIVE|FAILED|DEALLOCATED`), `provisioned_at`. **No BVN/NIN column exists anywhere.**

**savings_wallets** — `id`, `user_id`, `name`, `ledger_account_id unique fk`, `archived_at`.

**beneficiaries** — `id`, `user_id`, `label`, `bank_code`, `bank_name`, `account_number` (full, needed for payouts), `resolved_account_name`, `resolution_at`, `status` (`ACTIVE|ARCHIVED`). Unique `(user_id, bank_code, account_number)`.

**split_rules** — `id`, `user_id`, `kind` (`FIXED|PERCENT`), `fixed_amount_kobo bigint null`, `percent_bps int null` (basis points, 0–10000), `destination_type` (`BENEFICIARY|SAVINGS`), `beneficiary_id`, `savings_wallet_id`, `priority smallint`, `enabled bool`, `created_at`, `updated_at`. Checks: exactly one of fixed/percent set; `percent_bps BETWEEN 1 AND 10000`; `fixed_amount_kobo >= 100`; unique `(user_id, priority)`.

**pay_schedules** — `id`, `user_id unique`, `day_of_month smallint` (1–28), `currency`, `enabled`, `next_run_at timestamptz`, `timezone`.

**pay_ins** — `id`, `user_id`, `collection_account_id`, `provider_transaction_id text unique`, `provider_reference`, `gross_kobo`, `provider_fee_kobo`, `net_kobo`, `sender_name`, `sender_account_last4`, `sender_bank_code`, `source` (`WEBHOOK|POLL|SANDBOX_SIM`), `occurred_at`, `created_at`. Unique on provider txn id is the "one credit → one split" guarantee.

**split_runs** — `id`, `user_id`, `schedule_id null`, `pay_in_id`, `cycle_key text unique` (`payin:<payInId>` for every path), `status` (`PENDING|PROCESSING|COMPLETED|PARTIALLY_COMPLETED|FAILED`), `gross_kobo`, `net_kobo`, `allocated_kobo`, `remainder_kobo`, `triggered_by` (`WEBHOOK|MANUAL|SANDBOX`), `started_at`, `finished_at`.

**split_run_items** — `id`, `split_run_id`, `rule_id`, `destination_type`, `beneficiary_id`, `savings_wallet_id`, `priority`, `amount_kobo`, `status` (`PENDING|PROCESSING|SUCCEEDED|FAILED|SKIPPED|REVERSED`), `skip_reason`, `transfer_id null`, `created_at`. Unique `(split_run_id, rule_id)`.

**transfers** — `id`, `user_id`, `split_run_item_id unique`, `provider` (`hepaid`), `provider_reference text unique` (our deterministic ref), `idempotency_key text unique`, `amount_kobo`, `fee_kobo bigint default 0`, `currency`, `status` (`PENDING|PROCESSING|SUCCEEDED|FAILED|REVERSED`), `attempts int`, `next_retry_at`, `provider_transfer_id`, `failure_reason`, `raw_status`, `created_at`, `updated_at`. Index `(status, next_retry_at)`.

**ledger_accounts** — `id`, `code text unique`, `owner_type` (`PLATFORM|USER|WALLET`), `owner_id`, `type` (`ASSET|LIABILITY|EXPENSE|EQUITY`), `currency`, `created_at`. Seeded: `provider_balance` (ASSET), `provider_fee_expense` (EXPENSE), `platform_equity` (EQUITY). Per user: `user:<id>:collection` (LIABILITY), `user:<id>:savings:<walletId>` (LIABILITY).

**journal_entries** — `id`, `kind`, `reference text unique`, `occurred_at`, `created_at`, `metadata jsonb`. Immutable.

**ledger_lines** — `id`, `journal_entry_id`, `account_id`, `direction` (`DEBIT|CREDIT`), `amount_kobo bigint CHECK (>0)`, `currency`, `created_at`. Immutable, append-only (trigger blocks UPDATE/DELETE).

**webhook_events** — `id`, `provider`, `provider_event_id text unique`, `type`, `payload jsonb`, `signature_verified bool`, `received_at`, `processed_at`, `status` (`RECEIVED|PROCESSED|FAILED`).

**notifications** / **notification_preferences** / **audit_logs** — as specified; audit rows record actor, action, entity, before/after JSON, and an IP hash (never raw IP + never PII payloads).

Triggers in migrations (not expressible in Prisma schema): per-journal balance check (deferred constraint trigger at COMMIT), ledger-line immutability, and a check that a `ledger_line.account.currency = line.currency`.

---

## 4. Ledger design

Sign convention: lines are signed by `direction`; a journal entry must satisfy `Σ debits == Σ credits` per currency. Balances are derived: `Σ debits − Σ credits` for assets/expenses, `Σ credits − Σ debits` for liabilities/equity. Materialised `balance_kobo` caches are **not** used — every read aggregates lines (cheap at demo volume), and a reconciliation script compares the aggregate to HePaid.

### Posting matrix

| Business event | Debit | Credit |
|---|---|---|
| Pay-in (net of inbound fee) | `provider_balance` net, `provider_fee_expense` fee | `user:<id>:collection` gross |
| Allocate to savings | `user:<id>:collection` | `user:<id>:savings:<w>` |
| Transfer initiated (PENDING) | `user:<id>:collection` amount, `provider_fee_expense` fee | `provider_balance` amount + fee |
| Transfer succeeded | — (status only; funds already left) | — |
| Transfer failed (terminal) | `provider_balance` amount + fee | `user:<id>:collection` amount, `provider_fee_expense` fee |
| Transfer reversed | `provider_balance` amount | `user:<id>:collection` amount (fee stays spent) |
| Correction | reversing entry only, referencing the original journal | |

Why post at initiation rather than at settlement: HePaid removes the amount and fee from available balance the moment the transfer is requested. Posting then keeps `provider_balance` equal to `GET /v1/balances.available`, and failure becomes a plainly balanced compensating entry. During `PENDING|PROCESSING` the user's collection is already debited, so a second run cannot spend the same kobo.

There is **no** "external/beneficiary clearing" balance in this matrix: the beneficiary is outside our books, so the credit is the reduction of `provider_balance` (the asset that actually left). The `provider_fee_expense` account is where the spec's "fees/suspense" lives.

Non-negotiables enforced in code + tests:
- collection balance can never go negative: `SELECT … FOR UPDATE` on the user's collection account row before computing available, then re-derive within the same transaction;
- balances exposed to the UI come from the ledger, never from a mutable column;
- any correction is a new reversing entry (the repository has no update/delete for lines);
- reconciliation: `provider_balance` vs `GET /v1/balances.available`, plus per-user `Σ collection + Σ savings ≤ provider_balance`; a mismatch opens an alert row, never an auto-correction.

---

## 5. Split algorithm

### Rules of evaluation (documented, tested)

- A rule is either **fixed** (`fixed_amount_kobo`) or **percentage** (`percent_bps`, 1–10000).
- **Percentages are always of the gross pay-in**, never of what is left after fixed rules. This matches how users read "10% of my salary". Consequence: percentage total must be ≤ 100 %, and fixed + percentage can exceed the pay-in; that is handled at run time by priority truncation, not silently.
- Every rule has a **priority** (the order shown in the builder). Priority decides who gets paid when the pay-in is smaller than the plan.
- Fixed amounts are exact (no rounding). Percentage amounts use `floor`, then leftover kobo are distributed by **largest remainder**, ties broken by lower `priority`.
- Anything not allocated stays in the collection account and is shown as "Unallocated" in the run and on the dashboard.

### Validation at save time

```
percentTotal = Σ percent_bps of enabled PERCENT rules
reject if percentTotal > 10000
reject if any FIXED amount < 100 kobo  (provider minimum)
reject if any rule points at another user's beneficiary/wallet
reject duplicate priority
warn (not reject) if fixedTotal > 0 and percentTotal == 10000  → can only ever be funded on a large enough pay-in
```

### Calculation (pure, BigInt, no floats)

```
allocate(grossKobo: bigint, rules: Rule[]): Allocation[]
  enabled = rules where enabled, sorted by priority asc
  fixed   = enabled.filter(FIXED)
  pct     = enabled.filter(PERCENT)

  assert Σ pct.percent_bps <= 10000
  assert fixed.every(r => r.fixed >= 100)

  // 1. fixed, exactly
  out = fixed.map(r => { rule: r, amount: r.fixed })

  // 2. percentages of gross, floored
  for r in pct:
      exactNum = grossKobo * BigInt(r.percent_bps)      // kobo × bps
      base     = exactNum / 10000n
      rem      = exactNum % 10000n
      out.push({ rule: r, amount: base, remainder: rem })

  // 3. distribute the kobo left by flooring, largest remainder first,
  //    tie-break by priority
  floorTotal = Σ out.amount
  leftOver   = grossKobo - floorTotal                    // >= 0 given pct ≤ 100 %
  cand       = pct sorted by (remainder desc, priority asc)
  i = 0
  while leftOver > 0 and cand not empty:
      // never push a single rule above its exact share
      if cand[i % len].remainder > 0:
         cand[i % len].amount += 1
         leftOver -= 1
      i += 1
      if i > len * 2: break
  // leftOver is now the unallocated remainder

  // 4. keep only what the collection can fund, by priority; all or nothing
  available = lockedCollectionBalance
  funded = []
  halted = false
  for a in out sorted by priority asc:
      if halted or available < a.amount:
          // once a rule cannot be covered, it and every later rule are skipped
          halted = true
          funded.push(skipped(a, "insufficient_funds"))
      else if a.amount == 0:
          funded.push(skipped(a, "zero_amount"))
      else if a.amount < 100:
          funded.push(skipped(a, "below_minimum"))
      else:
          funded.push(funded(a, a.amount)); available -= a.amount
  remainder = gross - Σ funded.amount
  return { funded, remainder }
```

Invariants property-tested with fast-check over random gross values, rule counts and percentages (including 100 % splits and 0 fixed rules):

```
Σ funded.amount + Σ skipped.amount + remainder == gross
Σ funded.amount <= gross
every funded.amount == requested and >= 100 (a rule is paid in full or not at all)
once a rule is SKIPPED for INSUFFICIENT_FUNDS, every later rule is SKIPPED too
Σ pct amounts <= floor(gross × pctTotal / 10000) + (#pct rules)
no funded.amount exceeds that rule's exact share by more than 1 kobo
order of funding is priority order
```

### Shortfall behaviour (documented in the UI)

If gross < fixed total (or fees eat the difference), rules are funded strictly by priority and **all or nothing**: a rule is either paid in full or `SKIPPED`. Once the remaining balance cannot cover a rule, that rule and every later rule are skipped with reason `INSUFFICIENT_FUNDS` and the money stays in the collection account — there is never a partial deduction. The run finishes `PARTIALLY_COMPLETED` (or `COMPLETED` when nothing was skipped), a notification says how much was split and how much stayed in the collection, and nothing is retried automatically. Savings is a destination like any other and participates in priority; if the user wants savings protected, they order it first. Each salary credit is split once, so clicking "Run split now" after the automatic split answers `ALREADY_SPLIT` instead of applying the rules to the remainder a second time.

---

## 6. Idempotency, concurrency, state machines

**Keys.** `provider_reference = ps_<splitRunId>_<ruleId>` and `idempotencyKey = ps_idem_<splitRunId>_<ruleId>` — deterministic, ≤255 chars, unique in `transfers`. Replaying a run or a retry reuses them, so HePaid returns the stored transfer and nothing is paid twice. HePaid answers `Idempotent-Replayed: true`, which we record.

**Split run uniqueness.** `split_runs.cycle_key` unique, always `payin:<payInId>`: the webhook worker, the scheduler catch-up and the manual button all split the pay-in under the same key, so one salary credit can produce at most one run. A duplicate event, a poller that finds the same credit, a scheduler tick in the same cycle or a second manual click hits the same key and returns the existing run (or, for a manual click after the split, 400 `ALREADY_SPLIT`) instead of deducting again. Manual requests additionally record `manual:<userId>:<sha256(Idempotency-Key)>` in `idempotency_keys` so the same header always returns the same run.

**Run concurrency.** `SELECT pg_try_advisory_xact_lock(hashtext('split:' || userId))` before work; second concurrent run returns 409 `run_in_progress`. Collection row is then locked `FOR UPDATE` for the allocation.

**Transfer state machine (enforced in one shared module).**

```
PENDING → PROCESSING → SUCCEEDED
                     → FAILED
PENDING/SUCCEEDED → REVERSED   (bank return; only from SUCCEEDED for money, but a
                                PENDING that the provider reports Reversed is allowed)
any → FAILED only via provider-confirmed failure or max-attempts exhaustion
terminal: SUCCEEDED, FAILED, REVERSED (FAILED may be retried by creating a *new*
          item+key; never by mutating the old transfer)
```

Illegal transition = log + 409/500, never a silent overwrite. Provider status is stored raw in `raw_status` so a provider enum addition cannot corrupt our state.

**Unknown outcomes.** Timeout / 5xx / unparseable → stay `PROCESSING`, do not reverse, schedule poll+backoff (1 m, 2 m, 4 m, 8 m, 16 m, cap 5 attempts). Only a definitive `Failed` (webhook or `GET /v1/transfers/{ref}`) reverses the ledger. Exhausted attempts → `FAILED` with `manual_review` reason and a notification; a webhook that arrives later can still move it to `SUCCEEDED`, which reconciles without double-paying because the ledger posting already happened.

**Webhooks.** Raw-body route → verify HMAC (constant-time, 5-min window) → insert into `webhook_events` (unique `provider_event_id`, duplicate ⇒ 200 immediately) → 200 → enqueue worker. Worker re-reads the entity and applies only legal transitions. Body is stored for audit but never logged.

**Scheduler / cold start.** A durable Postgres `jobs` table on the same database (no Redis, no
pg-boss) is drained by an in-process worker when `ENABLE_WORKERS=true`; an external tick calls
`POST /internal/tick` every 10 minutes via GitHub Actions. Every tick:
1. recover due transfers (`status IN (PENDING,PROCESSING)` and `next_retry_at <= now`) — poll provider, apply;
2. recover pay-ins: for accounts with an unsettled `PENDING` state or a schedule whose `next_run_at < now`, call `GET /virtual-accounts/{ref}/transactions` and ingest unseen credits;
3. advance schedules whose cycle date passed without a pay-in: mark `MISSED`, set next date — **cron never disburses without a pay-in**;
4. reconcile provider balance.

Catch-up is state-based (`next_run_at`, `provider_transaction_id`, `status`) rather than
tick-count-based, so a sleeping server resumes correctly. Because Render free instances sleep,
the GitHub Actions tick workflow (plus an optional UptimeRobot pinger) calls `POST /internal/tick`
with a shared secret and keeps the API warm; the tick is also safe to run twice.

**Rate limiting.** Global 100 req/min/IP, auth 10/min, KYC 5/min, transfers 10/min, webhook exempt (signature is the auth). The provider client throttles HePaid calls to <300/min with a token bucket and concurrency cap.

---

## 7. API surface (REST, OpenAPI at `/docs`)

All routes require a valid Clerk JWT except `/webhooks/*` and `/internal/tick`; every query is scoped by `userId` from the token, never from the path. Ownership checks on every nested resource.

```
POST  /kyc/verifications              { idType, idNumber, selfieImage } → PENDING
GET   /kyc/verifications/me
POST  /webhooks/dojah                 (optional; otherwise poll)
POST  /collection-account             provision (requires VERIFIED)     → ACTIVE
GET   /collection-account
GET   /savings-wallets  POST /savings-wallets  PATCH /savings-wallets/:id
GET   /beneficiaries  POST  PATCH/:id  DELETE/:id
GET   /beneficiaries/banks            proxy (cached)
POST  /beneficiaries/resolve          { bankCode, accountNumber }
GET   /rules  POST  PATCH/:id  DELETE/:id
POST  /rules/preview                  { grossKobo } → exact allocation + remainder + warnings
GET   /schedule  PUT /schedule
POST  /splits/run                     Idempotency-Key header required
GET   /splits  GET /splits/:id
POST  /splits/:id/items/:itemId/retry
GET   /transactions  GET /transactions/:id
GET   /dashboard
GET   /notifications  POST /notifications/read
GET   /settings  PATCH /settings
GET   /statements?from&to&format=csv|pdf
GET   /receipts/:transferId.pdf
POST  /sandbox/pay-ins/simulate       dev/demo only, blocked when NODE_ENV=production
POST  /internal/tick                  shared-secret header
```

Pagination: `?page&pageSize` (max 50) with `{ items, page, pageSize, total }` everywhere a list can grow.

---

## 8. Testing plan (money code gets tests first)

| Layer | What |
|---|---|
| Unit (Vitest) | Money, allocation, largest remainder, shortfall truncation, priority ties, 100 % splits, min-amount rejection; transfer/run state machines (all legal and illegal edges). |
| Property (fast-check) | `Σparts + remainder == input` over random rules/gross; no part > exact share + 1 kobo; funding order == priority. |
| DB integration | actual Postgres (Neon test branch or Testcontainers where Docker exists; this machine has no Docker, so a dedicated Neon branch is the fallback): ledger balance trigger rejects an unbalanced entry; UPDATE/DELETE on `ledger_lines` raises; collection cannot go negative under `FOR UPDATE`; `(user, cycle_key)` duplicate run is rejected. |
| Idempotency | Replay `virtual_account.credited` 3×, cron tick 2×, manual run with same key 2× ⇒ exactly one transfer. Transfer 5xx then retry ⇒ same provider reference ⇒ one payout. |
| Concurrency | Two parallel runs for the same cycle ⇒ one succeeds, one 409/duplicate; balance debited once. |
| Failure paths | Provider timeout (stays PROCESSING, no reversal), provider 4xx `insufficient_balance` (item FAILED, ledger reversed), webhook before poll / after poll, `transfer.reversed` after success. |
| Authorization | User A gets 404/403 on B's beneficiary, rule, run, transfer, statement; forged JWT rejected; disbursement blocked for unverified KYC (API-level, not UI). |
| E2E (Playwright, 1–2 flows) | Sign-up → KYC (sandbox BVN) → collection account → beneficiary → rule → simulated pay-in → split run visible → history/receipt. |
| CI | GitHub Actions: install, typecheck, lint, unit, integration (against a throwaway Postgres service container), build both apps. |

---

## 9. Delivery plan (7 days, realistic cut lines)

| Day | Deliverable |
|---|---|
| 1 | Monorepo, pnpm, TS strict, ESLint/Prettier, CI, zod env validation, Prisma schema + first migration with ledger triggers, Money + allocation + tests, base layout/tokens. |
| 2 | Clerk auth end to end, JWT guard, users, KYC against Dojah sandbox, status polling, disbursement gate, audit log. |
| 3 | Collection account provisioning (blocked until KYC), account card, beneficiaries + bank list + name enquiry, savings wallets. |
| 4 | Rule builder + preview + schedule, `POST /splits/run` manual, transfer client, ledger postings, retry/state machine. |
| 5 | HePaid webhook + pay-in ingestion + auto-split, scheduler/catch-up, dashboard, history, transaction detail. |
| 6 | Receipts/statements, notifications + email templates + preferences, settings, empty/loading/error states, a11y pass, rate limit + headers. |
| 7 | Deploy Render Blueprint (API + web) + Neon, secrets in dashboards, seed demo, README/TOOL_CHOICES/DEMO_SCRIPT, Playwright run. |

Cut order if time runs short: PDF receipts → email notifications (keep in-app) → statements CSV only → schedule UI (manual trigger only). Never cut: ledger invariants, idempotency, KYC gate, authz tests.

---

## 10. Open questions (blocking / semi-blocking)

1. **Figma.** I cannot open the Figma file — no MCP and the file is not public. I need either screenshots of the six screens (dashboard, rule builder, history, settings, KYC, onboarding) or a dev-mode link. Until then I build with shadcn defaults and a token file I can swap.
2. **Provider credentials.** Do you already have: HePaid test product + `hp_test_sk_…` + webhook `whsec_…`; Dojah sandbox app id/secret; Clerk app; Neon Postgres; SMTP (Brevo/Resend/Gmail app password)? Paste nothing here — put them in `.env` when I scaffold, or say "not yet" and I'll code against `.env.example` and pause before the first live call.
3. **Fee policy.** Recommended: user is credited **net** of the inbound fee (gross and fee both displayed), platform absorbs outbound transfer fees (small float required). Alternative: debit all fees from the user's collection balance. Which?
4. **Pay-in simulation.** Confirm the demo uses the real Monnify Bank Simulator into the virtual account (real webhook, real balance), with the dev-only "Simulate" button as a convenience that does **not** move provider funds. This is the only honest reading of a provider without a simulate endpoint — accept?
5. **Per-user isolation.** Accept ledger-backed per-user balances on HePaid's commingled org balance (recommended), or switch collection to HePaid `wallets` for real ring-fencing at the cost of wallet fees/complexity?
6. **Free-tier hosting.** Render free web services (API + web; sleeps; GitHub Actions tick + external pinger + state-based catch-up) with Neon Postgres. This affects whether the scheduler demo is reliable during review.

Approve, or correct these six and I'll scaffold Phase 0.
