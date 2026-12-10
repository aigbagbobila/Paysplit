import { Injectable, Logger } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { LedgerService } from '../ledger/ledger.service';
import { PrismaService } from '../prisma/prisma.service';

export type PayInSource = 'WEBHOOK' | 'POLL' | 'SANDBOX_SIM';

export interface IngestCreditInput {
  virtualAccountReference: string;
  providerTransactionId: string;
  providerReference: string;
  grossKobo: bigint;
  providerFeeKobo: bigint;
  netKobo: bigint;
  currency: 'NGN';
  senderName: string | null;
  senderAccountLast4: string | null;
  senderBankCode: string | null;
  occurredAt: Date;
  source: PayInSource;
}

export interface IngestCreditResult {
  payInId: string | null;
  duplicate: boolean;
  ignored: boolean;
}

export interface PayInView {
  id: string;
  providerReference: string;
  grossKobo: string;
  providerFeeKobo: string;
  netKobo: string;
  senderName: string | null;
  senderAccountLast4: string | null;
  senderBankCode: string | null;
  source: string;
  status: string;
  occurredAt: Date;
}

@Injectable()
export class PayInsService {
  private readonly logger = new Logger(PayInsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly ledger: LedgerService,
  ) {}

  async listForUser(userId: string, limit: number): Promise<PayInView[]> {
    const rows = await this.prisma.payIn.findMany({
      where: { userId },
      orderBy: { occurredAt: 'desc' },
      take: limit,
      select: {
        id: true,
        providerReference: true,
        grossKobo: true,
        providerFeeKobo: true,
        netKobo: true,
        senderName: true,
        senderAccountLast4: true,
        senderBankCode: true,
        source: true,
        status: true,
        occurredAt: true,
      },
    });

    return rows.map((row) => ({
      ...row,
      grossKobo: row.grossKobo.toString(),
      providerFeeKobo: row.providerFeeKobo.toString(),
      netKobo: row.netKobo.toString(),
    }));
  }

  /**
   * Called by the HePaid webhook and by the sandbox simulator. The unique
   * provider transaction id makes one credit trigger at most one pay-in.
   */
  async ingestCredit(input: IngestCreditInput): Promise<IngestCreditResult> {
    const account = await this.prisma.collectionAccount.findUnique({
      where: { providerReference: input.virtualAccountReference },
      select: { id: true, userId: true, status: true },
    });

    if (!account || account.status !== 'ACTIVE') {
      this.logger.warn('Credit for an unknown or inactive collection account');
      return { payInId: null, duplicate: false, ignored: true };
    }

    const existing = await this.prisma.payIn.findUnique({
      where: { providerTransactionId: input.providerTransactionId },
      select: { id: true },
    });
    if (existing) {
      return { payInId: existing.id, duplicate: true, ignored: false };
    }

    try {
      const payIn = await this.prisma.$transaction(async (tx) => {
        const created = await tx.payIn.create({
          data: {
            userId: account.userId,
            collectionAccountId: account.id,
            providerTransactionId: input.providerTransactionId,
            providerReference: input.providerReference,
            grossKobo: input.grossKobo,
            providerFeeKobo: input.providerFeeKobo,
            netKobo: input.netKobo,
            senderName: input.senderName,
            senderAccountLast4: input.senderAccountLast4,
            senderBankCode: input.senderBankCode,
            source: input.source,
            status: 'RECEIVED',
            occurredAt: input.occurredAt,
          },
        });

        await this.ledger.postPayIn(tx, {
          payInId: created.id,
          userId: account.userId,
          grossKobo: input.grossKobo,
          providerFeeKobo: input.providerFeeKobo,
          netKobo: input.netKobo,
          occurredAt: input.occurredAt,
        });

        return created;
      });

      return { payInId: payIn.id, duplicate: false, ignored: false };
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        const raced = await this.prisma.payIn.findUnique({
          where: { providerTransactionId: input.providerTransactionId },
          select: { id: true },
        });
        if (raced) return { payInId: raced.id, duplicate: true, ignored: false };
      }
      throw error;
    }
  }
}
