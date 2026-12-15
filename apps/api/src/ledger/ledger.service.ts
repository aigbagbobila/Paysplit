import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { buildJournal, payInJournal } from './postings';
import type { JournalDraft } from './postings';
import { collectionAccountCode, savingsAccountCode } from './postings';

/**
 * Raw SQL aggregates can arrive as bigint, string, number or a decimal-like
 * object depending on the driver/wire protocol. Normalise to bigint kobo.
 */
function toKobo(value: unknown): bigint {
  if (typeof value === 'bigint') return value;
  if (typeof value === 'number') return BigInt(Math.trunc(value));
  if (typeof value === 'string') return BigInt(value.trim() || '0');
  if (value && typeof value === 'object' && 'toString' in value) {
    return BigInt(String(value).split('.')[0] || '0');
  }
  return 0n;
}

export interface PayInLedgerInput {
  payInId: string;
  userId: string;
  grossKobo: bigint;
  providerFeeKobo: bigint;
  netKobo: bigint;
  occurredAt: Date;
}

@Injectable()
export class LedgerService {
  constructor(private readonly prisma: PrismaService) {}

  /** Creates the user's collection liability account if it does not exist. */
  async ensureUserCollectionAccount(userId: string, tx?: Prisma.TransactionClient): Promise<string> {
    const client = tx ?? this.prisma;
    const code = collectionAccountCode(userId);
    await client.ledgerAccount.upsert({
      where: { code },
      create: { code, ownerType: 'USER', ownerId: userId, type: 'LIABILITY', currency: 'NGN' },
      update: {},
    });
    return code;
  }

  async ensureSavingsAccount(
    userId: string,
    walletId: string,
    tx: Prisma.TransactionClient,
  ): Promise<string> {
    const code = savingsAccountCode(userId, walletId);
    await tx.ledgerAccount.upsert({
      where: { code },
      create: { code, ownerType: 'USER', ownerId: userId, type: 'LIABILITY', currency: 'NGN' },
      update: {},
    });
    return code;
  }

  /** Must run inside the same transaction that creates the pay-in row. */
  async postPayIn(tx: Prisma.TransactionClient, input: PayInLedgerInput): Promise<void> {
    await this.postJournal(
      tx,
      payInJournal({
        reference: `payin:${input.payInId}`,
        payInId: input.payInId,
        occurredAt: input.occurredAt,
        grossKobo: input.grossKobo,
        providerFeeKobo: input.providerFeeKobo,
        netKobo: input.netKobo,
        collectionAccountCode: collectionAccountCode(input.userId),
        currency: 'NGN',
      }),
    );
  }

  /**
   * Resolves every account code in the draft and inserts the journal. A journal
   * reference is unique, so re-posting the same draft is a no-op.
   */
  async postJournal(tx: Prisma.TransactionClient, draft: JournalDraft): Promise<void> {
    const journal = buildJournal(draft);
    const codes = [...new Set(journal.postings.map((posting) => posting.accountCode))];
    const accounts = await tx.ledgerAccount.findMany({
      where: { code: { in: codes } },
      select: { id: true, code: true },
    });
    const byCode = new Map(accounts.map((account) => [account.code, account.id]));

    const lines = journal.postings.map((posting) => {
      const accountId = byCode.get(posting.accountCode);
      if (!accountId) {
        throw new Error(`Ledger account ${posting.accountCode} is missing`);
      }
      return {
        accountId,
        direction: posting.direction,
        amountKobo: posting.amountKobo,
        currency: posting.currency,
      };
    });

    try {
      await tx.journalEntry.create({
        data: {
          kind: journal.kind,
          reference: journal.reference,
          occurredAt: journal.occurredAt,
          metadata: journal.metadata,
          lines: { create: lines },
        },
      });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        return;
      }
      throw error;
    }
  }

  /** Balance inside a transaction, for run planning that must see one snapshot. */
  async getBalanceInTransaction(
    tx: Prisma.TransactionClient,
    code: string,
  ): Promise<bigint> {
    const rows = await tx.$queryRaw<Array<{ balance_kobo: unknown }>>(
      Prisma.sql`SELECT balance_kobo FROM ledger_account_balances WHERE code = ${code}`,
    );
    return toKobo(rows[0]?.balance_kobo);
  }

  /** Derived balances from the ledger view, keyed by account code. */
  async getBalances(codes: string[]): Promise<Map<string, bigint>> {
    if (codes.length === 0) return new Map();
    const rows = await this.prisma.$queryRaw<Array<{ code: string; balance_kobo: unknown }>>(
      Prisma.sql`SELECT code, balance_kobo FROM ledger_account_balances WHERE code IN (${Prisma.join(codes)})`,
    );
    return new Map(rows.map((row) => [row.code, toKobo(row.balance_kobo)]));
  }

  async getBalance(code: string): Promise<bigint> {
    const balances = await this.getBalances([code]);
    return balances.get(code) ?? 0n;
  }
}
