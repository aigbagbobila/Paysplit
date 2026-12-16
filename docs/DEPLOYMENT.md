# Deployment

PaySplit is a pnpm monorepo. The API is a long-running NestJS process on Render (free plan),
Postgres is Neon, and the web app is a Vercel Next.js project once `apps/web` is installed.
Test mode only: the API refuses live HePaid keys and refuses sandbox simulation in production.

## 1. Database (Neon)

1. Create a Neon project in the region closest to Render (`eu-central-1`/Frankfurt works well).
2. Copy **both** connection strings:
   - pooled → `DATABASE_URL`
   - direct → `DIRECT_DATABASE_URL`
3. Keep `sslmode=require`. Add `pgbouncer=true` to the pooled URL and
   `connect_timeout=15&pool_timeout=15` to both URLs so Neon's scale-to-zero wake-up is covered.
4. Apply migrations once from a trusted machine or let the Render start command do it:

```bash
DATABASE_URL="<direct-url>" DIRECT_DATABASE_URL="<direct-url>" pnpm db:migrate
```

`prisma migrate deploy` in the start command uses `DIRECT_DATABASE_URL` (declared as
`directUrl`), so Neon's pooler does not sit in front of DDL.

Verify a disposable hosted database end to end (migrations, seed twice, ledger triggers):

```bash
VERIFY_DATABASE_URL='postgresql://…direct…' pnpm verify:db
```

This is intentionally guarded: `DATABASE_URL` is only used for remote verification when
`ALLOW_REMOTE_VERIFY=true` is also set, or when `VERIFY_DATABASE_URL` is supplied explicitly.

### Neon scale-to-zero and the pooled connection

- Neon suspends an idle compute. The API retries the first connection with backoff
  (`PrismaService`/`connectWithRetry`, 5 attempts, 500ms doubling). The worker tick catches
  errors and retries on the next interval; `connect_timeout=15` stops a query hanging while
  the compute wakes.
- `pg_advisory_xact_lock` (split runs) is transaction-scoped and `FOR UPDATE SKIP LOCKED`
  (job queue claim) is a single statement, so both stay on one server connection for their
  lifetime and are safe behind PgBouncer transaction mode. No path needs `DIRECT_DATABASE_URL`;
  that URL is only for migrations (`directUrl`).
- The multi-connection race test truncates app tables. Point it at a disposable database or
  re-seed after running it:

```bash
REMOTE_TEST_DATABASE_URL='<pooled-url>' REMOTE_TEST_TIMEOUT_MS=180000 \
  pnpm --filter @paysplit/api test -- src/integration/concurrency.remote.test.ts
pnpm db:seed
```

## 2. API (Render)

The repository contains `render.yaml`; create a Blueprint from it.

- Build: `pnpm install --frozen-lockfile`, build shared, build the API.
- Start: `prisma migrate deploy` then `node apps/api/dist/main.js`.
- Health check: `/health`.
- The process binds `0.0.0.0` and honours Render's `PORT` (falls back to `API_PORT`).
- Free instances sleep; the first request after idle is slow. The scheduler is safe to miss
  ticks because it catches up from `nextRunAt`.

Set these secrets in the Render dashboard (never commit them):

| Variable                                                                                  | Notes                                                                            |
| ----------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------- |
| `DATABASE_URL` / `DIRECT_DATABASE_URL`                                                    | Neon pooled and direct URLs                                                      |
| `CLERK_SECRET_KEY`, `CLERK_PUBLISHABLE_KEY`, `CLERK_JWKS_URL`, `CLERK_AUTHORIZED_PARTIES` | Clerk production/test app; JWKS is usually the issuer's `/.well-known/jwks.json` |
| `HEPAID_SECRET_KEY`, `HEPAID_WEBHOOK_SECRET`                                              | `hp_test_sk_…` and `whsec_…`; the env schema rejects live keys                   |
| `HEPAID_RATE_LIMIT_PER_MIN`, `HEPAID_MAX_CONCURRENCY`                                     | Optional provider throttle; defaults 240 req/min (max 300) and 4 concurrent      |
| `DOJAH_APP_ID`, `DOJAH_SECRET_KEY`                                                        | Dojah sandbox                                                                    |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, `SMTP_FROM`                           | Any SMTP provider; `SMTP_PORT=587` uses STARTTLS                                 |
| `INTERNAL_TICK_SECRET`                                                                    | Long random string; also used by the cron service                                |
| `API_PUBLIC_URL`                                                                          | e.g. `https://paysplit-api.onrender.com`                                         |
| `WEB_ORIGIN`                                                                              | Exact Vercel origin, no trailing slash                                           |

