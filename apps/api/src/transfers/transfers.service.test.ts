import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { LedgerService } from '../ledger/ledger.service';
import type { PrismaService } from '../prisma/prisma.service';
import type { HepaidClient } from '../providers/hepaid/hepaid.client';
import { TransfersService } from './transfers.service';

const transfer = {
  id: 'tr_1',
  userId: 'user_1',
  splitRunItemId: 'item_1',
  provider: 'hepaid',
  providerReference: 'ps_tr_1',
  idempotencyKey: 'transfer_item_1',
  amountKobo: 5_000_000n,
  feeKobo: 5_000n,
  currency: 'NGN',
  status: 'PROCESSING',
  attempts: 1,
  nextRetryAt: null,
  providerTransferId: 'hp_tr_1',
  failureReason: null,
  rawStatus: 'Processing',
  createdAt: new Date(),
  updatedAt: new Date(),
  splitRunItem: { splitRunId: 'run_1', sourceRuleId: 'rule_1' },
};

describe('TransfersService webhook reconciliation', () => {
  const findTransfer = vi.fn();
  const updateTransfer = vi.fn();
  const updateTransferMany = vi.fn();
  const updateItem = vi.fn();
  const findRun = vi.fn();
  const updateRun = vi.fn();
  const postJournal = vi.fn();
  let service: TransfersService;

  beforeEach(() => {
    findTransfer.mockReset().mockResolvedValue(transfer);
    updateTransfer.mockReset().mockResolvedValue(transfer);
    updateTransferMany.mockReset().mockResolvedValue({ count: 1 });
    updateItem.mockReset().mockResolvedValue({});
    findRun.mockReset().mockResolvedValue({
      id: 'run_1',
      grossKobo: 10_000_000n,
      status: 'PROCESSING',
      items: [{ status: 'FAILED', amountKobo: 5_000_000n }],
    });
    updateRun.mockReset().mockResolvedValue({});
    postJournal.mockReset().mockResolvedValue(undefined);

    service = new TransfersService(
      {
        transfer: { findUnique: findTransfer, findFirst: findTransfer, update: updateTransfer },
        splitRunItem: { update: updateItem },
        splitRun: { findUnique: findRun, update: updateRun },
        $transaction: vi.fn(async (callback: (tx: unknown) => unknown) =>
          callback({
            transfer: { update: updateTransfer, updateMany: updateTransferMany },
            splitRunItem: { update: updateItem },
          }),
        ),
      } as unknown as PrismaService,
      { postJournal } as unknown as LedgerService,
      {} as HepaidClient,
      { HEPAID_FEE_ESTIMATE_KOBO: 5_000n } as never,
      { notify: vi.fn().mockResolvedValue(undefined) } as never,
    );
  });

  it('posts a failure reversal and marks the item failed', async () => {
    await service.handleWebhook('transfer.failed', {
      transfer: {
        reference: 'ps_tr_1',
        status: 'Failed',
        failureReason: 'insufficient_balance',
      },
    });

    const journal = postJournal.mock.calls[0]?.[1] as { kind: string; reference: string };
    expect(journal.kind).toBe('TRANSFER_FAILED');
    expect(journal.reference).toBe('transfer:failed:tr_1');
    expect(updateItem).toHaveBeenCalledWith({
      where: { id: 'item_1' },
      data: { status: 'FAILED' },
    });
    expect(updateRun).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ status: 'FAILED' }) }),
    );
  });

  it('marks a successful transfer and completes the run', async () => {
    findRun.mockResolvedValue({
      id: 'run_1',
      grossKobo: 5_000_000n,
      status: 'PROCESSING',
      items: [{ status: 'SUCCEEDED', amountKobo: 5_000_000n }],
    });

    await service.handleWebhook('transfer.succeeded', {
      transfer: { reference: 'ps_tr_1', status: 'Succeeded' },
    });

    expect(postJournal).not.toHaveBeenCalled();
    expect(updateItem).toHaveBeenCalledWith({
      where: { id: 'item_1' },
      data: { status: 'SUCCEEDED' },
    });
    expect(updateRun).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ status: 'COMPLETED' }) }),
    );
  });

  it('reverses the principal when a successful transfer is returned', async () => {
    findTransfer.mockResolvedValue({ ...transfer, status: 'SUCCEEDED' });

    await service.handleWebhook('transfer.reversed', {
      transfer: { reference: 'ps_tr_1', status: 'Reversed' },
    });

    const journal = postJournal.mock.calls[0]?.[1] as { kind: string; reference: string };
    expect(journal.kind).toBe('TRANSFER_REVERSED');
    expect(journal.reference).toBe('transfer:reversed:tr_1');
  });

  it('ignores a webhook for an unknown reference', async () => {
    findTransfer.mockResolvedValue(null);
    await expect(
      service.handleWebhook('transfer.succeeded', {
        transfer: { reference: 'ps_tr_missing', status: 'Succeeded' },
      }),
    ).resolves.toBeUndefined();
    expect(updateTransferMany).not.toHaveBeenCalled();
  });
});
