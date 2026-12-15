import { Injectable } from '@nestjs/common';
import { formatKobo } from '@paysplit/shared';
import { renderPdf } from '../common/pdf';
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

  private async rows(userId: string, range: StatementRange): Promise<StatementRow[]> {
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
    return rows;
  }

  async transactionsCsv(userId: string, range: StatementRange): Promise<string> {
    return toCsv(await this.rows(userId, range));
  }

  async transactionsPdf(userId: string, range: StatementRange): Promise<Buffer> {
    const rows = await this.rows(userId, range);
    const rangeLine =
      range.from || range.to
        ? `Period: ${range.from?.toISOString() ?? 'start'} to ${range.to?.toISOString() ?? 'now'}`
        : 'Period: all time';
    const lines = [
      rangeLine,
      `Transactions: ${rows.length}`,
      '',
      'Date (UTC) | Type | Reference | Description | Amount | Status',
      ...rows.map(
        (row) =>
          `${row.date.toISOString()} | ${row.type} | ${row.reference} | ${row.description} | ` +
          `${row.direction} ${formatKobo(row.amountKobo)} | ${row.status}`,
      ),
    ];
    return renderPdf({
      title: 'PaySplit Transactions Statement',
      lines,
      footer: 'Test mode statement. Amounts are in Nigerian Naira.',
    });
  }
}