`ENABLE_SANDBOX_SIMULATION` must remain `false` in production; boot fails otherwise.
`HEPAID_BASE_URL` stays on the HePaid development host in test mode. `hp_test_` keys remain
enforced in production; the development host is allowed because HePaid has no separate sandbox
host. Rotate any test key or SMTP password that has been exposed in chat/brief before use.

Worker settings: `ENABLE_WORKERS=true` runs the in-process loop that drains the Postgres
`jobs` table (`webhook.process`, `split.run`), reconciles due transfers, polls stale
collection accounts for missed pay-ins, alerts on provider balance drift, and prunes finished
jobs / expired rate-limit counters / expired idempotency keys / old processed webhooks. Tune
with `WORKER_INTERVAL_MS` (default 3000), `JOB_RETENTION_DAYS` (default 7) and
`WEBHOOK_EVENT_RETENTION_DAYS` (default 30). If you run multiple API instances, the
`FOR UPDATE SKIP LOCKED` queue and Postgres rate-limit storage are safe across them; advisory
locks serialize split runs per user.

## 3. Scheduler

`render.yaml` defines a cron service every five minutes:

```bash
curl -fsS -X POST -H "x-internal-tick-secret: $INTERNAL_TICK_SECRET" \
  "$API_PUBLIC_URL/internal/tick"
```

Any external cron (GitHub Actions, cron-job.org) can call the same endpoint. The secret is
compared in constant time. A missed tick is harmless: the next tick processes the due schedule
once and advances `nextRunAt` past now.

## 4. Web (Vercel, once `apps/web` is installed)

1. Import the repository, set the root directory to `apps/web`.
2. Install command `pnpm install --frozen-lockfile` from the repo root; build
   `pnpm --filter @paysplit/web build`.
3. Set `NEXT_PUBLIC_API_URL`, `NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY`, `CLERK_SECRET_KEY`.
4. Add the Vercel origin to the API's `WEB_ORIGIN` and Clerk's allowed origins.
5. Import `createApiClient` from `@paysplit/api-client`; regenerate its OpenAPI output with
   `pnpm openapi:generate` whenever endpoints change (CI fails on stale output).

The web package currently cannot be installed on the development machine (disk), so this step is
documented rather than executed.

## 5. HePaid webhooks

Point HePaid's test webhook at:

```
https://<api-host>/webhooks/hepaid
```

Use the endpoint's `whsec_…` as `HEPAID_WEBHOOK_SECRET`. Deliveries are verified on the raw body
with a five-minute window and deduplicated on the provider event id. The endpoint must be public;
it is `@Public()` and does not use the Clerk guard.

## 6. Post-deploy smoke checks

```bash
curl -fsS https://<api-host>/health
curl -fsS https://<api-host>/docs >/dev/null   # OpenAPI UI reachable
curl -fsS -X POST -H "x-internal-tick-secret: $INTERNAL_TICK_SECRET" \
  https://<api-host>/internal/tick
```

Then sign in through Clerk and exercise the demo flow in
[`docs/DEMO.md`](DEMO.md). Check:

- `GET /dashboard` returns the collection account and balances.
- A sandbox credit produces a pay-in and a split run (or a clear skip reason).
- A payout failure returns the principal to the collection balance.
- `GET /statements/transactions.csv` and `GET /statements/transactions.pdf` download.
- A missed webhook credit is recovered by the poller after one worker interval.
- After setting provider/SMTP credentials, run `pnpm proof:providers` and record sanitized
  results in `docs/PROOF.md`.

## 7. Rollback and operations

- Migrations are forward-only. Take a Neon branch/snapshot before deploying schema changes.
- Roll back code with Render's previous deploy; do not roll back migrations.
- Logs go to Render. The API never logs request bodies, tokens, BVN/NIN, or full account numbers.
- Neon free tier suspends idle databases; the first query after wake can exceed a webhook's
  10-second budget. Keep the API warm (and wake the database from the external pinger) or
  upgrade the database for demos.
