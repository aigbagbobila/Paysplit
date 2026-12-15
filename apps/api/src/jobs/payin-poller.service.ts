import { Inject, Injectable, Logger } from '@nestjs/common';
import { formatKobo } from '@paysplit/shared';
import { JobQueueService } from './job-queue.service';
import { QUEUE_SPLIT_RUN } from './queues';
import { NotificationsService } from '../notifications/notifications.service';
import { PayInsService } from '../payins/payins.service';
import { PrismaService } from '../prisma/prisma.service';
import { HEPAID_CLIENT } from '../providers/hepaid/hepaid.client';
import type { HepaidClient } from '../providers/hepaid/hepaid.client';

export interface PayInPollResult {
  accounts: number;
  ingested: number;
  duplicates: number;
}

const POLL_INTERVAL_MS = 60_000;
const POLL_PAGE_SIZE = 50;

/**
 * Missed pay-in poller: recovers salary credits whose webhook never arrived
 * by listing the provider's transactions for each active collection account.
 * Ingested credits go through the same PayInsService + ledger path as a
 * webhook, then enqueue the same split job.
 */
@Injectable()
export class PayInPollerService {
  private readonly logger = new Logger(PayInPollerService.name);

  constructor(
    private readonly prisma: PrismaService,
    @Inject(HEPAID_CLIENT) private readonly hepaid: HepaidClient,
    private readonly payIns: PayInsService,
    private readonly notifications: NotificationsService,
    private readonly jobs: JobQueueService,
  ) {}

  async pollDue(now: Date = new Date()): Promise<PayInPollResult> {
    const staleBefore = new Date(now.getTime() - POLL_INTERVAL_MS);
    const accounts = await this.prisma.collectionAccount.findMany({
      where: {
        status: 'ACTIVE',
        OR: [{ lastPolledAt: null }, { lastPolledAt: { lte: staleBefore } }],
      },
      take: 25,
      select: { id: true, userId: true, providerReference: true },
    });

    let ingested = 0;
    let duplicates = 0;
    for (const account of accounts) {
      try {
        const result = await this.pollAccount(account, now);
        ingested += result.ingested;
        duplicates += result.duplicates;
      } catch {
        this.logger.warn(`Missed pay-in poll failed for collection account ${account.id}`);
      } finally {
        await this.prisma.collectionAccount.update({
          where: { id: account.id },
          data: { lastPolledAt: new Date() },
        });
      }
    }

    return { accounts: accounts.length, ingested, duplicates };
  }

  private async pollAccount(
    account: { id: string; userId: string; providerReference: string },
    now: Date,
  ): Promise<{ ingested: number; duplicates: number }> {
    const page = await this.hepaid.listCredits(account.providerReference, 1, POLL_PAGE_SIZE);
    let ingested = 0;
    let duplicates = 0;

    for (const transaction of page.items) {
      if (String(transaction.status).toLowerCase() !== 'succeeded') continue;
      if (transaction.currency !== 'NGN') continue;
      const grossKobo = BigInt(Math.trunc(transaction.amountPaid ?? transaction.amount ?? 0));
      const feeKobo = BigInt(Math.trunc(transaction.fee ?? 0));
      if (grossKobo <= 0n || feeKobo < 0n || feeKobo > grossKobo) continue;
      const parsed = transaction.paidAt ? new Date(transaction.paidAt) : now;
      const occurredAt = Number.isNaN(parsed.getTime()) ? now : parsed;

      const result = await this.payIns.ingestCredit({
        virtualAccountReference: account.providerReference,
        providerTransactionId: transaction.id,
        providerReference: transaction.reference ?? transaction.id,
        grossKobo,
        providerFeeKobo: feeKobo,
        netKobo: grossKobo - feeKobo,
        currency: 'NGN',
        senderName: null,
        senderAccountLast4: null,
        senderBankCode: null,
        occurredAt,
        source: 'POLL',
      });

      if (result.ignored) continue;
      if (result.duplicate) {
        duplicates += 1;
        continue;
      }
      ingested += 1;

      if (result.payInId && !result.ignored && !result.duplicate) {
        await this.notifications.notify({
          userId: account.userId,
          type: 'PAY_IN_RECEIVED',
          title: 'Salary received',
          body: `${formatKobo(grossKobo)} arrived in your collection account.`,
          metadata: { payInId: result.payInId },
        });
        await this.jobs.enqueue(QUEUE_SPLIT_RUN, { payInId: result.payInId });
      }
    }

    return { ingested, duplicates };
  }
}
