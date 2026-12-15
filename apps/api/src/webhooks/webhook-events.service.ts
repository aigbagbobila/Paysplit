import { Injectable, Logger } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { formatKobo } from '@paysplit/shared';
import { JobQueueService } from '../jobs/job-queue.service';
import { QUEUE_SPLIT_RUN } from '../jobs/queues';
import { NotificationsService } from '../notifications/notifications.service';
import { mapVirtualAccountCredit, PayInMappingError } from '../payins/payin.mapper';
import { PayInsService } from '../payins/payins.service';
import { PrismaService } from '../prisma/prisma.service';
import { SplitEngineService } from '../splits/engine.service';
import { TransferMappingError } from '../transfers/transfer.mapper';
import { TransfersService } from '../transfers/transfers.service';

export interface IncomingWebhookEvent {
  id: string;
  type: string;
  data: unknown;
}

/**
 * Webhook ingestion is deliberately split in two:
 *
 * 1. `handle` verifies nothing (the controller did), dedupes, persists the
 *    event and enqueues a job, then returns so the provider gets its 2xx fast.
 * 2. `processEvent` runs inside a worker job and applies the event (pay-in
 *    ingestion, transfers, notifications, split job).
 */
@Injectable()
export class WebhookEventsService {
  private readonly logger = new Logger(WebhookEventsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly payIns: PayInsService,
    private readonly transfers: TransfersService,
    private readonly engine: SplitEngineService,
    private readonly notifications: NotificationsService,
    private readonly jobs: JobQueueService,
  ) {}

  async handle(event: IncomingWebhookEvent): Promise<{ queued: boolean }> {
    const existing = await this.prisma.webhookEvent.findUnique({
      where: { providerEventId: event.id },
    });
    if (existing?.status === 'PROCESSED') return { queued: false };

    let row = existing;
    if (existing) {
      if (existing.status === 'FAILED') {
        row = await this.prisma.webhookEvent.update({
          where: { id: existing.id },
          data: { status: 'RECEIVED', processedAt: null },
        });
      }
    } else {
      row = await this.prisma.webhookEvent.create({
        data: {
          provider: 'hepaid',
          providerEventId: event.id,
          type: event.type,
          payload: event as unknown as Prisma.InputJsonValue,
          signatureVerified: true,
        },
      });
    }

    if (!row) return { queued: false };

    await this.jobs.enqueue('webhook.process', { webhookEventId: row.id });
    return { queued: true };
  }

  /** Worker entry point. Safe to call twice for the same event. */
  async processEvent(webhookEventId: string): Promise<void> {
    const row = await this.prisma.webhookEvent.findUnique({
      where: { id: webhookEventId },
    });
    if (!row || row.status === 'PROCESSED') return;

    const event = row.payload as unknown as IncomingWebhookEvent;

    try {
      if (
        event.type === 'transfer.succeeded' ||
        event.type === 'transfer.failed' ||
        event.type === 'transfer.reversed'
      ) {
        await this.transfers.handleWebhook(event.type, event.data);
      } else if (event.type === 'virtual_account.credited') {
        const mapped = mapVirtualAccountCredit(event.data);
        const result = await this.payIns.ingestCredit({
          virtualAccountReference: mapped.virtualAccountReference,
          providerTransactionId: mapped.providerTransactionId,
          providerReference: mapped.providerReference,
          grossKobo: BigInt(mapped.grossKobo),
          providerFeeKobo: BigInt(mapped.providerFeeKobo),
          netKobo: BigInt(mapped.netKobo),
          currency: 'NGN',
          senderName: mapped.senderName,
          senderAccountLast4: mapped.senderAccountLast4,
          senderBankCode: mapped.senderBankCode,
          occurredAt: mapped.occurredAt,
          source: 'WEBHOOK',
        });

        if (result.payInId && !result.ignored && !result.duplicate) {
          await this.notifications.notify({
            userId: result.userId as string,
            type: 'PAY_IN_RECEIVED',
            title: 'Salary received',
            body: `${formatKobo(BigInt(result.grossKobo as string))} arrived in your collection account.`,
            metadata: { payInId: result.payInId },
          });
        }

        if (result.payInId && !result.ignored) {
          // The split runs in its own job so a slow payout can never fail or
          // delay webhook acknowledgement. Cycle key `payin:<id>` is unique.
          await this.jobs.enqueue(QUEUE_SPLIT_RUN, { payInId: result.payInId });
        }
      }

      await this.prisma.webhookEvent.update({
        where: { id: row.id },
        data: { status: 'PROCESSED', processedAt: new Date() },
      });
    } catch (error) {
      await this.prisma.webhookEvent.update({
        where: { id: row.id },
        data: { status: 'FAILED', processedAt: new Date() },
      });

      if (error instanceof PayInMappingError || error instanceof TransferMappingError) {
        // A permanently invalid payload must not be retried forever.
        this.logger.warn(`Invalid ${event.type} webhook payload: ${error.message}`);
        return;
      }
      throw error;
    }
  }
}
