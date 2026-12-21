import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { startTestDatabase } from '../testing/db-harness';
import type { TestDatabase } from '../testing/db-harness';
import {
  buildFixture,
  collectionBalance,
  createTestUser,
  creditPayIn,
  resetDatabase,
} from '../testing/fixtures';
import type { TestFixture, TestUser } from '../testing/fixtures';

describe('DB integration — Stage B profile, wallets, rules, transactions and dashboard', () => {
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

  async function configureRules(user: TestUser, name = 'Rent') {
    return f.rules.replace(user.id, {
      rules: [
        {
          name,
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
  }

  it('returns a persistent checklist and syncs expected payday with the schedule', async () => {
    const user = await createTestUser(f, 'profile');
    const before = await f.profile.checklist(user.id);
    expect(before.items.map((item) => item.key)).toEqual([
      'profile',
      'kyc',
      'collection_account',
      'first_wallet',
      'first_beneficiary',
      'first_rule',
      'schedule_payday',
    ]);
    expect(before.items.find((item) => item.key === 'kyc')?.complete).toBe(true);
    expect(before.items.find((item) => item.key === 'first_rule')?.complete).toBe(false);
    expect(before.canDisburse).toBe(true);

    const updated = await f.profile.update(user.id, {
      employerName: 'Acme Ltd',
      expectedSalaryKobo: 60_000_000n,
      expectedPayday: 25,
      verificationCountry: 'ng',
      verificationLocation: 'Lagos',
    });
    expect(updated.expectedSalaryKobo).toBe('60000000');
    expect(updated.verificationCountry).toBe('NG');

    const schedule = await f.prisma.paySchedule.findUniqueOrThrow({
      where: { userId: user.id },
    });
    expect(schedule.dayOfMonth).toBe(25);
    expect(schedule.enabled).toBe(true);

    const after = await f.profile.checklist(user.id);
    expect(after.items.find((item) => item.key === 'schedule_payday')?.complete).toBe(true);
    expect(after.percentBps).toBeGreaterThan(before.percentBps);
  });

  it('creates wallets with type, purpose and target progress', async () => {
    const user = await createTestUser(f, 'wallet-target');
    const wallet = await f.accounts.createSavings(user.id, {
      name: 'Japan trip',
      type: 'GOAL',
      purpose: 'Travel',
      targetKobo: 10_000_000n,
    });
    expect(wallet).toMatchObject({
      type: 'GOAL',
      purpose: 'Travel',
      targetKobo: '10000000',
      progressBps: 0,
    });

    await configureRules(user);
    await creditPayIn(f, user);
    await f.engine.runManual(user.id, 'idem-wallet-target');

    const wallets = await f.accounts.listSavings(user.id);
    const rent = wallets.find((row) => row.id === user.walletId);
    expect(rent?.balanceKobo).toBe('5000000');
    const updated = await f.accounts.updateSavings(user.id, user.walletId, {
      targetKobo: 10_000_000n,
      type: 'BILLS',
    });
    expect(updated).toMatchObject({ type: 'BILLS', progressBps: 5000 });
  });

  it('keeps named rule labels and allows replacing rules after historical runs', async () => {
    const user = await createTestUser(f, 'rule-replace');
    await configureRules(user);
    await creditPayIn(f, user);
    const run = await f.engine.runManual(user.id, 'idem-rule-replace');
    expect(run.items.map((item) => item.ruleName)).toEqual(['Rent', 'Mother support']);

    const oldItem = await f.prisma.splitRunItem.findFirstOrThrow({
      where: { splitRunId: run.id, destinationType: 'SAVINGS' },
    });
    expect(oldItem.ruleId).not.toBeNull();

    const replaced = await f.rules.replace(user.id, {
      rules: [
        {
          name: 'New goal',
          kind: 'PERCENT',
          percentBps: 1000,
          destinationType: 'SAVINGS',
          savingsWalletId: user.walletId,
          enabled: true,
        },
      ],
    });
    expect(replaced[0]?.name).toBe('New goal');

    const historical = await f.prisma.splitRunItem.findUniqueOrThrow({
      where: { id: oldItem.id },
    });
    expect(historical.ruleId).toBeNull();
    expect(historical.sourceRuleId).toBe(oldItem.sourceRuleId);
    expect(historical.ruleName).toBe('Rent');
  });

  it('clears all rules when an empty set is saved and leaves new salary credits unsplit', async () => {
    const user = await createTestUser(f, 'rule-clear');
    await configureRules(user);
    await expect(f.rules.replace(user.id, { rules: [] })).resolves.toEqual([]);
    expect(await f.rules.list(user.id)).toEqual([]);

    const credit = await creditPayIn(f, user);
    await expect(f.engine.runForPayIn(credit.payInId as string)).resolves.toBeNull();
    await expect(f.engine.runManual(user.id, 'idem-rule-clear')).rejects.toMatchObject({
      status: 400,
    });
  });

  it('merges pay-ins, transfers and wallet allocations into a cursor-paginated feed', async () => {
    const user = await createTestUser(f, 'feed');
    await configureRules(user);
    const credit = await creditPayIn(f, user);
    const run = await f.engine.runManual(user.id, 'idem-feed');
    expect(run.status).toBe('COMPLETED');

    const first = await f.transactions.list(user.id, { limit: 2 });
    expect(first.items).toHaveLength(2);
    expect(first.nextCursor).toBeTruthy();
    expect(new Set(first.items.map((item) => item.type)).size).toBeGreaterThan(0);

    const all = await f.transactions.list(user.id, { limit: 20 });
    expect(all.items.map((item) => item.type).sort()).toEqual([
      'PAY_IN',
      'SAVINGS_ALLOCATION',
      'TRANSFER',
    ]);
    const payIn = all.items.find((item) => item.type === 'PAY_IN');
    expect(payIn?.payInId).toBe(credit.payInId);
    const transfer = all.items.find((item) => item.type === 'TRANSFER');
    expect(transfer?.providerReference).toBeTruthy();
    const allocation = all.items.find((item) => item.type === 'SAVINGS_ALLOCATION');
    expect(allocation?.destination?.type).toBe('WALLET');

    const detail = await f.transactions.detail(user.id, transfer?.id as string);
    expect(detail.transaction.providerReference).toBe(transfer?.providerReference);
    expect(detail.ledgerEntries.some((entry) => entry.kind === 'TRANSFER_INITIATED')).toBe(true);
    expect(detail.ledgerEntries.flatMap((entry) => entry.lines).length).toBeGreaterThan(0);

    const allocationDetail = await f.transactions.detail(user.id, allocation?.id as string);
    expect(allocationDetail.ledgerEntries[0]?.kind).toBe('SAVINGS_ALLOCATION');

    const filtered = await f.transactions.list(user.id, {
      limit: 20,
      type: 'TRANSFER',
      destinationType: 'BENEFICIARY',
      destinationId: user.beneficiaryId,
    });
    expect(filtered.items).toHaveLength(1);
    expect(filtered.items[0]?.type).toBe('TRANSFER');
  });

  it('extends the dashboard with salary distribution, cash flow and target progress', async () => {
    const user = await createTestUser(f, 'dashboard');
    await configureRules(user);
    await f.accounts.updateSavings(user.id, user.walletId, { targetKobo: 10_000_000n });
    const credit = await creditPayIn(f, user);
    await f.engine.runForPayIn(credit.payInId as string);

    const dashboard = await f.dashboard.get(user.id);
    expect(dashboard.totalWalletBalanceKobo).toBe('5000000');
    expect(dashboard.salaryDistribution?.grossKobo).toBe('60000000');
    expect(dashboard.salaryDistribution?.items).toHaveLength(2);
    expect(dashboard.salaryDistribution?.items[0]?.shareBps).toBe(833);
    expect(dashboard.salaryDistribution?.remainderKobo).toBe('45000000');
    expect(dashboard.cashFlow.last30Days.inflowKobo).toBe('60000000');
    expect(dashboard.cashFlow.last30Days.outflowKobo).toBe('15000000');
    expect(dashboard.cashFlow.lastSalary?.outflowKobo).toBe('15000000');
    expect(dashboard.nextExpectedSplitDate).toBeInstanceOf(Date);
    expect(
      dashboard.savings.wallets.find((wallet) => wallet.id === user.walletId)?.progressBps,
    ).toBe(5000);
    expect(await collectionBalance(f, user.id)).toBe(45_000_000n);
  });
});
