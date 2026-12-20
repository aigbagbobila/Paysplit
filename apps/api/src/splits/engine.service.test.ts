import { BadRequestException } from '@nestjs/common';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { LedgerService } from '../ledger/ledger.service';
import type { PrismaService } from '../prisma/prisma.service';
import type { TransfersService } from '../transfers/transfers.service';
import { SplitEngineService } from './engine.service';

const savingsItem = {
  id: 'item_s',
  ruleId: 'rule_s',
  sourceRuleId: 'rule_s',
  ruleName: 'Rent',
  destinationType: 'SAVINGS',
  beneficiaryId: null,
  savingsWalletId: 'wal_1',
  priority: 1,
  requestedKobo: 1_000_000n,
  amountKobo: 1_000_000n,
  status: 'PENDING',
  skipReason: null,
  beneficiary: null,
  savingsWallet: { id: 'wal_1', name: 'Rent' },
  transfer: null,
};

const beneficiaryItem = {
  id: 'item_b',
  ruleId: 'rule_b',
  sourceRuleId: 'rule_b',
  ruleName: 'Mother support',
  destinationType: 'BENEFICIARY',
  beneficiaryId: 'ben_1',
  savingsWalletId: null,
  priority: 2,
  requestedKobo: 3_000_000n,
  amountKobo: 3_000_000n,
  status: 'PENDING',
  skipReason: null,
  beneficiary: {
    id: 'ben_1',
    label: 'Mother',
    bankCode: '057',
    bankName: 'Zenith Bank',
    accountNumber: '0123456789',
    resolvedAccountName: 'ADA OBI',
  },
  savingsWallet: null,
  transfer: null,
};

const run = {
  id: 'run_1',
  userId: 'user_1',
  cycleKey: 'manual:user_1:abc',
  status: 'PROCESSING',
  grossKobo: 6_000_000n,
  allocatedKobo: 4_000_000n,
  remainderKobo: 2_000_000n,
  triggeredBy: 'MANUAL',
  startedAt: new Date(),
  finishedAt: null,
  createdAt: new Date(),
  items: [savingsItem, beneficiaryItem],
};

