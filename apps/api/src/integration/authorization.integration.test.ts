import { NotFoundException } from '@nestjs/common';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { startTestDatabase } from '../testing/db-harness';
import type { TestDatabase } from '../testing/db-harness';
import { buildFixture, createTestUser, creditPayIn, resetDatabase } from '../testing/fixtures';
import type { TestFixture, TestUser } from '../testing/fixtures';

describe('DB integration — cross-user authorization', () => {
  let db: TestDatabase;
  let f: TestFixture;
  let alice: TestUser;
  let bob: TestUser;
  let bobRunId: string;
  let bobTransferId: string;
  let bobPayInId: string;
  let bobNotificationId: string;

  beforeAll(async () => {
    db = await startTestDatabase();
  }, 60_000);

  afterAll(async () => {
    await db.stop();
  });

  beforeEach(async () => {
    await resetDatabase(db);
    f = buildFixture(db);
    alice = await createTestUser(f, 'alice', { withRules: true });
    bob = await createTestUser(f, 'bob', { withRules: true });

    const payIn = await creditPayIn(f, bob, { transactionId: 'txn_bob_1' });
    bobPayInId = payIn.payInId as string;
    const run = await f.engine.runManual(bob.id, 'idem-bob-run-1');
    bobRunId = run.id;
    const transfer = await f.prisma.transfer.findFirstOrThrow({ where: { userId: bob.id } });
    bobTransferId = transfer.id;
    const notification = await f.prisma.notification.findFirstOrThrow({
      where: { userId: bob.id },
    });
    bobNotificationId = notification.id;
  });

  it('scopes beneficiaries to their owner', async () => {
    const list = await f.beneficiaries.list(alice.id);
    expect(list.some((b) => b.id === bob.beneficiaryId)).toBe(false);

    await expect(
      f.beneficiaries.update(alice.id, bob.beneficiaryId, { label: 'Stolen' }),
    ).rejects.toBeInstanceOf(NotFoundException);
    await expect(f.beneficiaries.archive(alice.id, bob.beneficiaryId)).rejects.toBeInstanceOf(
      NotFoundException,
    );

    const bobRow = await f.prisma.beneficiary.findUniqueOrThrow({
      where: { id: bob.beneficiaryId },
    });
    expect(bobRow.label).toBe('Mother');
    expect(bobRow.status).toBe('ACTIVE');
  });

  it('rejects split rules that reference another user’s destinations', async () => {
    const list = await f.rules.list(alice.id);
    expect(list.every((rule) => rule.beneficiary?.id !== bob.beneficiaryId)).toBe(true);

    await expect(
      f.rules.replace(alice.id, {
        rules: [
          {
            name: 'Stolen beneficiary',
            kind: 'FIXED',
            fixedAmountKobo: 1_000_000n,
            destinationType: 'BENEFICIARY',
            beneficiaryId: bob.beneficiaryId,
            enabled: true,
          },
        ],
      }),
    ).rejects.toMatchObject({ status: 400 });

    await expect(
      f.rules.replace(alice.id, {
        rules: [
          {
            name: 'Stolen wallet',
            kind: 'FIXED',
            fixedAmountKobo: 1_000_000n,
            destinationType: 'SAVINGS',
            savingsWalletId: bob.walletId,
            enabled: true,
          },
        ],
      }),
    ).rejects.toMatchObject({ status: 400 });

    // Bob's own rule set is untouched.
    expect(await f.prisma.splitRule.count({ where: { userId: bob.id } })).toBe(3);
  });

  it('scopes split runs and their detail', async () => {
    const runs = await f.engine.listRuns(alice.id);
    expect(runs.some((run) => run.id === bobRunId)).toBe(false);
    await expect(f.engine.getRun(alice.id, bobRunId)).rejects.toBeInstanceOf(NotFoundException);
  });

  it('scopes transfers and refreshes', async () => {
    await expect(f.transfers.getForUser(alice.id, bobTransferId)).rejects.toBeInstanceOf(
      NotFoundException,
    );
    await expect(f.transfers.refreshForUser(alice.id, bobTransferId)).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });

  it('scopes pay-ins and receipts', async () => {
    const list = await f.payIns.listForUser(alice.id, 50);
    expect(list.some((payIn) => payIn.id === bobPayInId)).toBe(false);
    await expect(f.payIns.getReceipt(alice.id, bobPayInId)).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });

  it('scopes notifications and settings', async () => {
    await expect(f.notifications.markRead(alice.id, bobNotificationId)).rejects.toBeInstanceOf(
      NotFoundException,
    );
    const list = await f.notifications.list(alice.id, 50);
    expect(list.items.some((item) => item.id === bobNotificationId)).toBe(false);

    const settings = await f.settings.get(alice.id);
    expect(settings.email).toBe(alice.email);
  });

  it('scopes savings wallets and the collection account', async () => {
    const wallets = await f.accounts.listSavings(alice.id);
    expect(wallets.some((wallet) => wallet.id === bob.walletId)).toBe(false);
    await expect(f.accounts.renameSavings(alice.id, bob.walletId, 'Stolen')).rejects.toBeInstanceOf(
      NotFoundException,
    );
    await expect(f.accounts.archiveSavings(alice.id, bob.walletId)).rejects.toBeInstanceOf(
      NotFoundException,
    );

    const collection = await f.accounts.getCollection(alice.id);
    expect(collection?.accountName).toContain('alice');
    expect(collection?.accountName).not.toContain('bob');
  });

  it('scopes the unified transaction feed and detail', async () => {
    const feed = await f.transactions.list(alice.id, { limit: 50 });
    expect(feed.items.some((item) => item.payInId === bobPayInId)).toBe(false);
    expect(feed.items.some((item) => item.transferId === bobTransferId)).toBe(false);
    await expect(
      f.transactions.detail(alice.id, `transfer:${bobTransferId}`),
    ).rejects.toBeInstanceOf(NotFoundException);
    await expect(f.transactions.detail(alice.id, `payin:${bobPayInId}`)).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });

  it('scopes profile and onboarding state to the authenticated user', async () => {
    const profile = await f.profile.get(alice.id);
    expect(profile.email).toBe(alice.email);
    expect(profile.email).not.toBe(bob.email);
    const checklist = await f.profile.checklist(alice.id);
    expect(checklist.items.length).toBeGreaterThan(0);
  });

  it('scopes statements to the authenticated user', async () => {
    const csv = await f.statements.transactionsCsv(alice.id, {});
    // Bob's transfer/provider reference must never appear in Alice's statement.
    const bobTransfer = await f.prisma.transfer.findUniqueOrThrow({
      where: { id: bobTransferId },
    });
    expect(csv).not.toContain(bobTransfer.providerReference);
    expect(csv).not.toContain('va-txn_bob_1');

    const bobCsv = await f.statements.transactionsCsv(bob.id, {});
    expect(bobCsv).toContain(bobTransfer.providerReference);
  });
});
