import { BadRequestException } from '@nestjs/common';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  collectionBalance,
  createTestUser,
  creditPayIn,
  creditWebhookEvent,
  resetDatabase,
  TEST_ENV,
  buildFixture,
} from '../testing/fixtures';
import type { TestFixture, TestUser } from '../testing/fixtures';
import { startTestDatabase } from '../testing/db-harness';
import type { TestDatabase } from '../testing/db-harness';
import {
  collectionAccountCode,
  PROVIDER_BALANCE,
  PROVIDER_FEE_EXPENSE,
} from '../ledger/postings';
import { savingsAccountCode } from '../ledger/postings';

void TEST_ENV;

describe('DB integration — split engine, ledger and idempotency', () => {
  let db: TestDatabase;
  let f: TestFixture;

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

  async function setRules(
    user: TestUser,
    rules: Array<
      | { kind: 'FIXED'; amount: bigint; destination: 'SAVINGS' | 'BENEFICIARY' }
      | { kind: 'PERCENT'; bps: number; destination: 'SAVINGS' | 'BENEFICIARY' }
    >,
  ): Promise<void> {
    await f.prisma.splitRule.deleteMany({ where: { userId: user.id } });
    await f.prisma.splitRule.createMany({
      data: rules.map((rule, index) => ({
        userId: user.id,
        name: `Rule ${index + 1}`,
        kind: rule.kind,
        fixedAmountKobo: rule.kind === 'FIXED' ? rule.amount : null,
        percentBps: rule.kind === 'PERCENT' ? rule.bps : null,
        destinationType: rule.destination,
        beneficiaryId: rule.destination === 'BENEFICIARY' ? user.beneficiaryId : null,
        savingsWalletId: rule.destination === 'SAVINGS' ? user.walletId : null,
        priority: index + 1,
        enabled: true,
      })),
    });
  }

  it('runs a full split: savings move by ledger, beneficiaries by payout, remainder stays', async () => {
    const user = await createTestUser(f, 'full', { withRules: true });
    const credit = await creditPayIn(f, user);
    expect(credit.payInId).toBeTruthy();
    expect(await collectionBalance(f, user.id)).toBe(60_000_000n);

    const run = await f.engine.runManual(user.id, 'idem-full-run-1');

    expect(run.status).toBe('COMPLETED');
    expect(run.grossKobo).toBe('60000000');
    expect(run.allocatedKobo).toBe('21000000');
    expect(run.remainderKobo).toBe('39000000');
    expect(run.items.map((item) => item.status)).toEqual([
      'SUCCEEDED',
      'SUCCEEDED',
      'SUCCEEDED',
    ]);
    expect(run.items.map((item) => item.amountKobo)).toEqual(['5000000', '10000000', '6000000']);

    expect(await collectionBalance(f, user.id)).toBe(39_000_000n);
    expect(await f.ledger.getBalance(user.walletLedgerCode)).toBe(11_000_000n);
    expect(await f.ledger.getBalance(PROVIDER_BALANCE)).toBe(48_795_000n);
    expect(await f.ledger.getBalance(PROVIDER_FEE_EXPENSE)).toBe(1_205_000n);

    const transfers = await f.prisma.transfer.findMany({ where: { userId: user.id } });
    expect(transfers).toHaveLength(1);
    expect(transfers[0]?.amountKobo).toBe(10_000_000n);
    expect(transfers[0]?.status).toBe('SUCCEEDED');
    expect(f.hepaid.createTransferCalls).toHaveLength(1);
    expect(f.hepaid.createTransferCalls[0]?.input.amount).toBe(10_000_000);
  });

  it('replays the same manual idempotency key without paying twice', async () => {
    const user = await createTestUser(f, 'manual-idem', { withRules: true });
    await creditPayIn(f, user);

    const first = await f.engine.runManual(user.id, 'idem-key-same');
    const second = await f.engine.runManual(user.id, 'idem-key-same');

    expect(second.id).toBe(first.id);
    expect(await f.prisma.splitRun.count({ where: { userId: user.id } })).toBe(1);
    expect(await f.prisma.transfer.count({ where: { userId: user.id } })).toBe(1);
    expect(f.hepaid.createTransferCalls).toHaveLength(1);
    expect(await collectionBalance(f, user.id)).toBe(39_000_000n);
  });

  it('replays the same credit webhook without a duplicate pay-in, run or payout', async () => {
    const user = await createTestUser(f, 'webhook-replay', { withRules: true });
    const event = creditWebhookEvent(user, 'txn_replay_1');

    await f.webhooks.handle(event);
    await f.webhooks.handle(event);
    // A different event id carrying the same provider transaction must also
    // be a no-op for money.
    await f.webhooks.handle({ ...event, id: 'evt_replay_1_duplicate' });
    await f.worker.drainJobs(new Date(Date.now() + 1_000));

    expect(await f.prisma.payIn.count({ where: { userId: user.id } })).toBe(1);
    expect(await f.prisma.splitRun.count({ where: { userId: user.id } })).toBe(1);
    expect(await f.prisma.transfer.count({ where: { userId: user.id } })).toBe(1);
    expect(f.hepaid.createTransferCalls).toHaveLength(1);
    expect(await collectionBalance(f, user.id)).toBe(39_000_000n);
    expect(await f.prisma.webhookEvent.count()).toBe(2);
  });

  it('serialises two concurrent runs for the same cycle so exactly one wins', async () => {
    const user = await createTestUser(f, 'concurrent', { withRules: true });
    await creditPayIn(f, user);

    const [a, b] = await Promise.all([
      f.engine.runManual(user.id, 'idem-concurrent-key'),
      f.engine.runManual(user.id, 'idem-concurrent-key'),
    ]);

    expect(a.id).toBe(b.id);
    expect(await f.prisma.splitRun.count({ where: { userId: user.id } })).toBe(1);
    expect(await f.prisma.transfer.count({ where: { userId: user.id } })).toBe(1);
    expect(f.hepaid.createTransferCalls).toHaveLength(1);
    expect(await collectionBalance(f, user.id)).toBe(39_000_000n);
  });

  it('produces exactly one run for a salary credit plus a scheduler tick in the same cycle', async () => {
    const user = await createTestUser(f, 'cycle-once', { withRules: true });
    const due = new Date('2026-12-25T08:00:00.000Z');
    await f.prisma.paySchedule.create({
      data: {
        userId: user.id,
        dayOfMonth: 25,
        enabled: true,
        nextRunAt: due,
        timezone: 'Africa/Lagos',
      },
    });

    await f.webhooks.handle(
      creditWebhookEvent(user, 'txn_cycle_1', { eventId: 'evt_cycle_1' }),
    );
    await f.worker.drainJobs(new Date(Date.now() + 1_000));
    expect(await f.prisma.splitRun.count({ where: { userId: user.id } })).toBe(1);

    const tick = await f.scheduler.tick(new Date('2026-12-25T09:00:00.000Z'));

    expect(tick.processed).toBe(1);
    expect(tick.runs).toBe(0);
    expect(await f.prisma.splitRun.count({ where: { userId: user.id } })).toBe(1);
    expect(await f.prisma.transfer.count({ where: { userId: user.id } })).toBe(1);
    const schedule = await f.prisma.paySchedule.findUniqueOrThrow({
      where: { userId: user.id },
    });
    expect(schedule.nextRunAt.toISOString()).toBe('2027-01-25T08:00:00.000Z');
  });

  it('catches up an unsplit pay-in from the scheduler exactly once', async () => {
    const user = await createTestUser(f, 'cycle-catchup', { withRules: true });
    await f.prisma.paySchedule.create({
      data: {
        userId: user.id,
        dayOfMonth: 10,
        enabled: true,
        nextRunAt: new Date('2026-12-10T08:00:00.000Z'),
      },
    });
    // Ingested without the webhook path running the split.
    await creditPayIn(f, user, { transactionId: 'txn_catchup' });
    expect(await f.prisma.splitRun.count({ where: { userId: user.id } })).toBe(0);

    const firstTick = await f.scheduler.tick(new Date('2026-12-10T09:00:00.000Z'));
    expect(firstTick.runs).toBe(1);
    expect(await f.prisma.splitRun.count({ where: { userId: user.id } })).toBe(1);

    // Make the schedule due again: the split salary must not be split twice.
    await f.prisma.paySchedule.update({
      where: { userId: user.id },
      data: { nextRunAt: new Date('2026-12-11T08:00:00.000Z') },
    });
    const secondTick = await f.scheduler.tick(new Date('2026-12-11T09:00:00.000Z'));
    expect(secondTick.runs).toBe(0);
    expect(await f.prisma.splitRun.count({ where: { userId: user.id } })).toBe(1);
  });

  it('returns principal and fee to the collection account when a payout fails', async () => {
    const user = await createTestUser(f, 'failed');
    await setRules(user, [{ kind: 'FIXED', amount: 10_000_000n, destination: 'BENEFICIARY' }]);
    await creditPayIn(f, user);
    f.hepaid.createTransferImpl = async (input) => ({
      id: 'hp_failed',
      reference: input.reference,
      status: 'Failed',
      amount: input.amount,
      fee: 5_000,
      currency: 'NGN',
      recipient: input.recipient,
      failureReason: 'insufficient_balance',
    });

    const run = await f.engine.runManual(user.id, 'idem-failure');

    expect(run.status).toBe('FAILED');
    expect(run.items[0]?.status).toBe('FAILED');
    const transfer = await f.prisma.transfer.findFirstOrThrow({
      where: { userId: user.id },
    });
    expect(transfer.status).toBe('FAILED');
    expect(transfer.failureReason).toBe('insufficient_balance');
    // Pay-in net 58.8M; failed transfer restores the provider balance and fee.
    expect(await collectionBalance(f, user.id)).toBe(60_000_000n);
    expect(await f.ledger.getBalance(PROVIDER_BALANCE)).toBe(58_800_000n);
    expect(await f.ledger.getBalance(PROVIDER_FEE_EXPENSE)).toBe(1_200_000n);

    const journals = await db.query<{ kind: string }>(
      `SELECT kind FROM journal_entries WHERE reference LIKE 'transfer:failed:%'`,
    );
    expect(journals).toHaveLength(1);
    const notifications = await f.prisma.notification.findMany({
      where: { userId: user.id },
    });
    expect(notifications.some((n) => n.type === 'TRANSFER_FAILED')).toBe(true);
  });

  it('returns principal but keeps the fee when a payout is reversed', async () => {
    const user = await createTestUser(f, 'reversed');
    await setRules(user, [{ kind: 'FIXED', amount: 10_000_000n, destination: 'BENEFICIARY' }]);
    await creditPayIn(f, user);

    const run = await f.engine.runManual(user.id, 'idem-reversal');
    expect(run.status).toBe('COMPLETED');
    expect(await collectionBalance(f, user.id)).toBe(50_000_000n);
    expect(await f.ledger.getBalance(PROVIDER_BALANCE)).toBe(48_795_000n);

    const transfer = await f.prisma.transfer.findFirstOrThrow({ where: { userId: user.id } });
    await f.transfers.handleWebhook('transfer.reversed', {
      transfer: { id: 'hp_reversed', reference: transfer.providerReference, status: 'Reversed' },
    });

    const updated = await f.prisma.transfer.findUniqueOrThrow({ where: { id: transfer.id } });
    expect(updated.status).toBe('REVERSED');
    const item = await f.prisma.splitRunItem.findUniqueOrThrow({
      where: { id: updated.splitRunItemId },
    });
    expect(item.status).toBe('REVERSED');
    expect(await collectionBalance(f, user.id)).toBe(60_000_000n);
    // Principal returned, fee stays spent.
    expect(await f.ledger.getBalance(PROVIDER_BALANCE)).toBe(58_795_000n);
    expect(await f.ledger.getBalance(PROVIDER_FEE_EXPENSE)).toBe(1_205_000n);
  });

  it('skips a fixed rule the salary cannot cover instead of deducting part of it', async () => {
    const user = await createTestUser(f, 'short-fixed');
    await setRules(user, [
      { kind: 'FIXED', amount: 5_000_000n, destination: 'SAVINGS' },
      { kind: 'FIXED', amount: 8_000_000n, destination: 'BENEFICIARY' },
    ]);
    await creditPayIn(f, user, { grossKobo: 10_000_000n, feeKobo: 200_000n });

    const run = await f.engine.runManual(user.id, 'idem-short-fixed');

    expect(run.status).toBe('PARTIALLY_COMPLETED');
    expect(run.grossKobo).toBe('10000000');
    expect(run.allocatedKobo).toBe('5000000');
    expect(run.remainderKobo).toBe('5000000');
    expect(run.items[0]).toMatchObject({
      destinationType: 'SAVINGS',
      requestedKobo: '5000000',
      amountKobo: '5000000',
      status: 'SUCCEEDED',
    });
    expect(run.items[1]).toMatchObject({
      destinationType: 'BENEFICIARY',
      requestedKobo: '8000000',
      amountKobo: '0',
      status: 'SKIPPED',
      skipReason: 'INSUFFICIENT_FUNDS',
    });
    expect(await f.ledger.getBalance(savingsAccountCode(user.id, user.walletId))).toBe(
      5_000_000n,
    );
    expect(await f.prisma.transfer.count({ where: { userId: user.id } })).toBe(0);
    expect(await collectionBalance(f, user.id)).toBe(5_000_000n);
    const notifications = await f.prisma.notification.findMany({
      where: { userId: user.id },
    });
    expect(notifications.some((n) => n.title === 'Some rules were skipped')).toBe(true);
  });

  it('deducts nothing when the salary cannot cover the first rule', async () => {
    const user = await createTestUser(f, 'unfunded');
    await setRules(user, [
      { kind: 'FIXED', amount: 5_000_000n, destination: 'SAVINGS' },
      { kind: 'FIXED', amount: 3_000_000n, destination: 'BENEFICIARY' },
    ]);
    await creditPayIn(f, user, { grossKobo: 1_000_000n, feeKobo: 0n });

    const run = await f.engine.runManual(user.id, 'idem-short');

    expect(run.status).toBe('PARTIALLY_COMPLETED');
    expect(run.grossKobo).toBe('1000000');
    expect(run.allocatedKobo).toBe('0');
    expect(run.remainderKobo).toBe('1000000');
    expect(run.items.map((item) => item.status)).toEqual(['SKIPPED', 'SKIPPED']);
    expect(run.items.every((item) => item.skipReason === 'INSUFFICIENT_FUNDS')).toBe(true);
    expect(await collectionBalance(f, user.id)).toBe(1_000_000n);
    expect(await f.ledger.getBalance(savingsAccountCode(user.id, user.walletId))).toBe(0n);
    expect(await f.prisma.transfer.count({ where: { userId: user.id } })).toBe(0);

    await expect(f.engine.runManual(user.id, 'idem-short-again')).rejects.toMatchObject({
      status: 400,
    });
  });

  it('never deducts again when a manual run is repeated after the salary was split', async () => {
    const user = await createTestUser(f, 'no-double', { withRules: true });
    await creditPayIn(f, user);

    const first = await f.engine.runManual(user.id, 'idem-first-click');
    const walletAfterFirst = await f.ledger.getBalance(user.walletLedgerCode);
    const collectionAfterFirst = await collectionBalance(f, user.id);

    const error = await f.engine
      .runManual(user.id, 'idem-second-click')
      .catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(BadRequestException);
    expect((error as BadRequestException).getResponse()).toMatchObject({ code: 'ALREADY_SPLIT' });

    expect(first.status).toBe('COMPLETED');
    expect(await f.prisma.splitRun.count({ where: { userId: user.id } })).toBe(1);
    expect(f.hepaid.createTransferCalls).toHaveLength(1);
    expect(await f.ledger.getBalance(user.walletLedgerCode)).toBe(walletAfterFirst);
    expect(await collectionBalance(f, user.id)).toBe(collectionAfterFirst);
    expect(await f.prisma.idempotencyKey.count({ where: { userId: user.id } })).toBe(1);
  });

  it('refuses a run with no salary credit', async () => {
    const user = await createTestUser(f, 'empty', { withRules: true });
    await expect(f.engine.runManual(user.id, 'idem-empty-key')).rejects.toMatchObject({
      status: 400,
    });
    expect(await f.prisma.splitRun.count({ where: { userId: user.id } })).toBe(0);
    expect(collectionAccountCode(user.id)).toContain(user.id);
  });
});
