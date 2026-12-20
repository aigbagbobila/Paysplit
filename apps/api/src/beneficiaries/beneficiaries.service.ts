import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type { BeneficiaryStatus } from '@prisma/client';
import { AuditService } from '../audit/audit.service';
import { BanksService } from '../banks/banks.service';
import { PrismaService } from '../prisma/prisma.service';
import { HEPAID_CLIENT, HepaidError } from '../providers/hepaid/hepaid.client';
import type { HepaidClient } from '../providers/hepaid/hepaid.client';
import type { CreateBeneficiaryInput, UpdateBeneficiaryInput } from './beneficiaries.dto';

const NAME_ENQUIRY_FAILED_MESSAGE =
  'We could not confirm the name on that account. Check the bank and 10-digit account number; in test mode use the sandbox test account (Access Bank 044, 0123456789).';

export interface BeneficiaryView {
  id: string;
  label: string;
  bankCode: string;
  bankName: string;
  maskedAccountNumber: string;
  accountNumberLast4: string;
  resolvedAccountName: string;
  status: BeneficiaryStatus;
  createdAt: Date;
}

interface BeneficiaryRow {
  id: string;
  label: string;
  bankCode: string;
  bankName: string;
  accountNumber: string;
  resolvedAccountName: string;
  status: BeneficiaryStatus;
  createdAt: Date;
}

function toView(row: BeneficiaryRow): BeneficiaryView {
  return {
    id: row.id,
    label: row.label,
    bankCode: row.bankCode,
    bankName: row.bankName,
    maskedAccountNumber: `••••••${row.accountNumber.slice(-4)}`,
    accountNumberLast4: row.accountNumber.slice(-4),
    resolvedAccountName: row.resolvedAccountName,
    status: row.status,
    createdAt: row.createdAt,
  };
}

@Injectable()
export class BeneficiariesService {
  private readonly logger = new Logger(BeneficiariesService.name);

  constructor(
    private readonly prisma: PrismaService,
    @Inject(HEPAID_CLIENT) private readonly hepaid: HepaidClient,
    private readonly banks: BanksService,
    private readonly audit: AuditService,
  ) {}

  async list(userId: string): Promise<BeneficiaryView[]> {
    const rows = await this.prisma.beneficiary.findMany({
      where: { userId, status: 'ACTIVE' },
      orderBy: { createdAt: 'desc' },
    });
    return Promise.all(
      rows.map(async (row) => {
        // HePaid's name enquiry does not return the bank name, so older rows
        // stored the bank code; heal them from the bank list on read.
        if (row.bankName && row.bankName !== row.bankCode) return toView(row);
        const bankName = await this.banks.nameFor(row.bankCode);
        if (!bankName) return toView(row);
        await this.prisma.beneficiary
          .update({ where: { id: row.id }, data: { bankName } })
          .catch(() => undefined);
        return toView({ ...row, bankName });
      }),
    );
  }

  async create(userId: string, input: CreateBeneficiaryInput): Promise<BeneficiaryView> {
    const existing = await this.prisma.beneficiary.findUnique({
      where: {
        userId_bankCode_accountNumber: {
          userId,
          bankCode: input.bankCode,
          accountNumber: input.accountNumber,
        },
      },
    });
    if (existing?.status === 'ACTIVE') {
      throw new ConflictException({
        code: 'BENEFICIARY_EXISTS',
        message: 'That account is already saved.',
      });
    }

    const resolved = await this.resolve(input.bankCode, input.accountNumber);
    const bankName =
      resolved.bankName?.trim() || (await this.banks.nameFor(input.bankCode)) || input.bankCode;
    const data = {
      label: input.label ?? resolved.accountName,
      bankName,
      resolvedAccountName: resolved.accountName,
      resolutionAt: new Date(),
      status: 'ACTIVE' as const,
    };

    let row: BeneficiaryRow;
    try {
      row = existing
        ? await this.prisma.beneficiary.update({ where: { id: existing.id }, data })
        : await this.prisma.beneficiary.create({
            data: {
              userId,
              bankCode: input.bankCode,
              accountNumber: input.accountNumber,
              ...data,
            },
          });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        throw new ConflictException({
          code: 'BENEFICIARY_EXISTS',
          message: 'That account is already saved.',
        });
      }
      throw error;
    }

    await this.auditSafely({
      userId,
      actorType: 'USER',
      action: 'BENEFICIARY_ADDED',
      entityType: 'beneficiary',
      entityId: row.id,
      after: { bankCode: row.bankCode, accountLast4: row.accountNumber.slice(-4) },
    });

    return toView(row);
  }

  async update(
    userId: string,
    beneficiaryId: string,
    input: UpdateBeneficiaryInput,
  ): Promise<BeneficiaryView> {
    const existing = await this.prisma.beneficiary.findFirst({
      where: { id: beneficiaryId, userId, status: 'ACTIVE' },
    });
    if (!existing) throw new NotFoundException('Beneficiary not found');

    const row = await this.prisma.beneficiary.update({
      where: { id: existing.id },
      data: { label: input.label },
    });

    await this.auditSafely({
      userId,
      actorType: 'USER',
      action: 'BENEFICIARY_RENAMED',
      entityType: 'beneficiary',
      entityId: row.id,
      after: { label: input.label },
    });

    return toView(row);
  }

  async archive(userId: string, beneficiaryId: string): Promise<void> {
    const existing = await this.prisma.beneficiary.findFirst({
      where: { id: beneficiaryId, userId, status: 'ACTIVE' },
    });
    if (!existing) throw new NotFoundException('Beneficiary not found');

    const enabledRules = await this.prisma.splitRule.count({
      where: { userId, beneficiaryId: existing.id, enabled: true },
    });
    if (enabledRules > 0) {
      throw new ConflictException({
        code: 'BENEFICIARY_IN_USE',
        message: 'Remove this recipient from your split rules before archiving it.',
      });
    }

    await this.prisma.beneficiary.update({
      where: { id: existing.id },
      data: { status: 'ARCHIVED' },
    });

    await this.auditSafely({
      userId,
      actorType: 'USER',
      action: 'BENEFICIARY_ARCHIVED',
      entityType: 'beneficiary',
      entityId: existing.id,
    });
  }

  private async resolve(
    bankCode: string,
    accountNumber: string,
  ): Promise<{ accountName: string; bankName: string | null }> {
    try {
      const resolved = await this.hepaid.resolveBankAccount({
        currency: 'NGN',
        bankCode,
        accountNumber,
      });
      if (!resolved.accountName || resolved.accountName.trim().length === 0) {
        throw new BadRequestException({
          code: 'NAME_ENQUIRY_FAILED',
          message: NAME_ENQUIRY_FAILED_MESSAGE,
        });
      }
      return { accountName: resolved.accountName, bankName: resolved.bankName };
    } catch (error) {
      if (error instanceof BadRequestException) throw error;
      if (error instanceof HepaidError && error.httpStatus >= 400 && error.httpStatus < 500) {
        throw new BadRequestException({
          code: 'NAME_ENQUIRY_FAILED',
          message: NAME_ENQUIRY_FAILED_MESSAGE,
        });
      }
      throw new ServiceUnavailableException({
        code: 'NAME_ENQUIRY_UNAVAILABLE',
        message: 'Name lookup is temporarily unavailable.',
      });
    }
  }

  private async auditSafely(entry: Parameters<AuditService['record']>[0]): Promise<void> {
    try {
      await this.audit.record(entry);
    } catch {
      this.logger.warn('Failed to write audit log');
    }
  }
}
