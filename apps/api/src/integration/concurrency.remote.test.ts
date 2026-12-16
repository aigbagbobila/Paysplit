import { PrismaClient } from '@prisma/client';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { TestDatabase } from '../testing/db-harness';
import { buildFixture, collectionBalance, createTestUser, creditPayIn } from '../testing/fixtures';
import type { TestFixture } from '../testing/fixtures';

/**
 * Real multi-connection race. PGlite is single-connection, so this test only
 * runs when REMOTE_TEST_DATABASE_URL points at a disposable Postgres database
 * (CI provides one). It proves the advisory lock and cycle-key unique guard
 * across two independent Prisma clients, not just two service instances.
 */
const remoteUrl = process.env.REMOTE_TEST_DATABASE_URL;
const describeRemote = remoteUrl ? describe : describe.skip;
/** Remote databases such as Neon add network latency per query; raise this if needed. */
const remoteTimeoutMs = Number(process.env.REMOTE_TEST_TIMEOUT_MS ?? 30_000);

describeRemote('DB integration — two connections race the same pay-in cycle', () => {
  let prismaA!: PrismaClient;
  let prismaB!: PrismaClient;
  let fA: TestFixture;
  let fB: TestFixture;

  beforeAll(async () => {
    prismaA = new PrismaClient({ datasources: { db: { url: remoteUrl as string } } });
    prismaB = new PrismaClient({ datasources: { db: { url: remoteUrl as string } } });
    await prismaA.$executeRawUnsafe(`
      TRUNCATE TABLE
        ledger_lines, journal_entries, webhook_events, jobs, rate_limit_counters,
        idempotency_keys, notifications, notification_preferences, split_run_items,
        transfers, split_runs, pay_ins, split_rules, pay_schedules, savings_wallets,
        beneficiaries, collection_accounts, kyc_verifications, audit_logs, users
      CASCADE
    `);
    await prismaA.$executeRawUnsafe(`DELETE FROM ledger_accounts WHERE owner_type = 'USER'`);
    fA = buildFixture({ prisma: prismaA } as unknown as TestDatabase);
    fB = buildFixture({ prisma: prismaB } as unknown as TestDatabase);
  }, remoteTimeoutMs);

  afterAll(async () => {
    await prismaA?.$disconnect().catch(() => undefined);
    await prismaB?.$disconnect().catch(() => undefined);
  });

  it('creates exactly one run and one payout when two connections split the same pay-in', async () => {
    const user = await createTestUser(fA, 'remote-race');
    await fA.rules.replace(user.id, {
      rules: [
        {
          name: 'Rent',
          kind: 'FIXED',
          fixedAmountKobo: 5_000_000n,
          destinationType: 'SAVINGS',
          savingsWalletId: user.walletId,
          enabled: true,
        },
        {
          name: 'Mother support',
          kind: 'FIXED',
          fixedAmountKobo: 10_000_000n,
          destinationType: 'BENEFICIARY',
          beneficiaryId: user.beneficiaryId,
          enabled: true,
        },
      ],
    });
    const credit = await creditPayIn(fA, user);
    expect(credit.payInId).toBeTruthy();

    const [first, second] = await Promise.all([
      fA.engine.runForPayIn(credit.payInId as string),
      fB.engine.runForPayIn(credit.payInId as string),
    ]);

    expect(first?.id).toBe(second?.id);
    expect(await prismaA.splitRun.count({ where: { userId: user.id } })).toBe(1);
    expect(await prismaA.transfer.count({ where: { userId: user.id } })).toBe(1);
    expect(await collectionBalance(fA, user.id)).toBe(45_000_000n);
    expect(await fA.ledger.getBalance(user.walletLedgerCode)).toBe(5_000_000n);
  }, remoteTimeoutMs);
});
