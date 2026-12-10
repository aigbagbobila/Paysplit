import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { LedgerService } from '../ledger/ledger.service';
import type { PrismaService } from '../prisma/prisma.service';
import { PayInsService } from './payins.service';
import type { IngestCreditInput } from './payins.service';

const baseInput: IngestCreditInput = {
  virtualAccountReference: 'ps_col_user_1',
  providerTransactionId: 'txn_1',
  providerReference: 'va-MNFY-1',
  grossKobo: 60_000_000n,
  providerFeeKobo: 1_200_000n,
  netKobo: 58_800_000n,
  currency: 'NGN',
  senderName: 'BOLA ADE',
  senderAccountLast4: '6789',
  senderBankCode: '057',
  occurredAt: new Date('2026-12-10T09:00:00Z'),
  source: 'WEBHOOK',
};

describe('PayInsService.ingestCredit', () => {
  const accountLookup = vi.fn();
  const payInFind = vi.fn();
  const payInCreate = vi.fn();
  const postPayIn = vi.fn();
  let service: PayInsService;

  beforeEach(() => {
    accountLookup.mockReset().mockResolvedValue({
      id: 'col_1',
      userId: 'user_1',
      status: 'ACTIVE',
    });
    payInFind.mockReset().mockResolvedValue(null);
    payInCreate.mockReset().mockImplementation(async ({ data }: { data: object }) => ({
      id: 'payin_1',
      ...data,
    }));
    postPayIn.mockReset().mockResolvedValue(undefined);

    service = new PayInsService(
      {
        collectionAccount: { findUnique: accountLookup },
        payIn: { findUnique: payInFind, create: payInCreate },
        $transaction: vi.fn(async (callback: (tx: unknown) => unknown) =>
          callback({
            payIn: { create: payInCreate },
          }),
        ),
      } as unknown as PrismaService,
      { postPayIn } as unknown as LedgerService,
    );
  });

  it('creates the pay-in and posts the ledger inside one transaction', async () => {
    const result = await service.ingestCredit(baseInput);

    expect(result).toEqual({
      payInId: 'payin_1',
      userId: 'user_1',
      grossKobo: '60000000',
      duplicate: false,
      ignored: false,
    });
    expect(postPayIn).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        payInId: 'payin_1',
        userId: 'user_1',
        grossKobo: 60_000_000n,
        netKobo: 58_800_000n,
      }),
    );
    expect(payInCreate).toHaveBeenCalledWith({
      data: expect.objectContaining({ providerTransactionId: 'txn_1', source: 'WEBHOOK' }),
    });
  });

  it('is idempotent for a repeated provider transaction id', async () => {
    payInFind.mockResolvedValue({ id: 'payin_1' });
    const result = await service.ingestCredit(baseInput);

    expect(result).toEqual({
      payInId: 'payin_1',
      userId: null,
      grossKobo: null,
      duplicate: true,
      ignored: false,
    });
    expect(payInCreate).not.toHaveBeenCalled();
    expect(postPayIn).not.toHaveBeenCalled();
  });

  it('ignores credits for unknown collection accounts', async () => {
    accountLookup.mockResolvedValue(null);
    const result = await service.ingestCredit(baseInput);

    expect(result.ignored).toBe(true);
    expect(payInCreate).not.toHaveBeenCalled();
  });

  it('ignores credits for inactive collection accounts', async () => {
    accountLookup.mockResolvedValue({ id: 'col_1', userId: 'user_1', status: 'PENDING' });
    const result = await service.ingestCredit(baseInput);

    expect(result.ignored).toBe(true);
    expect(postPayIn).not.toHaveBeenCalled();
  });
});
