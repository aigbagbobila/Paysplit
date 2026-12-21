import { BadRequestException } from '@nestjs/common';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AuditService } from '../audit/audit.service';
import type { PrismaService } from '../prisma/prisma.service';
import type { RuleDraft } from './rules.dto';
import { RulesService } from './rules.service';

const beneficiary = {
  id: 'ben_1',
  label: 'Mother',
  resolvedAccountName: 'ADA OBI',
  bankName: 'Zenith Bank',
  accountNumber: '0123456789',
};

const wallet = { id: 'wal_1', name: 'Rent' };

const drafts: RuleDraft[] = [
  {
    name: 'Rent',
    kind: 'FIXED',
    fixedAmountKobo: 10_000n,
    destinationType: 'SAVINGS',
    savingsWalletId: 'wal_1',
    enabled: true,
  },
  {
    name: 'Mother support',
    kind: 'PERCENT',
    percentBps: 1000,
    destinationType: 'BENEFICIARY',
    beneficiaryId: 'ben_1',
    enabled: true,
  },
];

describe('RulesService', () => {
  const findBeneficiaries = vi.fn();
  const findWallets = vi.fn();
  const deleteMany = vi.fn();
  const createMany = vi.fn();
  const findRules = vi.fn();
  const findSchedule = vi.fn();
  const upsertSchedule = vi.fn();
  const record = vi.fn();
  let service: RulesService;

  beforeEach(() => {
    findBeneficiaries.mockReset().mockResolvedValue([beneficiary]);
    findWallets.mockReset().mockResolvedValue([wallet]);
    deleteMany.mockReset().mockResolvedValue({ count: 0 });
    createMany.mockReset().mockResolvedValue({ count: 2 });
    findRules.mockReset().mockResolvedValue([]);
    findSchedule.mockReset().mockResolvedValue(null);
    upsertSchedule.mockReset();
    record.mockReset().mockResolvedValue(undefined);

    service = new RulesService(
      {
        beneficiary: { findMany: findBeneficiaries },
        savingsWallet: { findMany: findWallets },
        splitRule: { deleteMany, createMany, findMany: findRules },
        paySchedule: { findUnique: findSchedule, upsert: upsertSchedule },
        $transaction: vi.fn(async (callback: (tx: unknown) => unknown) =>
          callback({ splitRule: { deleteMany, createMany } }),
        ),
      } as unknown as PrismaService,
      { record } as unknown as AuditService,
      { notify: vi.fn().mockResolvedValue(undefined) } as never,
    );
  });

  it('assigns priority from array order and replaces atomically', async () => {
    await service.replace('user_1', { rules: drafts });

    expect(deleteMany).toHaveBeenCalledWith({ where: { userId: 'user_1' } });
    const data = createMany.mock.calls[0]?.[0]?.data as Array<Record<string, unknown>>;
    expect(data).toHaveLength(2);
    expect(data[0]).toMatchObject({
      priority: 1,
      kind: 'FIXED',
      fixedAmountKobo: 10_000n,
      savingsWalletId: 'wal_1',
      beneficiaryId: null,
    });
    expect(data[1]).toMatchObject({
      priority: 2,
      percentBps: 1000,
      beneficiaryId: 'ben_1',
      savingsWalletId: null,
    });
    expect(record).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'SPLIT_RULES_UPDATED' }),
    );
  });

  it('clears every saved rule when the new rule set is empty', async () => {
    await service.replace('user_1', { rules: [] });

    expect(deleteMany).toHaveBeenCalledWith({ where: { userId: 'user_1' } });
    expect(createMany).not.toHaveBeenCalled();
    expect(record).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'SPLIT_RULES_UPDATED', after: { count: 0 } }),
    );
  });

  it('rejects a destination the user does not own', async () => {
    findBeneficiaries.mockResolvedValue([]);
    await expect(service.replace('user_1', { rules: drafts })).rejects.toBeInstanceOf(
      BadRequestException,
    );
    expect(createMany).not.toHaveBeenCalled();
  });

  it('rejects percentages that add up to more than 100%', async () => {
    const percentRule = drafts[1] as RuleDraft;
    const tooMuch: RuleDraft[] = [
      { ...percentRule, percentBps: 6000 },
      { ...percentRule, beneficiaryId: 'ben_1', percentBps: 5000 },
    ];
    await expect(service.replace('user_1', { rules: tooMuch })).rejects.toMatchObject({
      status: 400,
    });
  });

  it('previews with the shared allocator and labelled destinations', async () => {
    const preview = await service.preview('user_1', {
      grossKobo: 60_000_000n,
      rules: drafts,
    });

    expect(preview.allocatedKobo).toBe('6010000');
    expect(preview.remainderKobo).toBe('53990000');
    expect(preview.lines[0]).toMatchObject({
      amountKobo: '10000',
      status: 'FUNDED',
      destination: { type: 'SAVINGS', name: 'Rent' },
    });
    expect(preview.lines[1]).toMatchObject({
      amountKobo: '6000000',
      status: 'FUNDED',
      destination: { type: 'BENEFICIARY', label: 'Mother', maskedAccountNumber: '••••••6789' },
    });
    expect(JSON.stringify(preview)).not.toContain('0123456789');
  });

  it('returns null for an unset schedule', async () => {
    await expect(service.getSchedule('user_1')).resolves.toBeNull();
  });

  it('stores the next Lagos run when the schedule is saved', async () => {
    upsertSchedule.mockResolvedValue({
      id: 'sched_1',
      userId: 'user_1',
      dayOfMonth: 25,
      enabled: true,
      nextRunAt: new Date('2026-12-25T08:00:00Z'),
      timezone: 'Africa/Lagos',
    });

    const view = await service.upsertSchedule('user_1', { dayOfMonth: 25, enabled: true });

    expect(view).toMatchObject({ dayOfMonth: 25, timezone: 'Africa/Lagos' });
    const args = upsertSchedule.mock.calls[0]?.[0] as {
      create: { nextRunAt: Date };
      update: { nextRunAt: Date };
    };
    expect(args.create.nextRunAt.toISOString()).toBe('2026-12-25T08:00:00.000Z');
    expect(args.update.nextRunAt.toISOString()).toBe('2026-12-25T08:00:00.000Z');
  });
});
