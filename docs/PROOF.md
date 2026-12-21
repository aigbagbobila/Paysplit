# Verification & Proof Log

Last updated: 2026-12-20. Test mode only — no real money moves.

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

Observed later on 2026-12-20 (display-name, camera-selfie and 413 fixes, commit `68c26f7`):

- API: **32 test files passed, 178 tests passed** (1 remote-only race file skipped). New
  `users.service.test.ts` (3 tests) covers Clerk backfill of a blank existing display name and
  the no-Clerk-call path when the name already exists; `clerk-user-directory.test.ts` (6 tests)
  adds the Clerk `username` fallback and first/last precedence.
- Web unit: **2 test files, 19 tests passed**; workspace `typecheck` and `lint` pass.
- Playwright e2e + axe: **7/7 passed** (4 axe checks + 3 flows). The new flow drives the KYC
  liveness selfie through the in-page camera (`Take selfie` → `Capture photo`) using Chromium's
  fake media-stream device; the upload flow still passes with the compressed JPEG helper.
- CI on the new commit: GitHub Actions check `verify` completed `success` on `68c26f7`
  ([run 50618454768](https://github.com/aigbagbobila/Paysplit/actions/runs/50618454768)).

Observed later on 2026-12-20 (fix: a split rule must never deduct more than once or a partial amount):

- Root cause: `POST /splits/run` used to apply the saved rules again to whatever was left in
  the collection account under a fresh cycle key, so after the automatic split on a salary
  credit, clicking "Run split now" deducted the rules a second time (and funded a partial
  amount when the remainder was smaller than a fixed rule). `allocate` now pays every rule in
  full or skips it, and once a rule cannot be covered it and every later rule are
  `SKIPPED INSUFFICIENT_FUNDS`.
- Every split path (webhook worker, scheduler catch-up, manual button) now splits a pay-in
  under the same `payin:<payInId>` cycle key. The manual run picks the oldest pay-in still
  `RECEIVED` and answers `400 ALREADY_SPLIT` when every credit is already split (or
  `NO_BALANCE` when none exists), so leftover collection money is never re-split.
- API: **33 test files passed, 186 tests passed** (1 remote-only race file skipped). Shared:
  **3 test files, 34 tests passed**. Web unit: **3 test files, 21 tests passed**; workspace
  `typecheck` and `lint` pass. OpenAPI regenerated (`POST /splits/run` description only).
- New integration coverage in `splits.integration.test.ts`: a fixed rule the salary cannot
  cover is skipped instead of partially deducted (`PARTIALLY_COMPLETED`, notification "Some
  rules were skipped"); when the first rule is out of reach nothing moves; a second manual run
  after the salary was split answers `ALREADY_SPLIT` with no extra run, payout or balance
  change.

Observed later on 2026-12-21 (fix: a deleted split rule must stay deleted after a refresh):

- Root cause: the trash button on `/split-rules` only removed the rule from local form state
  until "Save rules" was pressed, so a refresh re-hydrated the saved rules from the API.
- Deleting a saved rule now saves immediately (`PUT /split-rules` with the remaining rules),
  shows a "Rule deleted" toast and rolls the rule back into the form if the request fails.
  Saving an empty rule set is now allowed (`replaceRulesSchema` and `RulesService.replace`),
  so removing the last rule also persists; new salary credits stay unsplit until rules are
  added again.
- API: **33 test files passed, 188 tests passed** (1 remote-only race file skipped). Shared:
  **3 test files, 34 tests passed**. Web unit: **3 test files, 22 tests passed**; Playwright +
  axe: **8/8 passed** (4 axe checks + 4 flows, including a new delete-rule-then-reload flow);
  workspace `typecheck` and `lint` pass.

Executed coverage highlights:

- Ledger postings, pay-in journal, append-only/negative-balance triggers (via DB integration).
- **DB integration — splits**: full split run (fixed + percent + savings + beneficiary),
  manual `Idempotency-Key` replay, duplicate webhook event replay, second event id for the
  same provider transaction (no double split), concurrent same-cycle manual runs produce one
  run and one debit, credit + scheduler tick creates one run, scheduler catch-up runs once
  then advances, transfer failure returns principal + fee, reversal keeps fee spent,
  insufficient funds skips the short rule and all later rules without a partial deduction,
  a second manual run after the salary was split answers `ALREADY_SPLIT`, unverified user
  cannot disburse.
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
| Authenticated live API requests with a Clerk test session | 200 for `/profile`, `/onboarding/checklist`, `/kyc/options`, `/kyc/verifications/me`, `/accounts/savings`, `/accounts/collection`, `/beneficiaries`, `/split-rules`, `/split-schedule`, `/settings`, `/notifications?limit=5`, `/sandbox/status`, `/dashboard` |
| Live dashboard (`https://paysplit-web-live.onrender.com/dashboard`) | rendered the pill navigation, hero actions, stat cards (₦440,000 collection, ₦160,000 split allocation, ₦60,000 wallets), charts and activity with real data |
| **Display name (commit `68c26f7`)** | The existing test user (blank `fullName`) was backfilled on its next authenticated request: `/profile`, `/settings` and the dashboard returned the Clerk display name — the synthetic Clerk test user has no first/last name or username, so the email local part was used; no "PaySplit user" placeholder remains. After `PATCH /profile { fullName: "PaySplit Tester", employerName: "Acme Ltd", expectedSalaryKobo: "60000000", expectedPayday: 25 }`, the dashboard greeting and profile showed "PaySplit Tester" and the schedule returned `nextRunAt: 2026-12-25T08:00:00.000Z` (Africa/Lagos) |
| **KYC camera capture + large upload (commit `68c26f7`)** | The live KYC step showed **Take selfie** and **Upload photo**. With Chromium's fake media stream, `Take selfie` → `Capture photo` became enabled and produced a selfie preview. A 5.7 MB PNG (7.68M base64 chars raw) was accepted by the body parser: the raw API call returned `400 VALIDATION_FAILED` (`selfie is too large`, the DTO's 6M-char cap) instead of the old `413 request entity too large`. The page's client-compressed upload then submitted successfully: sandbox BVN `22222222222` became `VERIFIED` via Dojah in ~4 s and the KYC page showed "Identity Verified" |
| **Live HePaid + Dojah + split flow (commit `68c26f7`)** | `GET /banks` → 200 with the HePaid bank list (the previous 503 is resolved). `POST /beneficiaries` (044 / 0123456789, label Mother) → 201, resolved name `okey Joy Chidimma`. `GET /accounts/collection` → `ACTIVE`, Wema bank `035`, account `4005889017`, provisioned after KYC. Rule preview for ₦600,000: ₦60,000 Rent (10%) + ₦100,000 Mother, ₦440,000 remainder. `POST /sandbox/pay-ins/simulate` → 202 demo credit (no provider funds moved). Split run `COMPLETED` with items `Rent share: SUCCEEDED` (₦60,000 to wallet) and `Mother: SUCCEEDED` (₦100,000 HePaid transfer, provider ref `ps_tr_…`, status `SUCCEEDED`). Balances afterwards: collection `44000000` kobo, Rent wallet `6000000` kobo; the transactions feed listed PAY_IN, SAVINGS_ALLOCATION and TRANSFER |
| **Live receipts, statements and notifications** | Pay-in receipt PDF 200 (`%PDF-1.4`, 1,993 bytes), transfer receipt PDF 200 (`%PDF-1.4`, 1,699 bytes), statement CSV 200 (354 bytes), statement PDF 200 (`%PDF-1.4`, 1,591 bytes); in-app notifications `unread: 4` (Salary split complete, Salary received (simulated), Split rules updated, Identity verified) |
| Web routes | `/analytics`, `/destinations/wallets/:id`, `/destinations/beneficiaries/:id` added; web typecheck passes |
| Web unit tests | 19/19 pass |
| Shared package tests | 31/31 pass |
| Web Playwright + axe | 7/7 passed against mocked API on 2026-12-20 (4 axe checks + 3 flows, including camera selfie capture via fake media stream) |
| Live data pages browser pass (2026-12-20) | `/dashboard`, `/transactions`, `/destinations`, `/split-rules`, `/analytics`, `/settings`, `/notifications` all render with real data and no "Failed to fetch" |
| CI on new public repo | PASS — `aigbagbobila/Paysplit` (fresh repo, only contributor `aigbagbobila`), GitHub Actions check `verify` passed on `68c26f7` (run `50618454768`), earlier runs `50608108753` on `f9a386b` and `50611556847` on `cc15950` |

Root cause of the earlier live "Failed to fetch": the Render `CLERK_JWKS_URL` pointed at a
mistyped host (`good-blowfish3134` instead of `good-blowfish-3134`), so token verification
failed with 401. The verifier now accepts the publishable-key-derived JWKS candidate, records
which candidate works, and maps token/JWKS failures to specific `AUTH_*` codes.

Root causes fixed in `68c26f7`: the dashboard's literal "PaySplit user" fallback and a
first/last-name-only Clerk lookup (now Clerk `username` and email-local fallbacks plus a
one-time backfill for existing users); upload-only KYC (now in-page `getUserMedia` camera
capture plus a client-side 1280px JPEG compression helper); and the 413 on selfies (Express's
default 100 kB JSON limit — now `app.useBodyParser('json', { limit: '8mb' })` with
`bodyParser: false, rawBody: true`, keeping webhook raw-body verification intact).

Onboarding 400s fixed in `3862155` (live-verified 2026-12-20): the live HePaid `GET /banks`
list returns 374 banks whose codes are 3, 5 or 6 digits (289 are 6-digit microfinance/other
codes), but `POST /beneficiaries` only accepted `/^\d{3}$/`, so picking most banks from the
picker returned `400 VALIDATION_FAILED` "Request body is invalid." The DTO now accepts
`/^\d{3,6}$/`; a live `POST /beneficiaries` with the 6-digit `090629` now reaches name enquiry
instead of failing validation (an unknown account returns `400 NAME_ENQUIRY_FAILED` with the
sandbox guidance). HePaid name enquiry returns only `accountName` (no bank name), so
beneficiaries used to store the bank code as `bankName`; the service now resolves the name
from the cached bank list and heals legacy rows on read — the live test account's beneficiary
and rule now return `bankName: "Access bank"` instead of `"044"`. The `NAME_ENQUIRY_FAILED`
message and the recipient forms now point testers at the only sandbox-resolvable test account
(Access Bank `044`, `0123456789`; `044/0000000000` and `058/0123456789` return the same
`400 NAME_ENQUIRY_FAILED`). Live `/onboarding` recipient step shows the hint and the run had
no API errors.

Stuck-loading actions fixed in `b7194f6` (root cause live-verified 2026-12-20): identity
verification,
simulate salary and rule saves completed on the server, but the web page kept spinning until the
user navigated away while the bell already showed the completion notification. Cause:
`NotificationsService.notify()` awaited `EmailService.send()` inside those request handlers after
inserting the in-app notification; Render's free tier drops outbound SMTP (ports 25/465/587), so
nodemailer sat on its default 2 minute connection timeout before the HTTP response was written.
A live probe measured `PUT /split-rules` at **120,560 ms** while the "Split rules updated"
notification was readable via `GET /notifications` 4 seconds in. `notify()` now fires the email
in the background (failures logged and swallowed) and the transporter uses bounded timeouts
(`connectionTimeout` 10 s, `greetingTimeout` 10 s, `socketTimeout` 20 s). In-app notifications
are unaffected; outbound email delivery from Render remains unproven because the host blocks
SMTP — the log shows `Notification email failed to send` within 10 s. The post-fix live
response time was not re-probed because the saved Clerk browser session used for live probes
expired; the non-blocking behaviour is covered by unit tests (a never-resolving mail send no
longer delays `notify()`).

Stuck sign-up protect-check addressed 2026-12-20: `/sign-up/protect-check` is Clerk Protect's
challenge step ("Challenge suspicious sign-ups" and "Require Device Intelligence checks", both
default-on for new instances). Live probes showed a normal headed browser passes the step
transparently (the specter probe runs and sign-up continues to `/sign-up/verify-email-address`,
including on a cold profile), while automation-flagged headless browsers receive an invisible
Cloudflare Turnstile challenge that never resolves — and `@clerk/ui` 1.48.0 keeps showing
"Verifying your request" with no timeout for a stalled in-flight challenge. The challenge is
enforced by the Clerk instance, so the definitive switch is Clerk Dashboard → Protect →
Protections → disable "Challenge suspicious sign-ups" (and Device Intelligence) for the demo
instance. In the app, `ProtectCheckHelp` now watches `/sign-in/protect-check` and
`/sign-up/protect-check` and, if the step has not moved on after 12 s, shows guidance (VPN / ad
blocker / in-app browser) with "Try again" and "Start over" actions; verified against a local
production build with the live Clerk keys (panel appeared at 12.6 s and "Start over" returned to
`/sign-up`).

Still not evidenced live: real SMTP email delivery (no real inbox was checked) and a signed
inbound HePaid webhook (the live credit was the demo salary simulator, so no provider webhook
was delivered). The Render environment now has HePaid and Dojah sandbox credentials that work
(live `/banks`, name enquiry, virtual account, payout and BVN verification all succeeded).
Do not commit secrets; rotate any credential that was pasted in chat or shared in plain text
before using it.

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
| CI green on `main`                                            | PASS            | GitHub Actions check `verify` passed on `68c26f7` (run `50618454768`) and earlier runs `50608108753` (`f9a386b`) / `50611556847` (`cc15950`) in the new public repo (typecheck, lint, db validate, migrations, OpenAPI freshness, API + shared + web tests with Postgres 16, Playwright + axe) |
| Live HePaid sandbox calls (banks/name enquiry/VA/transfer)    | PASS (2026-12-20) | Live on commit `68c26f7`: `/banks` 200, beneficiary name enquiry resolved `okey Joy Chidimma`, Wema collection account `4005889017` provisioned, ₦100,000 sandbox transfer `SUCCEEDED` (see §3b). Balance endpoint not separately called |
| Real signed HePaid webhook delivery to deployed API           | BLOCKED         | Needs `HEPAID_WEBHOOK_SECRET` + a real webhook delivery from a Monnify Bank Simulator credit; the live run used the demo salary simulator instead |
| Live Dojah BVN KYC + liveness                                 | PASS (BVN, 2026-12-20) | Live sandbox BVN `22222222222` + compressed selfie returned `VERIFIED` in ~4 s on commit `68c26f7`; NIN was not exercised live |
| Real SMTP email                                               | BLOCKED         | No real inbox was checked; in-app notifications were created live. Set `SMTP_*` and a real recipient to prove delivery                                                                  |
| Real-API browser pass with a fresh Clerk user                 | PASS (2026-12-20) | Clerk sign-in, display-name backfill, KYC camera + upload, wallet/beneficiary/rules, simulated salary, completed split run, receipts/statements and all data pages verified on commit `68c26f7` (§3b) |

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

- Local git identity: `aigbagbobila <aigbagbobila34@gmail.com>`.
- Masked secret scan of tracked files (`git grep -E "hp_test_sk_|emailapikey|npg_|whsec_|sk_test_"`)
  returned only placeholders and test/CI fixtures (`replace_me`, `abc`, `ci`, `openapi`,
  `dummy`, `test_secret`). No real values.
- CI `verify` on `4a57d77`: success.
