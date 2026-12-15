import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { formatKobo } from '@paysplit/shared';
import { renderPdf } from '../common/pdf';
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
  userId: string | null;
  grossKobo: string | null;
  duplicate: boolean;
  ignored: boolean;
}

export interface PayInReceiptView {
  receiptNumber: string;
  issuedAt: Date;
  payIn: {
    id: string;
    providerReference: string;
    grossKobo: string;
    providerFeeKobo: string;
    netKobo: string;
    currency: 'NGN';
    senderName: string | null;
    senderAccountLast4: string | null;
    status: string;
    occurredAt: Date;
  };
  splitRun: {
    id: string;
    status: string;
    allocatedKobo: string;
    remainderKobo: string;
  } | null;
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

  async getReceipt(userId: string, payInId: string): Promise<PayInReceiptView> {
    const row = await this.prisma.payIn.findFirst({
      where: { id: payInId, userId },
      include: {
        splitRun: {
          select: { id: true, status: true, allocatedKobo: true, remainderKobo: true },
        },
      },
    });
    if (!row) throw new NotFoundException('Pay-in not found');

    return {
      receiptNumber: `PS-${row.id.replace(/-/g, '').slice(0, 12).toUpperCase()}`,
      issuedAt: new Date(),
      payIn: {
        id: row.id,
        providerReference: row.providerReference,
        grossKobo: row.grossKobo.toString(),
        providerFeeKobo: row.providerFeeKobo.toString(),
        netKobo: row.netKobo.toString(),
        currency: 'NGN',
        senderName: row.senderName,
        senderAccountLast4: row.senderAccountLast4,
        status: row.status,
        occurredAt: row.occurredAt,
      },
      splitRun: row.splitRun
        ? {
            id: row.splitRun.id,
            status: row.splitRun.status,
            allocatedKobo: row.splitRun.allocatedKobo.toString(),
            remainderKobo: row.splitRun.remainderKobo.toString(),
          }
        : null,
    };
  }

  async getReceiptPdf(userId: string, payInId: string): Promise<Buffer> {
    const receipt = await this.getReceipt(userId, payInId);
    const lines = [
      `Receipt: ${receipt.receiptNumber}`,
      `Issued: ${receipt.issuedAt.toISOString()}`,
      `Pay-in ID: ${receipt.payIn.id}`,
      `Provider reference: ${receipt.payIn.providerReference}`,
      `Status: ${receipt.payIn.status}`,
      `Occurred: ${receipt.payIn.occurredAt.toISOString()}`,
      '',
      `Gross: ${formatKobo(BigInt(receipt.payIn.grossKobo))}`,
      `Provider fee: ${formatKobo(BigInt(receipt.payIn.providerFeeKobo))}`,
      `Net: ${formatKobo(BigInt(receipt.payIn.netKobo))}`,
      `Sender: ${receipt.payIn.senderName ?? 'Unknown'} (ending ${receipt.payIn.senderAccountLast4 ?? '----'})`,
      '',
      receipt.splitRun
        ? `Split run: ${receipt.splitRun.id} (${receipt.splitRun.status})`
        : 'Split run: not triggered',
      ...(receipt.splitRun
        ? [
            `Allocated: ${formatKobo(BigInt(receipt.splitRun.allocatedKobo))}`,
            `Unallocated: ${formatKobo(BigInt(receipt.splitRun.remainderKobo))}`,
          ]
        : []),
    ];
    return renderPdf({
      title: 'PaySplit Salary Credit Receipt',
      lines,
      footer: 'Test mode document. No real money is moved by PaySplit test keys.',
    });
  }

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
      return { payInId: null, userId: null, grossKobo: null, duplicate: false, ignored: true };
    }

    const existing = await this.prisma.payIn.findUnique({
      where: { providerTransactionId: input.providerTransactionId },
      select: { id: true },
    });
    if (existing) {
      return {
        payInId: existing.id,
        userId: null,
        grossKobo: null,
        duplicate: true,
        ignored: false,
      };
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

      return {
        payInId: payIn.id,
        userId: account.userId,
        grossKobo: input.grossKobo.toString(),
        duplicate: false,
        ignored: false,
      };
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        const raced = await this.prisma.payIn.findUnique({
          where: { providerTransactionId: input.providerTransactionId },
          select: { id: true },
        });
        if (raced) {
          return {
            payInId: raced.id,
            userId: null,
            grossKobo: null,
            duplicate: true,
            ignored: false,
          };
        }
      }
      throw error;
    }
  }
}
