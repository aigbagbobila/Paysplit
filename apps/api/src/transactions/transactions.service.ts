import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import type { ListTransactionsInput } from './transactions.dto';

export type UnifiedTransactionType = 'PAY_IN' | 'TRANSFER' | 'SAVINGS_ALLOCATION';
export type UnifiedDirection = 'CREDIT' | 'DEBIT';

export interface UnifiedDestination {
  type: 'COLLECTION' | 'BENEFICIARY' | 'WALLET';
  id: string | null;
  name: string;
  maskedAccountNumber?: string;
}

export interface UnifiedTransaction {
  id: string;
  type: UnifiedTransactionType;
  direction: UnifiedDirection;
  status: string;
  amountKobo: string;
  occurredAt: Date;
  description: string;
  providerReference: string | null;
  destination: UnifiedDestination | null;
  payInId: string | null;
  transferId: string | null;
  splitRunId: string | null;
  splitRunItemId: string | null;
}

export interface TransactionFeedView {
  items: UnifiedTransaction[];
  nextCursor: string | null;
}

export interface LedgerEntryView {
  id: string;
  kind: string;
  reference: string;
  occurredAt: Date;
  metadata: unknown;
  lines: Array<{
    accountCode: string;
    direction: string;
    amountKobo: string;
    currency: string;
  }>;
}

export interface TransactionDetailView {
  transaction: UnifiedTransaction;
  timeline: Array<{ status: string; at: Date; note?: string }>;
  ledgerEntries: LedgerEntryView[];
}

interface CursorPayload {
  t: string;
  id: string;
}

function encodeCursor(item: { occurredAt: Date; id: string }): string {
  return Buffer.from(
    JSON.stringify({ t: item.occurredAt.toISOString(), id: item.id } satisfies CursorPayload),
  ).toString('base64url');
}

function decodeCursor(cursor: string): { at: Date; id: string } {
  try {
    const parsed = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8')) as CursorPayload;
    const at = new Date(parsed.t);
    if (!parsed.id || Number.isNaN(at.getTime())) throw new Error('invalid cursor');
    return { at, id: parsed.id };
  } catch {
    throw new BadRequestException({
      code: 'INVALID_CURSOR',
      message: 'The pagination cursor is invalid.',
    });
  }
}

function masked(accountNumber: string | null | undefined): string | undefined {
  return accountNumber ? `••••••${accountNumber.slice(-4)}` : undefined;
}

const PAY_IN_STATUSES = new Set(['RECEIVED', 'SPLIT_TRIGGERED', 'IGNORED']);
const TRANSFER_STATUSES = new Set(['PENDING', 'PROCESSING', 'SUCCEEDED', 'FAILED', 'REVERSED']);
const ALLOCATION_STATUSES = new Set(['SUCCEEDED', 'FAILED', 'REVERSED']);

@Injectable()
export class TransactionsService {
  constructor(private readonly prisma: PrismaService) {}

