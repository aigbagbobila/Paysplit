# Deployment

PaySplit is a pnpm monorepo. `render.yaml` defines **two Render free web services** in Frankfurt:
`paysplit-api-live` (NestJS, with the in-process worker enabled) and `paysplit-web-live` (Next.js, which
needs a Node server because Clerk runs on the server). Postgres is **Neon**. There is **no Render
cron service** (Render cron jobs are not free); `.github/workflows/tick.yml` calls the tick
endpoint instead. Test mode only: the API refuses live HePaid keys. The demo simulator is enabled in
`render.yaml` for the submission and can be switched off afterwards.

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

## 2. API service (`paysplit-api-live` on Render)

The repository contains `render.yaml`; create a Blueprint from it in the Render dashboard
(**New → Blueprint**, region Frankfurt).

- Build: `pnpm install --frozen-lockfile`, build shared, generate Prisma client, build the API.
- Start: `prisma migrate deploy` then `node apps/api/dist/main.js`.
- Health check: `/health`.
- The process binds `0.0.0.0` and honours Render's `PORT` (falls back to `API_PORT`).
- Free instances sleep after 15 idle minutes and wake in about one minute.

Enter these secrets in the Render dashboard (never commit them):

| Variable                                                                                  | Notes                                                                            |
| ----------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------- |
| `DATABASE_URL` / `DIRECT_DATABASE_URL`                                                    | Neon pooled and direct URLs                                                      |
| `CLERK_SECRET_KEY`, `CLERK_PUBLISHABLE_KEY`, `CLERK_JWKS_URL`, `CLERK_ISSUER`, `CLERK_AUTHORIZED_PARTIES` | Clerk test app; authorized parties is the exact web origin. `CLERK_JWKS_URL`/`CLERK_ISSUER` are optional when `CLERK_PUBLISHABLE_KEY` is set (the issuer/JWKS are derived from the publishable key and the API falls back across candidate JWKS URLs). Check `GET /health/auth` for a secret-free diagnostic |
| `API_PUBLIC_URL`                                                                          | e.g. `https://paysplit-api-live.onrender.com`                                         |
| `WEB_ORIGIN`                                                                              | Exact Render web origin, no trailing slash (API CORS allow-list)                 |
| `HEPAID_SECRET_KEY`, `HEPAID_WEBHOOK_SECRET`                                              | `hp_test_sk_…` and `whsec_…`; the env schema rejects live keys                   |
| `DOJAH_APP_ID`, `DOJAH_SECRET_KEY`                                                        | Dojah sandbox                                                                    |
| `SMTP_HOST`, `SMTP_USER`, `SMTP_PASS`, `SMTP_FROM`                                        | ZeptoMail or any SMTP provider; `SMTP_PORT` is fixed at 587 (STARTTLS)            |
| `INTERNAL_TICK_SECRET`                                                                    | Long random string (min 16 chars); same value goes in GitHub Actions secrets     |

Fixed values from `render.yaml`: `NODE_ENV=production`, `LOG_LEVEL=info`, `API_PORT=3001`,
`CLERK_API_URL=https://api.clerk.com`, `HEPAID_BASE_URL` (dev host),
`HEPAID_FEE_ESTIMATE_KOBO=5000`, `HEPAID_RATE_LIMIT_PER_MIN=240`, `HEPAID_MAX_CONCURRENCY=4`,
`DOJAH_BASE_URL=https://sandbox.dojah.io`, `DOJAH_MATCH_THRESHOLD=80`, `SMTP_PORT=587`,
`ENABLE_SANDBOX_SIMULATION=true` (demo only), `ENABLE_WORKERS=true`, `WORKER_INTERVAL_MS=3000`,
`WEBHOOK_EVENT_RETENTION_DAYS=30`, `JOB_RETENTION_DAYS=7`.

`ENABLE_SANDBOX_SIMULATION=true` is set in `render.yaml` for the demo so the **Simulate salary
(demo)** button works without a real credit. It is safe to leave on for the submission demo;
set it to `false` after the demo to hide the simulator. `HEPAID_BASE_URL` stays on the HePaid development host in test mode.
`hp_test_` keys remain enforced in production; the development host is allowed because HePaid has
no separate sandbox host. Rotate any test key or SMTP password that has been exposed in chat/brief
before use.

Worker settings: `ENABLE_WORKERS=true` runs the in-process loop that drains the Postgres
`jobs` table (`webhook.process`, `split.run`), reconciles due transfers, polls stale
collection accounts for missed pay-ins, alerts on provider balance drift, and prunes finished
jobs / expired rate-limit counters / expired idempotency keys / old processed webhooks. Tune
with `WORKER_INTERVAL_MS` (default 3000), `JOB_RETENTION_DAYS` (default 7) and
`WEBHOOK_EVENT_RETENTION_DAYS` (default 30). If you run multiple API instances, the
`FOR UPDATE SKIP LOCKED` queue and Postgres rate-limit storage are safe across them; advisory
locks serialize split runs per user.

