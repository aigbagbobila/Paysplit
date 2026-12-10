# PaySplit

PaySplit splits an incoming salary into savings and payments to beneficiaries automatically, every
pay cycle, and keeps a double-entry record of every kobo.

**Status: Phase 1 backend (Clerk auth + Dojah KYC + disbursement gate).** Test mode only — no
real money moves. The design and provider contract are in [`docs/DESIGN.md`](docs/DESIGN.md).
The Next.js app is still the Phase 0 shell (auth UI is next).

## Stack

| Layer | Choice |
| --- | --- |
| Monorepo | pnpm workspaces, TypeScript strict |
| Web | Next.js App Router, Tailwind, shadcn-style primitives, TanStack Query (Phase 1+) |
| API | NestJS REST, zod-validated env, OpenAPI at `/docs` |
| DB | PostgreSQL (Neon) + Prisma |
| Queue/scheduler | pg-boss on the same Postgres (planned Phase 4) |
| Auth | Clerk (planned Phase 1) |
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
| `pnpm --filter @paysplit/api db:validate` | Validate the Prisma schema |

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
- `api` — ledger postings (balance, fee handling, failure/reversal netting), env validation,
  Clerk guard, Clerk profile mapping, Dojah client (request shape, result mapping, error
  classes), KYC decisions/PII minimisation, disbursement gate and guard.

`prisma validate` passes, and the hand-written init migration was compared against Prisma's
generated SQL: 18 tables, 15 enums, zero column/type differences.

Integration tests against a real Postgres (ledger triggers, row locking, concurrency) and
Playwright flows arrive with Phases 1–5.

## Known limitations (Phase 0)

- **No database has been migrated yet.** `prisma validate` and the offline schema/migration
  comparison pass, but no Postgres was available, so the migrations have not been applied and the
  ledger triggers, KYC queries and user provisioning have not been exercised against a real DB.
- **`apps/web` is uninstalled and unbuilt.** Clerk's Next.js SDK, TanStack Query and the KYC
  form depend on it; the web install did not fit on the development machine's drive.
- **Dojah has no webhook in this build.** Verification is synchronous, so there is no pending
  webhook to reconcile; a timeout is recorded as `FAILED` with a provider error code and the user
  can retry.
- **Rate limiting is in-memory** (`@nestjs/throttler` default storage). A multi-instance deploy
  needs shared storage.
- Figma screens were not supplied, so `apps/web` uses baseline shadcn-compatible tokens in
  `app/globals.css`. Swapping them is a single-file change.
- No auth, KYC, provider calls or split engine endpoints exist yet; Phase 1 starts with Clerk and
  Dojah.
