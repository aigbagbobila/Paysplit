import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { PostgresThrottlerStorage } from '../common/postgres-throttler.storage';
import { PROVIDER_BALANCE, PROVIDER_FEE_EXPENSE } from '../ledger/postings';
import { HepaidError } from '../providers/hepaid/hepaid.client';
import { startTestDatabase } from '../testing/db-harness';
import type { TestDatabase } from '../testing/db-harness';
import {
  buildFixture,
  collectionBalance,
  createTestUser,
  creditPayIn,
  creditWebhookEvent,
  resetDatabase,
} from '../testing/fixtures';
import type { TestFixture, TestUser } from '../testing/fixtures';

describe('DB integration — workers, reliability jobs, PDFs, throttling', () => {
  let db: TestDatabase;
  let f: TestFixture;
  const future = () => new Date(Date.now() + 60_000);

  beforeAll(async () => {
    db = await startTestDatabase();
  }, 60_000);

  afterAll(async () => {
    await db.stop();
  });

  beforeEach(async () => {
    await resetDatabase(db);
    f = buildFixture(db);
  });

  async function singleBeneficiaryRule(user: TestUser, amount = 10_000_000n) {
    await f.prisma.splitRule.deleteMany({ where: { userId: user.id } });
    await f.prisma.splitRule.create({
      data: {
        userId: user.id,
        name: 'Payout',
        kind: 'FIXED',
        fixedAmountKobo: amount,
        destinationType: 'BENEFICIARY',
        beneficiaryId: user.beneficiaryId,
        priority: 1,
        enabled: true,
      },
    });
  }

  it('queues a webhook quickly and the worker processes it end to end', async () => {
    const user = await createTestUser(f, 'queued', { withRules: true });
    const event = creditWebhookEvent(user, 'txn_queued_1');

    const queued = await f.webhooks.handle(event);
    expect(queued.queued).toBe(true);

    // The request path only persisted + enqueued; no payouts happened yet.
    expect(await f.prisma.payIn.count({ where: { userId: user.id } })).toBe(0);
    expect(await f.prisma.splitRun.count({ where: { userId: user.id } })).toBe(0);
    expect(f.hepaid.createTransferCalls).toHaveLength(0);
    const row = await f.prisma.webhookEvent.findUniqueOrThrow({
      where: { providerEventId: event.id },
    });
    expect(row.status).toBe('RECEIVED');
    expect(await f.prisma.job.count({ where: { status: 'PENDING' } })).toBe(1);

    const processed = await f.worker.drainJobs(future());

    expect(processed).toBe(2);
    expect(await f.prisma.payIn.count({ where: { userId: user.id } })).toBe(1);
    expect(await f.prisma.splitRun.count({ where: { userId: user.id } })).toBe(1);
    expect(await f.prisma.transfer.count({ where: { userId: user.id } })).toBe(1);
    expect(
      (await f.prisma.webhookEvent.findUniqueOrThrow({ where: { id: row.id } })).status,
    ).toBe('PROCESSED');
    expect(await f.prisma.job.count({ where: { status: 'DONE' } })).toBe(2);
  });

  it('reconciles a PROCESSING transfer to FAILED and reverses the ledger', async () => {
    const user = await createTestUser(f, 'reconcile-fail');
    await singleBeneficiaryRule(user);
    await creditPayIn(f, user);
    f.hepaid.createTransferImpl = async () => {
      throw new HepaidError('network_error', 0, 'timeout');
    };

    const run = await f.engine.runManual(user.id, 'idem-reconcile-fail');
    expect(run.status).toBe('PROCESSING');
    const stuck = await f.prisma.transfer.findFirstOrThrow({ where: { userId: user.id } });
    expect(stuck.status).toBe('PROCESSING');
    expect(stuck.nextRetryAt).not.toBeNull();
    expect(await collectionBalance(f, user.id)).toBe(50_000_000n);

    f.hepaid.getTransferImpl = async (reference) => ({
      id: 'hp_reconciled',
      reference,
      status: 'Failed',
      amount: 10_000_000,
      fee: 5_000,
      currency: 'NGN',
      recipient: { bankCode: '057', accountNumber: '0000000000', accountName: 'TEST' },
      failureReason: 'insufficient_balance',
    });
    const result = await f.transferReconciler.reconcileDue(future());
    expect(result).toMatchObject({ checked: 1, updated: 1 });

    const updated = await f.prisma.transfer.findUniqueOrThrow({ where: { id: stuck.id } });
    expect(updated.status).toBe('FAILED');
    expect(await collectionBalance(f, user.id)).toBe(60_000_000n);
    expect(await f.ledger.getBalance(PROVIDER_BALANCE)).toBe(58_800_000n);
    const item = await f.prisma.splitRunItem.findUniqueOrThrow({
      where: { id: updated.splitRunItemId },
    });
    expect(item.status).toBe('FAILED');
  });

  it('caps reconciliation attempts, fails with manual_review and returns the money', async () => {
    const user = await createTestUser(f, 'reconcile-cap');
    await singleBeneficiaryRule(user);
    await creditPayIn(f, user);
    f.hepaid.createTransferImpl = async () => {
      throw new HepaidError('network_error', 0, 'timeout');
    };
    await f.engine.runManual(user.id, 'idem-reconcile-cap');
    const transfer = await f.prisma.transfer.findFirstOrThrow({ where: { userId: user.id } });

    f.hepaid.getTransferImpl = async () => {
      throw new HepaidError('network_error', 0, 'down');
    };

    let now = new Date(Date.now() + 60_000);
    for (let i = 0; i < 4; i += 1) {
      await f.transferReconciler.reconcileDue(now);
      now = new Date(now.getTime() + 3_600_000);
    }

    const failed = await f.prisma.transfer.findUniqueOrThrow({ where: { id: transfer.id } });
    expect(failed.status).toBe('FAILED');
    expect(failed.failureReason).toBe('manual_review');
    expect(failed.attempts).toBeGreaterThanOrEqual(5);
    expect(await collectionBalance(f, user.id)).toBe(60_000_000n);
    expect(await f.ledger.getBalance(PROVIDER_BALANCE)).toBe(58_800_000n);
    const notifications = await f.prisma.notification.findMany({
      where: { userId: user.id, type: 'TRANSFER_FAILED' },
    });
    expect(notifications).toHaveLength(1);
  });

  it('recovers a missed pay-in via listCredits and splits it through the queue', async () => {
    const user = await createTestUser(f, 'missed', { withRules: true });
    f.hepaid.listCreditsImpl = async () => ({
      items: [
        {
          id: 'txn_missed_1',
          reference: 'va-ref-missed-1',
          status: 'Succeeded',
          amount: 60_000_000,
          amountPaid: 60_000_000,
          fee: 1_200_000,
          currency: 'NGN',
          paidAt: new Date().toISOString(),
        },
      ],
      page: 1,
      pageSize: 50,
      totalCount: 1,
    });

    const polled = await f.payInPoller.pollDue(new Date());
    expect(polled).toMatchObject({ accounts: 1, ingested: 1 });
    const payIn = await f.prisma.payIn.findFirstOrThrow({ where: { userId: user.id } });
    expect(payIn.source).toBe('POLL');
    expect(payIn.grossKobo).toBe(60_000_000n);
    expect(await f.prisma.splitRun.count({ where: { userId: user.id } })).toBe(0);
    expect(await f.prisma.job.count({ where: { queue: 'split.run', status: 'PENDING' } })).toBe(1);

    await f.worker.drainJobs(future());
    expect(await f.prisma.splitRun.count({ where: { userId: user.id } })).toBe(1);
    expect(await f.prisma.transfer.count({ where: { userId: user.id } })).toBe(1);

    // Poll again immediately: account is not stale, so it is not polled.
    const again = await f.payInPoller.pollDue(new Date());
    expect(again.accounts).toBe(0);
  });

  it('alerts on provider balance drift without auto-correcting the ledger', async () => {
    const user = await createTestUser(f, 'drift', { withRules: true });
    await creditPayIn(f, user);

    f.hepaid.getBalancesImpl = async () => [
      { currency: 'NGN', mode: 'Test' as const, available: 58_800_000, inTransit: 0 },
    ];
    const matched = await f.balanceReconciler.reconcile();
    expect(matched).toMatchObject({
      ledgerKobo: 58_800_000n,
      providerKobo: 58_800_000n,
      driftKobo: 0n,
      balanced: true,
    });

    f.hepaid.getBalancesImpl = async () => [
      { currency: 'NGN', mode: 'Test' as const, available: 58_000_000, inTransit: 0 },
    ];
    const drift = await f.balanceReconciler.reconcile();
    expect(drift.balanced).toBe(false);
    expect(drift.driftKobo).toBe(-800_000n);
    // Ledger is untouched.
    expect(await f.ledger.getBalance(PROVIDER_BALANCE)).toBe(58_800_000n);
    const alerts = await f.prisma.auditLog.findMany({
      where: { action: 'PROVIDER_BALANCE_DRIFT' },
    });
    expect(alerts).toHaveLength(1);
    expect(alerts[0]?.after).toMatchObject({
      ledgerKobo: '58800000',
      providerKobo: '58000000',
      driftKobo: '-800000',
    });
  });

  it('reconciles actual transfer fees vs the estimate with a correcting journal', async () => {
    const user = await createTestUser(f, 'fee');
    await singleBeneficiaryRule(user);
    await creditPayIn(f, user);
    f.hepaid.createTransferImpl = async (input) => ({
      id: 'hp_fee',
      reference: input.reference,
      status: 'Succeeded',
      amount: input.amount,
      fee: 7_000,
      currency: 'NGN',
      recipient: input.recipient,
      failureReason: null,
    });

    const run = await f.engine.runManual(user.id, 'idem-fee-reconcile');
    expect(run.status).toBe('COMPLETED');

    const transfer = await f.prisma.transfer.findFirstOrThrow({ where: { userId: user.id } });
    expect(transfer.feeKobo).toBe(7_000n);
    expect(await f.ledger.getBalance(PROVIDER_FEE_EXPENSE)).toBe(1_207_000n);
    expect(await f.ledger.getBalance(PROVIDER_BALANCE)).toBe(48_793_000n);

    const adjustments = await db.query<{ kind: string; metadata: unknown }>(
      `SELECT kind, metadata FROM journal_entries WHERE kind = 'FEE_ADJUSTMENT'`,
    );
    expect(adjustments).toHaveLength(1);

    // Replaying the webhook does not post a second adjustment or edit lines.
    await f.transfers.handleWebhook('transfer.succeeded', {
      transfer: { reference: transfer.providerReference, status: 'Succeeded', fee: 7_000 },
    });
    expect(
      await db.query(`SELECT 1 FROM journal_entries WHERE kind = 'FEE_ADJUSTMENT'`),
    ).toHaveLength(1);
    expect(await f.ledger.getBalance(PROVIDER_FEE_EXPENSE)).toBe(1_207_000n);
  });

  it('produces PDF receipts for pay-ins and payouts and a PDF statement', async () => {
    const user = await createTestUser(f, 'pdf', { withRules: true });
    const credit = await creditPayIn(f, user);
    const run = await f.engine.runManual(user.id, 'idem-pdf');
    expect(run.status).toBe('COMPLETED');
    const transfer = await f.prisma.transfer.findFirstOrThrow({ where: { userId: user.id } });

    const payInPdf = await f.payIns.getReceiptPdf(user.id, credit.payInId as string);
    expect(payInPdf.subarray(0, 8).toString('latin1')).toBe('%PDF-1.4');
    const payInText = payInPdf.toString('latin1');
    expect(payInText).toContain('PaySplit Salary Credit Receipt');
    expect(payInText).toContain('Gross: NGN 600,000.00');
    expect(payInText).toContain('%%EOF');

    const transferPdf = await f.transfers.getReceiptPdf(user.id, transfer.id);
    expect(transferPdf.subarray(0, 8).toString('latin1')).toBe('%PDF-1.4');
    expect(transferPdf.toString('latin1')).toContain('PaySplit Payout Receipt');

    const statementPdf = await f.statements.transactionsPdf(user.id, {});
    expect(statementPdf.subarray(0, 8).toString('latin1')).toBe('%PDF-1.4');
    const statementText = statementPdf.toString('latin1');
    expect(statementText).toContain('PaySplit Transactions Statement');
    expect(statementText).toContain(transfer.providerReference);
  });

  it('persists rate-limit counters in Postgres across storage instances', async () => {
    const storage = new PostgresThrottlerStorage(f.prisma);
    const first = await storage.increment('ip:1', 60_000, 2, 0, 'default');
    expect(first).toMatchObject({ totalHits: 1, isBlocked: false });
    const second = await storage.increment('ip:1', 60_000, 2, 0, 'default');
    expect(second).toMatchObject({ totalHits: 2, isBlocked: false });
    const third = await storage.increment('ip:1', 60_000, 2, 0, 'default');
    expect(third).toMatchObject({ totalHits: 3, isBlocked: true });
    expect(third.timeToBlockExpire).toBeGreaterThan(0);

    const restarted = new PostgresThrottlerStorage(f.prisma);
    const afterRestart = await restarted.increment('ip:1', 60_000, 2, 0, 'default');
    expect(afterRestart).toMatchObject({ totalHits: 4, isBlocked: true });
    expect(
      await f.prisma.rateLimitCounter.findUnique({ where: { key: 'default:ip:1' } }),
    ).not.toBeNull();
  });

  it('cleans up expired idempotency keys, rate limits, finished jobs and old webhooks', async () => {
    const now = new Date();
    const old = new Date(now.getTime() - 40 * 86_400_000);

    const oldJob = await f.prisma.job.create({
      data: { queue: 'split.run', payload: { payInId: 'old' }, status: 'DONE' },
    });
    await db.exec(`UPDATE jobs SET updated_at = '${old.toISOString()}' WHERE id = '${oldJob.id}'`);
    await f.prisma.job.create({
      data: { queue: 'split.run', payload: { payInId: 'fresh' }, status: 'DONE' },
    });
    await f.prisma.rateLimitCounter.create({
      data: { key: 'expired', totalHits: 1, expiresAt: old },
    });
    await f.prisma.idempotencyKey.create({
      data: { key: 'expired-key', userId: crypto.randomUUID(), endpoint: 'x', expiresAt: old },
    });
    await f.prisma.webhookEvent.create({
      data: {
        provider: 'hepaid',
        providerEventId: 'old-event',
        type: 'ping',
        payload: {},
        signatureVerified: true,
        status: 'PROCESSED',
        receivedAt: old,
      },
    });
    await f.prisma.webhookEvent.create({
      data: {
        provider: 'hepaid',
        providerEventId: 'fresh-event',
        type: 'ping',
        payload: {},
        signatureVerified: true,
        status: 'PROCESSED',
      },
    });

    const cleaned = await f.jobs.cleanup(now, { jobDays: 7, webhookDays: 30 });
    expect(cleaned).toEqual({ jobs: 1, rateLimits: 1, webhookEvents: 1, idempotencyKeys: 1 });
    expect(await f.prisma.job.count()).toBe(1);
    expect(await f.prisma.webhookEvent.count()).toBe(1);
    expect(await f.prisma.rateLimitCounter.count()).toBe(0);
    expect(await f.prisma.idempotencyKey.count()).toBe(0);
  });
});