describe('SplitEngineService.runManual', () => {
  const findRunUnique = vi.fn();
  const findRunFirst = vi.fn();
  const createRun = vi.fn();
  const createItem = vi.fn();
  const findRules = vi.fn();
  const findPayIn = vi.fn();
  const findPayInFirst = vi.fn();
  const findSchedule = vi.fn();
  const findRaced = vi.fn();
  const updatePayIn = vi.fn();
  const updateRun = vi.fn();
  const updateItem = vi.fn();
  const updateManyItems = vi.fn();
  const findTransfer = vi.fn();
  const getBalance = vi.fn();
  const ensureSavings = vi.fn();
  const postJournal = vi.fn();
  const initiate = vi.fn();
  const refreshRun = vi.fn();
  const findIdempotency = vi.fn();
  const upsertIdempotency = vi.fn();
  let service: SplitEngineService;

  beforeEach(() => {
    findRunUnique.mockReset().mockResolvedValue(null);
    findRunFirst.mockReset().mockResolvedValue(run);
    createRun.mockReset().mockResolvedValue({ id: 'run_1' });
    createItem.mockReset().mockResolvedValue({});
    findPayIn
      .mockReset()
      .mockResolvedValue({ id: 'payin_1', userId: 'user_1', grossKobo: 6_000_000n });
    findPayInFirst.mockReset().mockResolvedValue({ id: 'payin_1' });
    findSchedule.mockReset().mockResolvedValue(null);
    findRaced.mockReset().mockResolvedValue(null);
    updatePayIn.mockReset().mockResolvedValue({});
    findIdempotency.mockReset().mockResolvedValue(null);
    upsertIdempotency.mockReset().mockResolvedValue({});
    findRules.mockReset().mockResolvedValue([
      {
        id: 'rule_s',
        name: 'Rent',
        kind: 'FIXED',
        fixedAmountKobo: 1_000_000n,
        percentBps: null,
        destinationType: 'SAVINGS',
        beneficiaryId: null,
        savingsWalletId: 'wal_1',
        priority: 1,
        enabled: true,
        beneficiary: null,
        savingsWallet: { id: 'wal_1', name: 'Rent', archivedAt: null },
      },
      {
        id: 'rule_b',
        name: 'Mother support',
        kind: 'PERCENT',
        fixedAmountKobo: null,
        percentBps: 5000,
        destinationType: 'BENEFICIARY',
        beneficiaryId: 'ben_1',
        savingsWalletId: null,
        priority: 2,
        enabled: true,
        beneficiary: { id: 'ben_1', status: 'ACTIVE' },
        savingsWallet: null,
      },
    ]);
    updateRun.mockReset().mockResolvedValue({});
    updateItem.mockReset().mockResolvedValue({});
    updateManyItems.mockReset().mockResolvedValue({ count: 1 });
    findTransfer.mockReset().mockResolvedValue({ id: 'transfer_1' });
    getBalance.mockReset().mockResolvedValue(6_000_000n);
    ensureSavings.mockReset().mockResolvedValue('user:user_1:savings:wal_1');
    postJournal.mockReset().mockResolvedValue(undefined);
    initiate.mockReset().mockResolvedValue(undefined);
    refreshRun.mockReset().mockResolvedValue(undefined);

    service = new SplitEngineService(
      {
        splitRun: {
          findUnique: findRunUnique,
          findFirst: findRunFirst,
          create: createRun,
          update: updateRun,
        },
        splitRunItem: { create: createItem, update: updateItem, updateMany: updateManyItems },
        transfer: { findUnique: findTransfer },
        splitRule: { findMany: findRules },
        payIn: { findUnique: findPayIn, findFirst: findPayInFirst },
        paySchedule: { findUnique: findSchedule },
        idempotencyKey: { upsert: upsertIdempotency, findUnique: findIdempotency },
        $transaction: vi.fn(async (callback: (tx: unknown) => unknown) =>
          callback({
            $executeRaw: vi.fn().mockResolvedValue(1),
            $queryRaw: vi.fn().mockResolvedValue([]),
            splitRun: {
              create: createRun,
              update: updateRun,
              findUnique: findRaced,
            },
            splitRunItem: { create: createItem, update: updateItem, updateMany: updateManyItems },
            splitRule: { findMany: findRules },
            payIn: { update: updatePayIn },
          }),
        ),
      } as unknown as PrismaService,
      {
        getBalanceInTransaction: getBalance,
        ensureSavingsAccount: ensureSavings,
        postJournal,
      } as unknown as LedgerService,
      { initiate, refreshRunStatus: refreshRun } as unknown as TransfersService,
    );
  });

  it('splits the oldest unsplit salary credit and executes savings and payouts', async () => {
    const result = await service.runManual('user_1', 'idem-key-123');

    expect(findPayInFirst).toHaveBeenCalledWith(
      expect.objectContaining({ where: { userId: 'user_1', status: 'RECEIVED' } }),
    );
    expect(createRun).toHaveBeenCalledWith({
      data: expect.objectContaining({
        cycleKey: 'payin:payin_1',
        payInId: 'payin_1',
        grossKobo: 6_000_000n,
        netKobo: 6_000_000n,
        triggeredBy: 'MANUAL',
        status: 'PROCESSING',
      }),
    });
    expect(updatePayIn).toHaveBeenCalledWith({
      where: { id: 'payin_1' },
      data: { status: 'SPLIT_TRIGGERED' },
    });
    expect(upsertIdempotency).toHaveBeenCalledWith(
      expect.objectContaining({
        create: expect.objectContaining({ resourceId: 'run_1', endpoint: 'POST /splits/run' }),
      }),
    );

    const itemData = createItem.mock.calls.map(
      (call) => (call[0] as { data: { amountKobo: bigint; destinationType: string } }).data,
    );
    expect(itemData).toEqual([
      expect.objectContaining({ destinationType: 'SAVINGS', amountKobo: 1_000_000n }),
      expect.objectContaining({ destinationType: 'BENEFICIARY', amountKobo: 3_000_000n }),
    ]);

    expect(postJournal).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ kind: 'SAVINGS_ALLOCATION' }),
    );
    expect(initiate).toHaveBeenCalledWith(
      expect.objectContaining({
        amountKobo: 3_000_000n,
        beneficiary: expect.objectContaining({ bankCode: '057', accountName: 'ADA OBI' }),
      }),
    );
    expect(refreshRun).toHaveBeenCalledWith('run_1');
    expect(result.id).toBe('run_1');
  });

  it('returns the recorded run for a repeated idempotency key', async () => {
    findIdempotency.mockResolvedValue({ resourceId: 'run_1' });
    const result = await service.runManual('user_1', 'idem-key-123');
    expect(createRun).not.toHaveBeenCalled();
    expect(findPayInFirst).not.toHaveBeenCalled();
    expect(result.id).toBe('run_1');
  });

  it('refuses to run again once the salary credit has been split', async () => {
    findPayInFirst.mockResolvedValueOnce(null).mockResolvedValueOnce({ id: 'payin_1' });
    const error = await service.runManual('user_1', 'idem-key-123').catch((caught) => caught);
    expect(error).toBeInstanceOf(BadRequestException);
    expect((error as BadRequestException).getResponse()).toMatchObject({
      code: 'ALREADY_SPLIT',
    });
    expect(createRun).not.toHaveBeenCalled();
  });

  it('refuses to run when no salary credit exists yet', async () => {
    findPayInFirst.mockResolvedValueOnce(null).mockResolvedValueOnce(null);
    const error = await service.runManual('user_1', 'idem-key-123').catch((caught) => caught);
    expect(error).toBeInstanceOf(BadRequestException);
    expect((error as BadRequestException).getResponse()).toMatchObject({ code: 'NO_BALANCE' });
    expect(createRun).not.toHaveBeenCalled();
  });

  it('refuses to run without enabled rules', async () => {
    findRules.mockResolvedValue([]);
    await expect(service.runManual('user_1', 'idem-key-123')).rejects.toMatchObject({
      status: 400,
    });
  });

  it('creates one webhook-triggered run for a pay-in and marks it split', async () => {
    findPayIn.mockResolvedValue({
      id: 'payin_1',
      userId: 'user_1',
      grossKobo: 6_000_000n,
    });

    const result = await service.runForPayIn('payin_1');

    expect(createRun).toHaveBeenCalledWith({
      data: expect.objectContaining({
        payInId: 'payin_1',
        grossKobo: 6_000_000n,
        triggeredBy: 'WEBHOOK',
      }),
    });
    expect(updatePayIn).toHaveBeenCalledWith({
      where: { id: 'payin_1' },
      data: { status: 'SPLIT_TRIGGERED' },
    });
    expect(result?.id).toBe('run_1');
  });

  it('does nothing for a pay-in that does not exist', async () => {
    findPayIn.mockResolvedValue(null);
    await expect(service.runForPayIn('payin_missing')).resolves.toBeNull();
    expect(createRun).not.toHaveBeenCalled();
  });
});