  async list(userId: string, input: ListTransactionsInput): Promise<TransactionFeedView> {
    const limit = input.limit ?? 20;
    const cursor = input.cursor ? decodeCursor(input.cursor) : null;
    const upperBound = cursor ? { lte: cursor.at } : input.to ? { lte: input.to } : undefined;
    const range = {
      ...(input.from ? { gte: input.from } : {}),
      ...(upperBound ? upperBound : {}),
    };
    const hasRange = Boolean(input.from || upperBound);
    const take = limit + 1;

    const includePayIns =
      (!input.type || input.type === 'PAY_IN') &&
      !input.destinationType &&
      (!input.status || PAY_IN_STATUSES.has(input.status));
    const includeTransfers =
      (!input.type || input.type === 'TRANSFER') &&
      (!input.destinationType || input.destinationType === 'BENEFICIARY') &&
      (!input.status || TRANSFER_STATUSES.has(input.status));
    const includeAllocations =
      (!input.type || input.type === 'SAVINGS_ALLOCATION') &&
      (!input.destinationType || input.destinationType === 'WALLET') &&
      (!input.status || ALLOCATION_STATUSES.has(input.status));

    const [payIns, transfers, allocations] = await Promise.all([
      includePayIns
        ? this.prisma.payIn.findMany({
            where: {
              userId,
              ...(hasRange ? { occurredAt: range } : {}),
              ...(input.status ? { status: input.status as never } : {}),
            },
            orderBy: { occurredAt: 'desc' },
            take,
            select: {
              id: true,
              providerReference: true,
              grossKobo: true,
              netKobo: true,
              status: true,
              source: true,
              senderName: true,
              senderAccountLast4: true,
              occurredAt: true,
              splitRun: { select: { id: true } },
            },
          })
        : Promise.resolve([]),
      includeTransfers
        ? this.prisma.transfer.findMany({
            where: {
              userId,
              ...(hasRange ? { createdAt: range } : {}),
              ...(input.status ? { status: input.status as never } : {}),
              ...(input.destinationType === 'BENEFICIARY' && input.destinationId
                ? { splitRunItem: { beneficiaryId: input.destinationId } }
                : {}),
            },
            orderBy: { createdAt: 'desc' },
            take,
            select: {
              id: true,
              providerReference: true,
              amountKobo: true,
              status: true,
              failureReason: true,
              createdAt: true,
              splitRunItem: {
                select: {
                  id: true,
                  splitRunId: true,
                  ruleName: true,
                  beneficiaryId: true,
                  beneficiary: {
                    select: { id: true, label: true, accountNumber: true, bankName: true },
                  },
                },
              },
            },
          })
        : Promise.resolve([]),
      includeAllocations
        ? this.prisma.splitRunItem.findMany({
            where: {
              destinationType: 'SAVINGS',
              amountKobo: { gt: 0n },
              ...(hasRange ? { updatedAt: range } : {}),
              ...(input.status ? { status: input.status as never } : {}),
              splitRun: { userId },
              ...(input.destinationType === 'WALLET' && input.destinationId
                ? { savingsWalletId: input.destinationId }
                : {}),
            },
            orderBy: { updatedAt: 'desc' },
            take,
            select: {
              id: true,
              splitRunId: true,
              ruleName: true,
              amountKobo: true,
              status: true,
              updatedAt: true,
              savingsWallet: { select: { id: true, name: true } },
              splitRun: { select: { id: true, payInId: true } },
            },
          })
        : Promise.resolve([]),
    ]);

    const mapped: UnifiedTransaction[] = [
      ...payIns.map((row): UnifiedTransaction => ({
        id: `payin:${row.id}`,
        type: 'PAY_IN' as const,
        direction: 'CREDIT' as const,
        status: row.status,
        amountKobo: row.grossKobo.toString(),
        occurredAt: row.occurredAt,
        description: `Salary from ${row.senderName ?? 'unknown sender'}`,
        providerReference: row.providerReference,
        destination: { type: 'COLLECTION', id: null, name: 'Collection account' },
        payInId: row.id,
        transferId: null,
        splitRunId: row.splitRun?.id ?? null,
        splitRunItemId: null,
      })),
      ...transfers.map((row): UnifiedTransaction => ({
        id: `transfer:${row.id}`,
        type: 'TRANSFER' as const,
        direction: 'DEBIT' as const,
        status: row.status,
        amountKobo: row.amountKobo.toString(),
        occurredAt: row.createdAt,
        description: `Payout to ${row.splitRunItem.beneficiary?.label ?? row.splitRunItem.ruleName}`,
        providerReference: row.providerReference,
        destination: row.splitRunItem.beneficiary
          ? {
              type: 'BENEFICIARY' as const,
              id: row.splitRunItem.beneficiary.id,
              name: row.splitRunItem.beneficiary.label,
              maskedAccountNumber: masked(row.splitRunItem.beneficiary.accountNumber),
            }
          : {
              type: 'BENEFICIARY' as const,
              id: null,
              name: row.splitRunItem.ruleName,
            },
        payInId: null,
        transferId: row.id,
        splitRunId: row.splitRunItem.splitRunId,
        splitRunItemId: row.splitRunItem.id,
      })),
      ...allocations.map((row): UnifiedTransaction => ({
        id: `allocation:${row.id}`,
        type: 'SAVINGS_ALLOCATION' as const,
        direction: 'DEBIT' as const,
        status: row.status,
        amountKobo: row.amountKobo.toString(),
        occurredAt: row.updatedAt,
        description: `Allocation to ${row.savingsWallet?.name ?? row.ruleName}`,
        providerReference: null,
        destination: row.savingsWallet
          ? { type: 'WALLET' as const, id: row.savingsWallet.id, name: row.savingsWallet.name }
          : { type: 'WALLET' as const, id: null, name: row.ruleName },
        payInId: null,
        transferId: null,
        splitRunId: row.splitRunId,
        splitRunItemId: row.id,
      })),
    ];

    mapped.sort((a, b) => {
      const diff = b.occurredAt.getTime() - a.occurredAt.getTime();
      if (diff !== 0) return diff;
      return b.id.localeCompare(a.id);
    });

    const afterCursor = cursor
      ? mapped.filter((item) => {
          const diff = item.occurredAt.getTime() - cursor.at.getTime();
          if (diff < 0) return true;
          if (diff > 0) return false;
          return item.id < cursor.id;
        })
      : mapped;
    const page = afterCursor.slice(0, limit);
    const nextCursor =
      afterCursor.length > limit ? encodeCursor(page[page.length - 1] as UnifiedTransaction) : null;
    return { items: page, nextCursor };
  }

