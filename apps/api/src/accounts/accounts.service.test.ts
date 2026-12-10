import { ConflictException, ForbiddenException } from '@nestjs/common';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AuditService } from '../audit/audit.service';
import type { LedgerService } from '../ledger/ledger.service';
import type { PrismaService } from '../prisma/prisma.service';
import { HepaidError } from '../providers/hepaid/hepaid.client';
import type { HepaidClient } from '../providers/hepaid/hepaid.client';
import { AccountsService } from './accounts.service';

const activeAccount = {
  id: 'va_1',
  reference: 'ps_col_user_1',
  mode: 'Test',
  status: 'Active',
  currency: 'NGN',
  accountName: 'Ada Obi - PaySplit',
  accounts: [
    {
      bankCode: '035',
      bankName: 'Wema Bank',
      accountNumber: '9012345678',
      accountName: 'Ada Obi - PaySplit',
    },
  ],
  gateway: 'monnify',
  failureReason: null,
};

const collectionRow = {
  id: 'col_1',
  userId: 'user_1',
  provider: 'hepaid',
  providerReference: 'ps_col_user_1',
  accountName: 'Ada Obi - PaySplit',
  bankName: 'Wema Bank',
  bankCode: '035',
  accountNumber: '9012345678',
  status: 'ACTIVE',
  provisionedAt: new Date('2026-12-10T09:00:00Z'),
  createdAt: new Date('2026-12-10T09:00:00Z'),
  updatedAt: new Date('2026-12-10T09:00:00Z'),
};

describe('AccountsService.provision', () => {
  const findUser = vi.fn();
  const findKyc = vi.fn();
  const findCollection = vi.fn();
  const collectionUpsert = vi.fn();
  const createVirtualAccount = vi.fn();
  const getVirtualAccount = vi.fn();
  const record = vi.fn();
  const getBalance = vi.fn();
  let service: AccountsService;

  beforeEach(() => {
    findUser.mockReset().mockResolvedValue({
      id: 'user_1',
      email: 'ada@example.com',
      fullName: 'Ada Obi',
    });
    findKyc.mockReset().mockResolvedValue({ status: 'VERIFIED' });
    findCollection.mockReset().mockResolvedValue(null);
    collectionUpsert.mockReset().mockResolvedValue(collectionRow);
    createVirtualAccount.mockReset().mockResolvedValue(activeAccount);
    getVirtualAccount.mockReset();
    record.mockReset().mockResolvedValue(undefined);
    getBalance.mockReset().mockResolvedValue(0n);

    service = new AccountsService(
      {
        user: { findUnique: findUser },
        kycVerification: { findUnique: findKyc },
        collectionAccount: { findUnique: findCollection, upsert: collectionUpsert },
        $transaction: vi.fn(async (callback: (tx: unknown) => unknown) =>
          callback({
            collectionAccount: { upsert: collectionUpsert },
          }),
        ),
      } as unknown as PrismaService,
      { createVirtualAccount, getVirtualAccount } as unknown as HepaidClient,
      {
        getBalance,
        ensureUserCollectionAccount: vi.fn(),
      } as unknown as LedgerService,
      { record } as unknown as AuditService,
    );
  });

  it('refuses provisioning until KYC is VERIFIED', async () => {
    findKyc.mockResolvedValue({ status: 'PENDING' });
    await expect(
      service.provision('user_1', { idType: 'BVN', idNumber: '22222222222' }),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(createVirtualAccount).not.toHaveBeenCalled();
  });

  it('returns the existing active account without calling the provider', async () => {
    findCollection.mockResolvedValue(collectionRow);
    await expect(
      service.provision('user_1', { idType: 'BVN', idNumber: '22222222222' }),
    ).resolves.toMatchObject({ status: 'ACTIVE', accountNumber: '9012345678' });
    expect(createVirtualAccount).not.toHaveBeenCalled();
  });

  it('provisions with the identity mapped to HePaid casing and a stable idempotency key', async () => {
    const view = await service.provision('user_1', {
      idType: 'BVN',
      idNumber: '22222222222',
    });

    expect(createVirtualAccount).toHaveBeenCalledWith(
      expect.objectContaining({
        reference: 'ps_col_user_1',
        accountName: expect.any(String),
        identity: { type: 'Bvn', number: '22222222222' },
        customer: expect.objectContaining({ externalId: 'user_1' }),
      }),
      'provision_user_1',
    );
    expect(getBalance).not.toHaveBeenCalled();
    expect(view).toMatchObject({ status: 'ACTIVE', balanceKobo: '0', bankCode: '035' });
    expect(record).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'COLLECTION_ACCOUNT_PROVISIONED' }),
    );
  });

  it('recovers a duplicate provider reference by fetching the account', async () => {
    createVirtualAccount.mockRejectedValue(new HepaidError('duplicate_reference', 409, 'exists'));
    getVirtualAccount.mockResolvedValue(activeAccount);

    await service.provision('user_1', { idType: 'NIN', idNumber: '70123456789' });

    expect(getVirtualAccount).toHaveBeenCalledWith('ps_col_user_1');
    expect(collectionUpsert).toHaveBeenCalled();
  });

  it('maps provider errors to a safe 5xx without leaking provider text', async () => {
    createVirtualAccount.mockRejectedValue(
      new HepaidError('gateway_error', 502, 'BVN 22222222222 was rejected'),
    );

    await expect(
      service.provision('user_1', { idType: 'BVN', idNumber: '22222222222' }),
    ).rejects.toMatchObject({ status: 503 });
  });
});

describe('AccountsService savings wallets', () => {
  it('refuses to archive a wallet that still holds money', async () => {
    const findFirst = vi.fn().mockResolvedValue({
      id: 'wallet_1',
      ledgerAccount: { code: 'user:user_1:savings:wallet_1' },
    });
    const update = vi.fn();
    const service = new AccountsService(
      { savingsWallet: { findFirst, update } } as unknown as PrismaService,
      {} as HepaidClient,
      { getBalance: vi.fn().mockResolvedValue(500n) } as unknown as LedgerService,
      { record: vi.fn() } as unknown as AuditService,
    );

    await expect(service.archiveSavings('user_1', 'wallet_1')).rejects.toBeInstanceOf(
      ConflictException,
    );
    expect(update).not.toHaveBeenCalled();
  });
});
