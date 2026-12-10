import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import {
  collectionAccountCode,
  PROVIDER_BALANCE,
  PROVIDER_FEE_EXPENSE,
  savingsAccountCode,
} from './postings';
import { payInJournal } from './postings';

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
    const collection = collectionAccountCode(input.userId);
    const accounts = await tx.ledgerAccount.findMany({
      where: { code: { in: [PROVIDER_BALANCE, PROVIDER_FEE_EXPENSE, collection] } },
      select: { id: true, code: true },
    });
    const byCode = new Map(accounts.map((account) => [account.code, account.id]));

    const journal = payInJournal({
      reference: `payin:${input.payInId}`,
      payInId: input.payInId,
      occurredAt: input.occurredAt,
      grossKobo: input.grossKobo,
      providerFeeKobo: input.providerFeeKobo,
      netKobo: input.netKobo,
      collectionAccountCode: collection,
      currency: 'NGN',
    });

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

    await tx.journalEntry.create({
      data: {
        kind: journal.kind,
        reference: journal.reference,
        occurredAt: journal.occurredAt,
        metadata: journal.metadata,
        lines: { create: lines },
      },
    });
  }

  /** Derived balances from the ledger view, keyed by account code. */
  async getBalances(codes: string[]): Promise<Map<string, bigint>> {
    if (codes.length === 0) return new Map();
    const rows = await this.prisma.$queryRaw<Array<{ code: string; balance_kobo: bigint }>>(
      Prisma.sql`SELECT code, balance_kobo FROM ledger_account_balances WHERE code IN (${Prisma.join(codes)})`,
    );
    return new Map(rows.map((row) => [row.code, row.balance_kobo]));
  }

  async getBalance(code: string): Promise<bigint> {
    const balances = await this.getBalances([code]);
    return balances.get(code) ?? 0n;
  }
}
