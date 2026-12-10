import { Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { toCsv } from './csv';
import type { StatementRow } from './csv';

export interface StatementRange {
  from?: Date;
  to?: Date;
}

function dateFilter(range: StatementRange): { gte?: Date; lte?: Date } {
  return {
    ...(range.from ? { gte: range.from } : {}),
    ...(range.to ? { lte: range.to } : {}),
  };
}

@Injectable()
export class StatementsService {
  constructor(private readonly prisma: PrismaService) {}

  async transactionsCsv(userId: string, range: StatementRange): Promise<string> {
    const window = dateFilter(range);
    const [payIns, transfers] = await Promise.all([
      this.prisma.payIn.findMany({
        where: { userId, ...(Object.keys(window).length ? { occurredAt: window } : {}) },
        select: {
          providerReference: true,
          grossKobo: true,
          senderName: true,
          status: true,
          occurredAt: true,
        },
      }),
      this.prisma.transfer.findMany({
        where: { userId, ...(Object.keys(window).length ? { createdAt: window } : {}) },
        select: {
          providerReference: true,
          amountKobo: true,
          status: true,
          createdAt: true,
          splitRunItem: {
            select: { beneficiary: { select: { label: true } } },
          },
        },
      }),
    ]);

    const rows: StatementRow[] = [
      ...payIns.map((row) => ({
        date: row.occurredAt,
        type: 'PAY_IN' as const,
        direction: 'CREDIT' as const,
        reference: row.providerReference,
        description: `Salary from ${row.senderName ?? 'unknown sender'}`,
        amountKobo: row.grossKobo,
        status: row.status,
      })),
      ...transfers.map((row) => ({
        date: row.createdAt,
        type: 'TRANSFER' as const,
        direction: 'DEBIT' as const,
        reference: row.providerReference,
        description: `Payout to ${row.splitRunItem.beneficiary?.label ?? 'beneficiary'}`,
        amountKobo: row.amountKobo,
        status: row.status,
      })),
    ];

    rows.sort((a, b) => a.date.getTime() - b.date.getTime());
    return toCsv(rows);
  }
}
