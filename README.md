# PaySplit

PaySplit splits an incoming salary into savings and payments to beneficiaries automatically, every
pay cycle, and keeps a double-entry record of every kobo.

**Status: Phase 0 (foundations).** Test mode only — no real money moves. The design and the
provider contract are in [`docs/DESIGN.md`](docs/DESIGN.md).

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

Phase 0 tests: Money (precision, parsing, formatting), allocation (worked example, rounding,
priority shortfall, provider minimum, property test over random plans), ledger postings (balance,
fee handling, failure/reversal netting), env validation, state machines.

Integration tests against a real Postgres (ledger triggers, row locking, concurrency) and
Playwright flows arrive with Phases 1–5.

## Known limitations (Phase 0)

- **Partial verification:** the shared package is installed and verified — `tsc --noEmit` is
  clean and all 31 Vitest tests pass, including a 500-case property run. The API and web installs
  do not fit on the development machine's full drive, so Nest/Prisma typecheck, API tests, lint,
  `prisma validate` and the migrations are still unrun. The init and `ledger_invariants`
  migrations are hand-written to mirror `schema.prisma`; regenerate with `prisma migrate diff` if
  Prisma reports drift before first use.
- Figma screens were not supplied, so `apps/web` uses baseline shadcn-compatible tokens in
  `app/globals.css`. Swapping them is a single-file change.
- No auth, KYC, provider calls or split engine endpoints exist yet; Phase 1 starts with Clerk and
  Dojah.