## 3. Web service (`paysplit-web-live` on Render)

The Blueprint creates `paysplit-web-live` as a second Node web service in Frankfurt.

1. Enter `NEXT_PUBLIC_API_URL` (for example `https://paysplit-api-live.onrender.com`) and
   `NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY` in the Render dashboard. Both are read at build time.
2. Add the Render web origin (for example `https://paysplit-web-live.onrender.com`) to:
   - the API service's `WEB_ORIGIN`,
   - the API service's `CLERK_AUTHORIZED_PARTIES`,
   - the Clerk dashboard's allowed origins and redirect URLs
     (`https://<web-host>/sign-in`, `https://<web-host>/sign-up`, `https://<web-host>/dashboard`).
3. The API CORS origin is the exact `WEB_ORIGIN` value; no trailing slash.

The web build runs in the repo root: install with the frozen lockfile, build shared, then
`pnpm --filter @paysplit/web build`. Start with `pnpm --filter @paysplit/web start`.

## 4. Scheduler (GitHub Actions tick + optional UptimeRobot)

There is no Render cron service. `.github/workflows/tick.yml` runs every 10 minutes and on
manual dispatch. It:

1. calls `GET $API_PUBLIC_URL/health` to wake the API and Neon;
2. calls `POST $API_PUBLIC_URL/internal/tick` with header `x-internal-tick-secret`;
3. calls `GET $WEB_URL/` to keep the web service warm when `WEB_URL` is set.

Add these repository secrets (Settings → Secrets and variables → Actions):

- `API_PUBLIC_URL` — the Render API URL, no trailing slash
- `WEB_URL` — the Render web URL, no trailing slash
- `INTERNAL_TICK_SECRET` — the same value set on the Render API service

If a secret is missing the workflow skips the call instead of failing. The secret is compared in
constant time. A missed tick is harmless: the next tick processes the due schedule once and
advances `nextRunAt` past now. The scheduler only catches up pay-ins still in `status='RECEIVED'`
for cycle key `payin:<payInId>`; it never splits an arbitrary collection balance.

As backup, add a free external uptime pinger such as UptimeRobot:

- HTTP(s) monitor for `GET https://<api-host>/health` every 5 minutes (keep-warm).
- Optional second monitor or cron job calling `POST https://<api-host>/internal/tick` with the
  `x-internal-tick-secret` header.

### Free-tier limits

- Render free web services sleep after 15 idle minutes and wake in about one minute.
- Render gives 750 shared instance hours per workspace per month. Two services kept awake use
  about 1,440 hours, so schedule the tick workflow around demos and disable it between demos.
- GitHub Actions scheduled workflows can be delayed or disabled after 60 days of repository
  inactivity; the external pinger covers that gap.

## 5. HePaid webhooks

Point HePaid's test webhook at:

```
https://<api-host>/webhooks/hepaid
```

Use the endpoint's `whsec_…` as `HEPAID_WEBHOOK_SECRET`. A temporary placeholder `whsec_…` value
is enough for the first deploy, before the webhook is registered; replace it when HePaid shows
the real signing secret. Deliveries are verified on the raw body with a five-minute window and
deduplicated on the provider event id. The endpoint must be public; it is `@Public()` and does not
use the Clerk guard. HePaid retries failed deliveries with the same event id, so a Render cold
start is safe.

## 6. Post-deploy smoke checks

```bash
curl -fsS https://<api-host>/health
curl -fsS https://<api-host>/docs >/dev/null   # OpenAPI UI reachable
curl -fsS -X POST -H "x-internal-tick-secret: $INTERNAL_TICK_SECRET" \
  https://<api-host>/internal/tick
```

Then sign in through Clerk and exercise the demo flow in
[`docs/DEMO_SCRIPT.md`](DEMO_SCRIPT.md). Check:

- `GET /dashboard` returns the collection account and balances.
- A sandbox credit produces a pay-in and a split run (or a clear skip reason).
- A payout failure returns the principal and fee to the collection balance.
- `GET /statements/transactions.csv` and `GET /statements/transactions.pdf` download.
- A missed webhook credit is recovered by the poller after one worker interval.
- After setting provider/SMTP credentials, run `pnpm proof:providers` and record sanitized
  results in `docs/PROOF.md`.

## 7. Rollback and operations

- Migrations are forward-only. Take a Neon branch/snapshot before deploying schema changes.
- Roll back code with Render's previous deploy; do not roll back migrations.
- Logs go to Render. The API never logs request bodies, tokens, BVN/NIN, or full account numbers.
- Neon free tier suspends idle databases; the first query after wake can exceed a webhook's
  10-second budget. Keep the API warm during demos or upgrade the database for demos.
