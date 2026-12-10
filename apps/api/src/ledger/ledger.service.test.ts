import { describe, expect, it, vi } from 'vitest';
import type { PrismaService } from '../prisma/prisma.service';
import { LedgerService } from './ledger.service';

describe('LedgerService.postPayIn', () => {
  it('posts balanced lines for the net and fee', async () => {
    const create = vi.fn().mockResolvedValue({});
    const findMany = vi.fn().mockResolvedValue([
      { id: 'acc_provider', code: 'provider_balance' },
      { id: 'acc_fee', code: 'provider_fee_expense' },
      { id: 'acc_collection', code: 'user:user_1:collection' },
    ]);
    const tx = {
      ledgerAccount: { findMany, upsert: vi.fn() },
      journalEntry: { create },
    };

    const service = new LedgerService({} as unknown as PrismaService);
    await service.postPayIn(tx as never, {
      payInId: 'payin_1',
      userId: 'user_1',
      grossKobo: 60_000_000n,
      providerFeeKobo: 1_200_000n,
      netKobo: 58_800_000n,
      occurredAt: new Date('2026-12-10T09:00:00Z'),
    });

    const args = create.mock.calls[0]?.[0] as {
      data: {
        reference: string;
        lines: { create: Array<{ accountId: string; direction: string; amountKobo: bigint }> };
      };
    };
    expect(args.data.reference).toBe('payin:payin_1');

    const lines = args.data.lines.create;
    const debits = lines
      .filter((line) => line.direction === 'DEBIT')
      .reduce((total, line) => total + line.amountKobo, 0n);
    const credits = lines
      .filter((line) => line.direction === 'CREDIT')
      .reduce((total, line) => total + line.amountKobo, 0n);

    expect(lines).toHaveLength(3);
    expect(debits).toBe(60_000_000n);
    expect(credits).toBe(60_000_000n);
    expect(lines.find((line) => line.accountId === 'acc_collection')).toMatchObject({
      direction: 'CREDIT',
      amountKobo: 60_000_000n,
    });
  });

  it('refuses to post when a platform account is missing', async () => {
    const tx = {
      ledgerAccount: {
        findMany: vi.fn().mockResolvedValue([{ id: 'acc_collection', code: 'user:user_1:collection' }]),
      },
      journalEntry: { create: vi.fn() },
    };

    const service = new LedgerService({} as unknown as PrismaService);
    await expect(
      service.postPayIn(tx as never, {
        payInId: 'payin_1',
        userId: 'user_1',
        grossKobo: 100n,
        providerFeeKobo: 0n,
        netKobo: 100n,
        occurredAt: new Date(),
      }),
    ).rejects.toThrow('Ledger account provider_balance is missing');
  });
});

describe('LedgerService.getBalances', () => {
  it('returns an empty map without querying for no codes', async () => {
    const query = vi.fn();
    const service = new LedgerService({ $queryRaw: query } as unknown as PrismaService);
    await expect(service.getBalances([])).resolves.toEqual(new Map());
    expect(query).not.toHaveBeenCalled();
  });
});
