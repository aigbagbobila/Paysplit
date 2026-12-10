import { Injectable, Logger } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { formatKobo } from '@paysplit/shared';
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

@Injectable()
export class WebhookEventsService {
  private readonly logger = new Logger(WebhookEventsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly payIns: PayInsService,
    private readonly transfers: TransfersService,
    private readonly engine: SplitEngineService,
    private readonly notifications: NotificationsService,
  ) {}

  async handle(event: IncomingWebhookEvent): Promise<void> {
    const existing = await this.prisma.webhookEvent.findUnique({
      where: { providerEventId: event.id },
    });
    if (existing?.status === 'PROCESSED') return;

    const row =
      existing ??
      (await this.prisma.webhookEvent.create({
        data: {
          provider: 'hepaid',
          providerEventId: event.id,
          type: event.type,
          payload: event as unknown as Prisma.InputJsonValue,
          signatureVerified: true,
        },
      }));

    try {
      if (event.type === 'transfer.succeeded') {
        await this.transfers.handleWebhook(event.type, event.data);
      } else if (event.type === 'transfer.failed') {
        await this.transfers.handleWebhook(event.type, event.data);
      } else if (event.type === 'transfer.reversed') {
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
          // A failed run makes the provider retry this event; the pay-in dedupe
          // and the run cycle key make the retry harmless.
          await this.engine.runForPayIn(result.payInId);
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
