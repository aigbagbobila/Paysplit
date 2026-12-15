import { Inject, Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { HEPAID_CLIENT, HepaidError } from '../providers/hepaid/hepaid.client';
import type { HepaidClient } from '../providers/hepaid/hepaid.client';
import { TransfersService } from '../transfers/transfers.service';

export interface TransferReconcileResult {
  checked: number;
  updated: number;
  retried: number;
  failed: number;
}

/**
 * Polls transfers stuck in PENDING/PROCESSING (after a timeout, 5xx or lost
 * webhook) using `GET /v1/transfers/{reference}`. Exponential backoff and a
 * max-attempts cap live in TransfersService.recordReconcileFailure; the final
 * attempt fails the transfer terminally and posts the failure reversal.
 */
@Injectable()
export class TransferReconcilerService {
  private readonly logger = new Logger(TransferReconcilerService.name);

  constructor(
    private readonly prisma: PrismaService,
    @Inject(HEPAID_CLIENT) private readonly hepaid: HepaidClient,
    private readonly transfers: TransfersService,
  ) {}

  async reconcileDue(now: Date = new Date()): Promise<TransferReconcileResult> {
    const due = await this.prisma.transfer.findMany({
      where: {
        status: { in: ['PENDING', 'PROCESSING'] },
        OR: [{ nextRetryAt: null }, { nextRetryAt: { lte: now } }],
      },
      orderBy: { nextRetryAt: 'asc' },
      take: 25,
      select: { id: true, providerReference: true },
    });

    let updated = 0;
    let retried = 0;
    let failed = 0;

    for (const transfer of due) {
      try {
        const provider = await this.hepaid.getTransfer(transfer.providerReference);
        await this.transfers.applyProviderResult(transfer.id, provider);
        updated += 1;
      } catch (error) {
        if (error instanceof HepaidError) {
          this.logger.warn(`Transfer reconciliation poll failed: ${error.code}`);
        } else {
          this.logger.warn('Transfer reconciliation poll failed');
        }
        const outcome = await this.transfers.recordReconcileFailure(transfer.id, now);
        if (outcome === 'failed') failed += 1;
        else if (outcome === 'retry') retried += 1;
      }
    }

    return { checked: due.length, updated, retried, failed };
  }
}