  async detail(userId: string, transactionId: string): Promise<TransactionDetailView> {
    const separator = transactionId.indexOf(':');
    if (separator <= 0) {
      throw new NotFoundException('Transaction not found');
    }
    const kind = transactionId.slice(0, separator);
    const id = transactionId.slice(separator + 1);

    if (kind === 'payin') return this.payInDetail(userId, id);
    if (kind === 'transfer') return this.transferDetail(userId, id);
    if (kind === 'allocation') return this.allocationDetail(userId, id);
    throw new NotFoundException('Transaction not found');
  }

  private async payInDetail(userId: string, id: string): Promise<TransactionDetailView> {
    const row = await this.prisma.payIn.findFirst({
      where: { id, userId },
      include: {
        splitRun: {
          select: {
            id: true,
            status: true,
            startedAt: true,
            finishedAt: true,
            items: { select: { id: true, ruleName: true, status: true, amountKobo: true } },
          },
        },
      },
    });
    if (!row) throw new NotFoundException('Transaction not found');
    const transaction: UnifiedTransaction = {
      id: `payin:${row.id}`,
      type: 'PAY_IN',
      direction: 'CREDIT',
      status: row.status,
      amountKobo: row.grossKobo.toString(),
      occurredAt: row.occurredAt,
      description: `Salary from ${row.senderName ?? 'unknown sender'}`,
      providerReference: row.providerReference,
      destination: { type: 'COLLECTION', id: null, name: 'Collection account' },
      payInId: row.id,
      transferId: null,
      splitRunId: row.splitRun?.id ?? null,
      splitRunItemId: null,
    };
    const timeline: Array<{ status: string; at: Date; note?: string }> = [
      { status: 'RECEIVED', at: row.occurredAt },
    ];
    if (row.splitRun) {
      timeline.push({
        status: row.splitRun.status,
        at: row.splitRun.startedAt ?? row.createdAt,
        note: `Split run ${row.splitRun.id}`,
      });
      if (row.splitRun.finishedAt) {
        timeline.push({
          status: row.splitRun.status,
          at: row.splitRun.finishedAt,
        });
      }
    }
    const ledgerEntries = await this.ledgerEntries([`payin:${row.id}`]);
    return { transaction, timeline, ledgerEntries };
  }

