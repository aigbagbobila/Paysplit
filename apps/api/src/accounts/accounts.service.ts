import {
  BadGatewayException,
  ConflictException,
  ForbiddenException,
  HttpException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import type { CollectionAccountStatus, WalletType } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { AuditService } from '../audit/audit.service';
import { LedgerService } from '../ledger/ledger.service';
import { collectionAccountCode, savingsAccountCode } from '../ledger/postings';
import { PrismaService } from '../prisma/prisma.service';
import { HEPAID_CLIENT, HepaidError } from '../providers/hepaid/hepaid.client';
import type {
  HepaidClient,
  HepaidVirtualAccount,
  HepaidVirtualAccountNumber,
} from '../providers/hepaid/hepaid.client';
import type {
  CreateSavingsWalletInput,
  ProvisionCollectionInput,
  UpdateSavingsWalletInput,
} from './accounts.dto';

export interface CollectionAccountView {
  status: CollectionAccountStatus;
  providerReference: string;
  accountName: string;
  bankName: string;
  bankCode: string;
  accountNumber: string;
  balanceKobo: string;
  provisionedAt: Date | null;
}

export interface SavingsWalletView {
  id: string;
  name: string;
  type: WalletType;
  purpose: string | null;
  targetKobo: string | null;
  balanceKobo: string;
  /** Derived progress in basis points, capped at 10000; null when no target. */
  progressBps: number | null;
  createdAt: Date;
}

function progressBps(balance: bigint, target: bigint | null): number | null {
  if (target === null || target <= 0n) return null;
  const bps = (balance * 10_000n) / target;
  return Number(bps > 10_000n ? 10_000n : bps);
}

interface CollectionRow {
  providerReference: string;
  accountName: string;
  bankName: string;
  bankCode: string;
  accountNumber: string;
  status: CollectionAccountStatus;
  provisionedAt: Date | null;
}

/** Prefer the Wema number used by Monnify's bank simulator, else the first. */
function pickPrimaryAccount(
  accounts: HepaidVirtualAccountNumber[],
): HepaidVirtualAccountNumber | null {
  return accounts.find((account) => account.bankCode === '035') ?? accounts[0] ?? null;
}

@Injectable()
export class AccountsService {
  private readonly logger = new Logger(AccountsService.name);

  constructor(
    private readonly prisma: PrismaService,
    @Inject(HEPAID_CLIENT) private readonly hepaid: HepaidClient,
    private readonly ledger: LedgerService,
    private readonly audit: AuditService,
  ) {}

  async getCollection(userId: string): Promise<CollectionAccountView | null> {
    const row = await this.prisma.collectionAccount.findUnique({ where: { userId } });
    if (!row) return null;
    const balance = await this.ledger.getBalance(collectionAccountCode(userId));
    return this.toCollectionView(row, balance);
  }

  async provision(
    userId: string,
    identity: ProvisionCollectionInput,
  ): Promise<CollectionAccountView> {
    const user = await this.prisma.user.findUnique({ where: { id: userId } });
    if (!user) throw new NotFoundException('User not found');

    const kyc = await this.prisma.kycVerification.findUnique({ where: { userId } });
    if (kyc?.status !== 'VERIFIED') {
      throw new ForbiddenException({
        code: 'KYC_REQUIRED',
        message: 'Verify your identity before creating a collection account.',
      });
    }

    const existing = await this.prisma.collectionAccount.findUnique({ where: { userId } });
    if (existing?.status === 'ACTIVE') {
      const balance = await this.ledger.getBalance(collectionAccountCode(userId));
      return this.toCollectionView(existing, balance);
    }

    const reference = `ps_col_${userId}`;
    let account: HepaidVirtualAccount;
    try {
      account = await this.hepaid.createVirtualAccount(
        {
          reference,
          customer: {
            email: user.email,
            name: user.fullName,
            externalId: user.id,
          },
          accountName: `${user.fullName ?? user.email} - PaySplit`.slice(0, 100),
          currency: 'NGN',
          identity: {
            type: identity.idType === 'BVN' ? 'Bvn' : 'Nin',
            number: identity.idNumber,
          },
          metadata: { userId: user.id },
        },
        `provision_${userId}`,
      );
    } catch (error) {
      if (error instanceof HepaidError && error.code === 'duplicate_reference') {
        account = await this.hepaid.getVirtualAccount(reference);
      } else {
        throw this.toHttpError(error);
      }
    }

    if (account.status !== 'Active') {
      throw new BadGatewayException({
        code: 'ACCOUNT_NOT_ACTIVE',
        message: 'The collection account is still being created. Try again shortly.',
      });
    }

    const primary = pickPrimaryAccount(account.accounts);
    if (!primary) {
      throw new BadGatewayException({
        code: 'ACCOUNT_NOT_ACTIVE',
        message: 'The provider did not return an account number.',
      });
    }

    const saved = await this.prisma.$transaction(async (tx) => {
      await this.ledger.ensureUserCollectionAccount(userId, tx);
      return tx.collectionAccount.upsert({
        where: { userId },
        create: {
          userId,
          provider: 'hepaid',
          providerReference: account.reference,
          accountName: account.accountName,
          bankName: primary.bankName,
          bankCode: primary.bankCode,
          accountNumber: primary.accountNumber,
          status: 'ACTIVE',
          provisionedAt: new Date(),
        },
        update: {
          provider: 'hepaid',
          providerReference: account.reference,
          accountName: account.accountName,
          bankName: primary.bankName,
          bankCode: primary.bankCode,
          accountNumber: primary.accountNumber,
          status: 'ACTIVE',
          provisionedAt: new Date(),
        },
      });
    });

    await this.auditSafely({
      userId,
      actorType: 'USER',
      action: 'COLLECTION_ACCOUNT_PROVISIONED',
      entityType: 'collection_account',
      entityId: saved.id,
      after: { provider: 'hepaid', bankCode: primary.bankCode, status: 'ACTIVE' },
    });

    return this.toCollectionView(saved, 0n);
  }

  async listSavings(userId: string): Promise<SavingsWalletView[]> {
    const wallets = await this.prisma.savingsWallet.findMany({
      where: { userId, archivedAt: null },
      orderBy: { createdAt: 'asc' },
      include: { ledgerAccount: { select: { code: true } } },
    });
    const balances = await this.ledger.getBalances(
      wallets.map((wallet) => wallet.ledgerAccount.code),
    );
    return wallets.map((wallet) =>
      this.toWalletView(wallet, balances.get(wallet.ledgerAccount.code) ?? 0n),
    );
  }

  async createSavings(
    userId: string,
    input: string | CreateSavingsWalletInput,
  ): Promise<SavingsWalletView> {
    const normalized: CreateSavingsWalletInput =
      typeof input === 'string'
        ? { name: input, type: 'SAVINGS', purpose: null, targetKobo: null }
        : {
            name: input.name,
            type: input.type ?? 'SAVINGS',
            purpose: input.purpose ?? null,
            targetKobo: input.targetKobo ?? null,
          };

    const trimmed = normalized.name.trim();
    if (trimmed.length === 0) {
      throw new ConflictException({ code: 'INVALID_NAME', message: 'Give the wallet a name.' });
    }
    const target = normalized.targetKobo ?? null;
    if (target !== null && target <= 0n) {
      throw new ConflictException({ code: 'INVALID_TARGET', message: 'Target must be positive.' });
    }

    const id = randomUUID();
    const wallet = await this.prisma.$transaction(async (tx) => {
      await this.ledger.ensureSavingsAccount(userId, id, tx);
      const account = await tx.ledgerAccount.findUniqueOrThrow({
        where: { code: savingsAccountCode(userId, id) },
      });
      return tx.savingsWallet.create({
        data: {
          id,
          userId,
          name: trimmed,
          type: normalized.type ?? 'SAVINGS',
          purpose: normalized.purpose?.trim() || null,
          targetKobo: target,
          ledgerAccountId: account.id,
        },
      });
    });

    await this.auditSafely({
      userId,
      actorType: 'USER',
      action: 'SAVINGS_WALLET_CREATED',
      entityType: 'savings_wallet',
      entityId: wallet.id,
      after: {
        name: trimmed,
        type: normalized.type ?? 'SAVINGS',
        hasTarget: target !== null,
      },
    });

    return this.toWalletView(wallet, 0n);
  }

  async updateSavings(
    userId: string,
    walletId: string,
    input: UpdateSavingsWalletInput,
  ): Promise<SavingsWalletView> {
    const wallet = await this.prisma.savingsWallet.findFirst({
      where: { id: walletId, userId, archivedAt: null },
      include: { ledgerAccount: { select: { code: true } } },
    });
    if (!wallet) throw new NotFoundException('Savings wallet not found');

    if (input.targetKobo !== undefined && input.targetKobo !== null && input.targetKobo <= 0n) {
      throw new ConflictException({ code: 'INVALID_TARGET', message: 'Target must be positive.' });
    }

    const data: {
      name?: string;
      type?: WalletType;
      purpose?: string | null;
      targetKobo?: bigint | null;
    } = {};
    if (input.name !== undefined) {
      const trimmed = input.name.trim();
      if (trimmed.length === 0) {
        throw new ConflictException({ code: 'INVALID_NAME', message: 'Give the wallet a name.' });
      }
      data.name = trimmed;
    }
    if (input.type !== undefined) data.type = input.type;
    if (input.purpose !== undefined) data.purpose = input.purpose?.trim() || null;
    if (input.targetKobo !== undefined) data.targetKobo = input.targetKobo;

    const updated = await this.prisma.savingsWallet.update({
      where: { id: wallet.id },
      data,
    });
    const balance = await this.ledger.getBalance(wallet.ledgerAccount.code);

    await this.auditSafely({
      userId,
      actorType: 'USER',
      action: 'SAVINGS_WALLET_UPDATED',
      entityType: 'savings_wallet',
      entityId: wallet.id,
      after: { fields: Object.keys(data) },
    });

    return this.toWalletView(updated, balance);
  }

  /** Backwards-compatible name-only update. */
  async renameSavings(userId: string, walletId: string, name: string): Promise<SavingsWalletView> {
    return this.updateSavings(userId, walletId, { name });
  }

  private toWalletView(
    wallet: {
      id: string;
      name: string;
      type?: WalletType;
      purpose?: string | null;
      targetKobo?: bigint | null;
      createdAt: Date;
    },
    balance: bigint,
  ): SavingsWalletView {
    const target = wallet.targetKobo ?? null;
    return {
      id: wallet.id,
      name: wallet.name,
      type: wallet.type ?? 'SAVINGS',
      purpose: wallet.purpose ?? null,
      targetKobo: target?.toString() ?? null,
      balanceKobo: balance.toString(),
      progressBps: progressBps(balance, target),
      createdAt: wallet.createdAt,
    };
  }

  async archiveSavings(userId: string, walletId: string): Promise<void> {
    const wallet = await this.prisma.savingsWallet.findFirst({
      where: { id: walletId, userId, archivedAt: null },
      include: { ledgerAccount: { select: { code: true } } },
    });
    if (!wallet) throw new NotFoundException('Savings wallet not found');

    const balance = await this.ledger.getBalance(wallet.ledgerAccount.code);
    if (balance !== 0n) {
      throw new ConflictException({
        code: 'WALLET_NOT_EMPTY',
        message: 'Move the money out before archiving this wallet.',
      });
    }

    await this.prisma.savingsWallet.update({
      where: { id: wallet.id },
      data: { archivedAt: new Date() },
    });

    await this.auditSafely({
      userId,
      actorType: 'USER',
      action: 'SAVINGS_WALLET_ARCHIVED',
      entityType: 'savings_wallet',
      entityId: wallet.id,
    });
  }

  /** Used by the sandbox simulator; returns the raw provider reference. */
  async findCollectionForUser(
    userId: string,
  ): Promise<{ providerReference: string; status: CollectionAccountStatus } | null> {
    const row = await this.prisma.collectionAccount.findUnique({
      where: { userId },
      select: { providerReference: true, status: true },
    });
    return row;
  }

  private toCollectionView(row: CollectionRow, balance: bigint): CollectionAccountView {
    return {
      status: row.status,
      providerReference: row.providerReference,
      accountName: row.accountName,
      bankName: row.bankName,
      bankCode: row.bankCode,
      accountNumber: row.accountNumber,
      balanceKobo: balance.toString(),
      provisionedAt: row.provisionedAt,
    };
  }

  private toHttpError(error: unknown): HttpException {
    if (error instanceof HepaidError) {
      if (error.httpStatus === 429) {
        return new HttpException(
          { code: 'PROVIDER_RATE_LIMITED', message: 'Try again in a minute.' },
          429,
        );
      }
      if (error.httpStatus >= 400 && error.httpStatus < 500) {
        return new HttpException(
          {
            code: 'ACCOUNT_PROVISION_REJECTED',
            message: 'The provider could not open an account with those details.',
          },
          422,
        );
      }
    }
    return new ServiceUnavailableException({
      code: 'PROVIDER_UNAVAILABLE',
      message: 'Account provisioning is temporarily unavailable.',
    });
  }

  private async auditSafely(entry: Parameters<AuditService['record']>[0]): Promise<void> {
    try {
      await this.audit.record(entry);
    } catch {
      this.logger.warn('Failed to write audit log');
    }
  }
}
