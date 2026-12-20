import { ConflictException } from '@nestjs/common';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AuditService } from '../audit/audit.service';
import type { PrismaService } from '../prisma/prisma.service';
import { HepaidError } from '../providers/hepaid/hepaid.client';
import type { HepaidClient } from '../providers/hepaid/hepaid.client';
import type { BanksService } from '../banks/banks.service';
import { createBeneficiarySchema } from './beneficiaries.dto';
import { BeneficiariesService } from './beneficiaries.service';

const row = {
  id: 'ben_1',
  userId: 'user_1',
  label: 'Mother',
  bankCode: '057',
  bankName: 'Zenith Bank',
  accountNumber: '0123456789',
  resolvedAccountName: 'ADA OBI',
  resolutionAt: new Date(),
  status: 'ACTIVE' as const,
  createdAt: new Date('2026-12-10T10:00:00Z'),
  updatedAt: new Date(),
};

describe('BeneficiariesService', () => {
  const findUnique = vi.fn();
  const findFirst = vi.fn();
  const findMany = vi.fn();
  const create = vi.fn();
  const update = vi.fn();
  const ruleCount = vi.fn();
  const resolveBankAccount = vi.fn();
  const nameFor = vi.fn();
  const record = vi.fn();
  let service: BeneficiariesService;

  beforeEach(() => {
    findUnique.mockReset().mockResolvedValue(null);
    findFirst.mockReset();
    findMany.mockReset().mockResolvedValue([]);
    create.mockReset().mockResolvedValue(row);
    update.mockReset().mockResolvedValue(row);
    ruleCount.mockReset().mockResolvedValue(0);
    resolveBankAccount.mockReset().mockResolvedValue({
      accountName: 'ADA OBI',
      bankName: 'Zenith Bank',
      bankCode: '057',
      accountNumber: '0123456789',
    });
    nameFor.mockReset().mockResolvedValue('Access bank');
    record.mockReset().mockResolvedValue(undefined);

    service = new BeneficiariesService(
      {
        beneficiary: { findUnique, findFirst, findMany, create, update },
        splitRule: { count: ruleCount },
      } as unknown as PrismaService,
      { resolveBankAccount } as unknown as HepaidClient,
      { nameFor } as unknown as BanksService,
      { record } as unknown as AuditService,
    );
  });

  it('accepts the 3–6 digit bank codes HePaid returns in its bank list', () => {
    expect(
      createBeneficiarySchema.safeParse({ bankCode: '044', accountNumber: '0123456789' }).success,
    ).toBe(true);
    expect(
      createBeneficiarySchema.safeParse({ bankCode: '090629', accountNumber: '0123456789' }).success,
    ).toBe(true);
    expect(
      createBeneficiarySchema.safeParse({ bankCode: '1234567', accountNumber: '0123456789' }).success,
    ).toBe(false);
    expect(
      createBeneficiarySchema.safeParse({ bankCode: 'AB', accountNumber: '0123456789' }).success,
    ).toBe(false);
  });

  it('stores the bank name from the bank list when the provider omits it', async () => {
    resolveBankAccount.mockResolvedValue({
      accountName: 'okey Joy Chidimma',
      bankName: null,
      bankCode: '044',
      accountNumber: '0123456789',
    });

    await service.create('user_1', { bankCode: '044', accountNumber: '0123456789' });

    expect(nameFor).toHaveBeenCalledWith('044');
    expect(create).toHaveBeenCalledWith({
      data: expect.objectContaining({ bankCode: '044', bankName: 'Access bank' }),
    });
  });

  it('heals legacy rows that stored the bank code as the bank name', async () => {
    findMany.mockResolvedValue([
      { ...row, bankCode: '044', bankName: '044', resolvedAccountName: 'okey Joy Chidimma' },
    ]);

    const views = await service.list('user_1');

    expect(views[0]?.bankName).toBe('Access bank');
    expect(update).toHaveBeenCalledWith({
      where: { id: 'ben_1' },
      data: { bankName: 'Access bank' },
    });
  });

  it('resolves the name and stores a masked view', async () => {
    const view = await service.create('user_1', {
      bankCode: '057',
      accountNumber: '0123456789',
    });

    expect(resolveBankAccount).toHaveBeenCalledWith({
      currency: 'NGN',
      bankCode: '057',
      accountNumber: '0123456789',
    });
    expect(create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        userId: 'user_1',
        label: 'ADA OBI',
        resolvedAccountName: 'ADA OBI',
        accountNumber: '0123456789',
      }),
    });
    expect(view.maskedAccountNumber).toBe('••••••6789');
    expect(JSON.stringify(view)).not.toContain('0123456789');
  });

  it('rejects a duplicate active account without calling the provider', async () => {
    findUnique.mockResolvedValue(row);
    await expect(
      service.create('user_1', { bankCode: '057', accountNumber: '0123456789' }),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(resolveBankAccount).not.toHaveBeenCalled();
  });

  it('revives an archived account instead of failing the unique constraint', async () => {
    findUnique.mockResolvedValue({ ...row, status: 'ARCHIVED' });
    await service.create('user_1', { bankCode: '057', accountNumber: '0123456789' });
    expect(create).not.toHaveBeenCalled();
    expect(update).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: 'ben_1' } }),
    );
  });

  it('maps an unsuccessful name enquiry to a 422-style rejection', async () => {
    resolveBankAccount.mockRejectedValue(new HepaidError('account_not_found', 404, 'not found'));
    await expect(
      service.create('user_1', { bankCode: '057', accountNumber: '0123456789' }),
    ).rejects.toMatchObject({ status: 400 });
  });

  it('refuses to archive a recipient that is used by an enabled rule', async () => {
    findFirst.mockResolvedValue(row);
    ruleCount.mockResolvedValue(2);

    await expect(service.archive('user_1', 'ben_1')).rejects.toBeInstanceOf(ConflictException);
    expect(update).not.toHaveBeenCalled();
  });

  it('archives an unused recipient', async () => {
    findFirst.mockResolvedValue(row);
    await service.archive('user_1', 'ben_1');
    expect(update).toHaveBeenCalledWith({
      where: { id: 'ben_1' },
      data: { status: 'ARCHIVED' },
    });
  });
});