  private async transferDetail(userId: string, id: string): Promise<TransactionDetailView> {
    const row = await this.prisma.transfer.findFirst({
      where: { id, userId },
      include: {
        splitRunItem: {
          select: {
            id: true,
            splitRunId: true,
            ruleName: true,
            beneficiary: {
              select: { id: true, label: true, accountNumber: true, bankName: true },
            },
          },
        },
      },
    });
    if (!row) throw new NotFoundException('Transaction not found');
    const transaction: UnifiedTransaction = {
      id: `transfer:${row.id}`,
      type: 'TRANSFER',
      direction: 'DEBIT',
      status: row.status,
      amountKobo: row.amountKobo.toString(),
      occurredAt: row.createdAt,
      description: `Payout to ${row.splitRunItem.beneficiary?.label ?? row.splitRunItem.ruleName}`,
      providerReference: row.providerReference,
      destination: row.splitRunItem.beneficiary
        ? {
            type: 'BENEFICIARY',
            id: row.splitRunItem.beneficiary.id,
            name: row.splitRunItem.beneficiary.label,
            maskedAccountNumber: masked(row.splitRunItem.beneficiary.accountNumber),
          }
        : { type: 'BENEFICIARY', id: null, name: row.splitRunItem.ruleName },
      payInId: null,
      transferId: row.id,
      splitRunId: row.splitRunItem.splitRunId,
      splitRunItemId: row.splitRunItem.id,
    };
    const timeline: Array<{ status: string; at: Date; note?: string }> = [
      { status: 'CREATED', at: row.createdAt },
    ];
    if (row.updatedAt.getTime() !== row.createdAt.getTime()) {
      timeline.push({
        status: row.status,
        at: row.updatedAt,
        ...(row.failureReason ? { note: row.failureReason } : {}),
      });
    }
    const refs = [
      `transfer:init:${row.id}`,
      `transfer:failed:${row.id}`,
      `transfer:reversed:${row.id}`,
      `transfer:fee_adjust:${row.id}`,
    ];
    return { transaction, timeline, ledgerEntries: await this.ledgerEntries(refs) };
  }

  private async allocationDetail(userId: string, id: string): Promise<TransactionDetailView> {
    const row = await this.prisma.splitRunItem.findFirst({
      where: { id, destinationType: 'SAVINGS', splitRun: { userId } },
      include: {
        savingsWallet: { select: { id: true, name: true } },
        splitRun: { select: { id: true, payInId: true } },
      },
    });
    if (!row) throw new NotFoundException('Transaction not found');
    const transaction: UnifiedTransaction = {
      id: `allocation:${row.id}`,
      type: 'SAVINGS_ALLOCATION',
      direction: 'DEBIT',
      status: row.status,
      amountKobo: row.amountKobo.toString(),
      occurredAt: row.updatedAt,
      description: `Allocation to ${row.savingsWallet?.name ?? row.ruleName}`,
      providerReference: null,
      destination: row.savingsWallet
        ? { type: 'WALLET', id: row.savingsWallet.id, name: row.savingsWallet.name }
        : { type: 'WALLET', id: null, name: row.ruleName },
      payInId: row.splitRun.payInId,
      transferId: null,
      splitRunId: row.splitRunId,
      splitRunItemId: row.id,
    };
    const timeline = [
      { status: 'CREATED', at: row.createdAt },
      ...(row.updatedAt.getTime() !== row.createdAt.getTime()
        ? [{ status: row.status, at: row.updatedAt }]
        : []),
    ];
    const ledgerEntries = await this.ledgerEntries([
      `splititem:${row.splitRunId}:${row.sourceRuleId}`,
    ]);
    return { transaction, timeline, ledgerEntries };
  }

  private async ledgerEntries(references: string[]): Promise<LedgerEntryView[]> {
    if (references.length === 0) return [];
    const rows = await this.prisma.journalEntry.findMany({
      where: { reference: { in: references } },
      orderBy: { occurredAt: 'asc' },
      include: {
        lines: {
          include: { account: { select: { code: true } } },
          orderBy: { createdAt: 'asc' },
        },
      },
    });
    return rows.map((row) => ({
      id: row.id,
      kind: row.kind,
      reference: row.reference,
      occurredAt: row.occurredAt,
      metadata: row.metadata,
      lines: row.lines.map((line) => ({
        accountCode: line.account.code,
        direction: line.direction,
        amountKobo: line.amountKobo.toString(),
        currency: line.currency,
      })),
    }));
  }
}

export type TransactionWhere = Prisma.PayInWhereInput;
