import { BadRequestException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type { SplitRunStatus, SplitRunItemStatus, DestinationType } from '@prisma/client';
import { allocate, MIN_TRANSFER_KOBO, validateSplitRules } from '@paysplit/shared';
import type { AllocationRule, ValidationIssue } from '@paysplit/shared';
import { createHash } from 'node:crypto';
import { LedgerService } from '../ledger/ledger.service';
import {
  collectionAccountCode,
  savingsAccountCode,
  savingsAllocationJournal,
  splitItemReference,
} from '../ledger/postings';
import { PrismaService } from '../prisma/prisma.service';
import { TransfersService } from '../transfers/transfers.service';

interface RunPlan {
  triggeredBy: 'MANUAL' | 'WEBHOOK' | 'SANDBOX';
  grossKobo?: bigint;
  payInId?: string;
  scheduleId?: string;
}

const runInclude = {
  items: {
    orderBy: { priority: 'asc' as const },
    include: {
      beneficiary: {
        select: {
          id: true,
          label: true,
          bankCode: true,
          bankName: true,
          accountNumber: true,
          resolvedAccountName: true,
        },
      },
      savingsWallet: { select: { id: true, name: true } },
      transfer: true,
    },
  },
} satisfies Prisma.SplitRunInclude;

type RunWithItems = Prisma.SplitRunGetPayload<{ include: typeof runInclude }>;

export interface SplitRunView {
  id: string;
  status: SplitRunStatus;
  grossKobo: string;
  allocatedKobo: string;
  remainderKobo: string;
  triggeredBy: string;
  startedAt: Date | null;
  finishedAt: Date | null;
  createdAt: Date;
  items: Array<{
    id: string;
    priority: number;
    destinationType: DestinationType;
    requestedKobo: string;
    amountKobo: string;
    status: SplitRunItemStatus;
    skipReason: string | null;
    beneficiary: {
      id: string;
      label: string;
      bankCode: string;
      bankName: string;
      maskedAccountNumber: string;
      resolvedAccountName: string;
    } | null;
    savingsWallet: { id: string; name: string } | null;
    transfer: {
      id: string;
      status: string;
      providerReference: string;
      failureReason: string | null;
    } | null;
  }>;
}

@Injectable()
export class SplitEngineService {
  private readonly logger = new Logger(SplitEngineService.name);
  /** Serialises runs per user in this process; the DB constraints still guard. */
  private readonly locks = new Map<string, Promise<unknown>>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly ledger: LedgerService,
    private readonly transfers: TransfersService,
  ) {}

  async runManual(userId: string, idempotencyKey: string): Promise<SplitRunView> {
    const cycleKey = `manual:${userId}:${createHash('sha256')
      .update(idempotencyKey)
      .digest('hex')}`;
    return this.runWithKey(userId, cycleKey, idempotencyKey, { triggeredBy: 'MANUAL' });
  }

  /**
   * Called right after a pay-in is recorded. One pay-in can only ever create
   * one run (`cycleKey = payin:<id>`), including across webhook retries.
   */
  async runForPayIn(payInId: string): Promise<SplitRunView | null> {
    const payIn = await this.prisma.payIn.findUnique({
      where: { id: payInId },
      select: { id: true, userId: true, grossKobo: true },
    });
    if (!payIn) return null;

    try {
      return await this.runWithKey(payIn.userId, `payin:${payIn.id}`, null, {
        triggeredBy: 'WEBHOOK',
        grossKobo: payIn.grossKobo,
        payInId: payIn.id,
      });
    } catch (error) {
      if (error instanceof BadRequestException) {
        this.logger.warn('Automatic split skipped; the pay-in stays unsplit');
        return null;
      }
      throw error;
    }
  }

  async runScheduled(
    userId: string,
    scheduleId: string,
    occurrence: Date,
  ): Promise<SplitRunView | null> {
    try {
      return await this.runWithKey(
        userId,
        `schedule:${scheduleId}:${occurrence.toISOString()}`,
        null,
        { triggeredBy: 'MANUAL', scheduleId },
      );
    } catch (error) {
      if (error instanceof BadRequestException) {
        this.logger.warn('Scheduled split skipped; no balance or no rules');
        return null;
      }
      throw error;
    }
  }

  async getRun(userId: string, runId: string): Promise<SplitRunView> {
    const run = await this.prisma.splitRun.findFirst({
      where: { id: runId, userId },
      include: runInclude,
    });
    if (!run) throw new NotFoundException('Split run not found');
    return this.toView(run);
  }

  async listRuns(userId: string): Promise<SplitRunView[]> {
    const runs = await this.prisma.splitRun.findMany({
      where: { userId },
      orderBy: { createdAt: 'desc' },
      take: 25,
      include: runInclude,
    });
    return runs.map((run) => this.toView(run));
  }

  private async runWithKey(
    userId: string,
    cycleKey: string,
    idempotencyKey: string | null,
    plan: RunPlan,
  ): Promise<SplitRunView> {
    const existing = await this.prisma.splitRun.findUnique({ where: { cycleKey } });
    if (existing) {
      await this.executePending(existing.id, userId);
      return this.getRun(userId, existing.id);
    }

    const runId = await this.withLock(userId, async () => {
      const raced = await this.prisma.splitRun.findUnique({ where: { cycleKey } });
      if (raced) return raced.id;
      return this.createRun(userId, cycleKey, idempotencyKey, plan);
    });

    await this.executePending(runId, userId);
    return this.getRun(userId, runId);
  }

  private async createRun(
    userId: string,
    cycleKey: string,
    idempotencyKey: string | null,
    plan: RunPlan,
  ): Promise<string> {
    return this.prisma.$transaction(
      async (tx) => {
        const balance = await this.ledger.getBalanceInTransaction(
          tx,
          collectionAccountCode(userId),
        );
        const grossKobo = plan.grossKobo ?? balance;
        if (balance < MIN_TRANSFER_KOBO || grossKobo < MIN_TRANSFER_KOBO) {
          throw new BadRequestException({
            code: 'NO_BALANCE',
            message: 'There is no collection balance to split.',
          });
        }

        const rules = await tx.splitRule.findMany({
          where: { userId, enabled: true },
          orderBy: { priority: 'asc' },
          include: { beneficiary: true, savingsWallet: true },
        });
        if (rules.length === 0) {
          throw new BadRequestException({
            code: 'NO_RULES',
            message: 'Add at least one enabled split rule first.',
          });
        }

        const issues: ValidationIssue[] = [];
        for (const rule of rules) {
          if (
            rule.destinationType === 'BENEFICIARY' &&
            (!rule.beneficiary || rule.beneficiary.status !== 'ACTIVE')
          ) {
            issues.push({
              code: 'INVALID_AMOUNT',
              ruleId: rule.id,
              message: 'A recipient in these rules is no longer active.',
            });
          }
          if (
            rule.destinationType === 'SAVINGS' &&
            (!rule.savingsWallet || rule.savingsWallet.archivedAt !== null)
          ) {
            issues.push({
              code: 'INVALID_AMOUNT',
              ruleId: rule.id,
              message: 'A savings wallet in these rules is archived.',
            });
          }
        }
        if (issues.length > 0) this.invalid(issues);

        const allocationRules: AllocationRule[] = rules.map((rule) =>
          rule.kind === 'FIXED'
            ? {
                id: rule.id,
                priority: rule.priority,
                kind: 'FIXED',
                fixedAmountKobo: rule.fixedAmountKobo ?? 0n,
                destinationType: rule.destinationType,
                enabled: rule.enabled,
              }
            : {
                id: rule.id,
                priority: rule.priority,
                kind: 'PERCENT',
                percentBps: rule.percentBps ?? 0,
                destinationType: rule.destinationType,
                enabled: rule.enabled,
              },
        );

        const validation = validateSplitRules(allocationRules);
        if (validation.length > 0) this.invalid(validation);

        let allocation;
        try {
          allocation = allocate(grossKobo, allocationRules, balance);
        } catch {
          throw new BadRequestException({
            code: 'INVALID_RULES',
            message: 'The split rules could not be applied to this balance.',
          });
        }

        const ruleById = new Map(rules.map((rule) => [rule.id, rule]));
        const run = await tx.splitRun.create({
          data: {
            userId,
            cycleKey,
            payInId: plan.payInId ?? null,
            scheduleId: plan.scheduleId ?? null,
            grossKobo,
            netKobo: grossKobo,
            allocatedKobo: allocation.allocatedKobo,
            remainderKobo: allocation.remainderKobo,
            triggeredBy: plan.triggeredBy,
            idempotencyKey: idempotencyKey ? idempotencyKey.slice(0, 255) : null,
            status: 'PROCESSING',
            startedAt: new Date(),
          },
        });

        if (plan.payInId) {
          await tx.payIn.update({
            where: { id: plan.payInId },
            data: { status: 'SPLIT_TRIGGERED' },
          });
        }

        for (const line of allocation.lines) {
          const rule = ruleById.get(line.ruleId);
          if (!rule) continue;
          await tx.splitRunItem.create({
            data: {
              splitRunId: run.id,
              ruleId: rule.id,
              destinationType: rule.destinationType,
              beneficiaryId:
                rule.destinationType === 'BENEFICIARY' ? rule.beneficiaryId : null,
              savingsWalletId:
                rule.destinationType === 'SAVINGS' ? rule.savingsWalletId : null,
              priority: rule.priority,
              requestedKobo: line.requestedKobo,
              amountKobo: line.amountKobo,
              status: line.status === 'SKIPPED' ? 'SKIPPED' : 'PENDING',
              skipReason: line.skipReason ?? null,
            },
          });
        }

        return run.id;
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
    );
  }

  private async executePending(runId: string, userId: string): Promise<void> {
    const run = await this.prisma.splitRun.findFirst({
      where: { id: runId, userId },
      include: runInclude,
    });
    if (!run || run.status === 'COMPLETED' || run.status === 'FAILED') return;

    for (const item of run.items) {
      if (item.status !== 'PENDING') continue;
      try {
        if (item.destinationType === 'SAVINGS') {
          await this.executeSavings(userId, run.id, item);
        } else if (item.beneficiary) {
          await this.transfers.initiate({
            userId,
            splitRunId: run.id,
            itemId: item.id,
            ruleId: item.ruleId,
            amountKobo: item.amountKobo,
            beneficiary: {
              bankCode: item.beneficiary.bankCode,
              accountNumber: item.beneficiary.accountNumber,
              accountName: item.beneficiary.resolvedAccountName,
            },
          });
        }
      } catch {
        this.logger.warn('Split item failed to execute and stays pending');
      }
    }

    await this.transfers.refreshRunStatus(run.id);
  }

  private async executeSavings(
    userId: string,
    runId: string,
    item: {
      id: string;
      ruleId: string;
      amountKobo: bigint;
      savingsWalletId: string | null;
    },
  ): Promise<void> {
    if (!item.savingsWalletId) return;

    await this.prisma.$transaction(async (tx) => {
      await this.ledger.ensureSavingsAccount(userId, item.savingsWalletId as string, tx);
      await this.ledger.postJournal(
        tx,
        savingsAllocationJournal({
          reference: splitItemReference(runId, item.ruleId),
          splitRunId: runId,
          occurredAt: new Date(),
          amountKobo: item.amountKobo,
          collectionAccountCode: collectionAccountCode(userId),
          savingsAccountCode: savingsAccountCode(userId, item.savingsWalletId as string),
          currency: 'NGN',
        }),
      );
      await tx.splitRunItem.update({
        where: { id: item.id },
        data: { status: 'SUCCEEDED' },
      });
    });
  }

  private invalid(issues: ValidationIssue[]): never {
    throw new BadRequestException({
      code: 'INVALID_RULES',
      message: 'The split rules are invalid.',
      details: issues.map((issue) => ({ path: issue.ruleId ?? 'rules', message: issue.message })),
    });
  }

  private async withLock<T>(userId: string, work: () => Promise<T>): Promise<T> {
    const previous = this.locks.get(userId) ?? Promise.resolve();
    const next = previous.catch(() => undefined).then(work);
    this.locks.set(userId, next);
    try {
      return await next;
    } finally {
      if (this.locks.get(userId) === next) this.locks.delete(userId);
    }
  }

  private toView(run: RunWithItems): SplitRunView {
    return {
      id: run.id,
      status: run.status,
      grossKobo: run.grossKobo.toString(),
      allocatedKobo: run.allocatedKobo.toString(),
      remainderKobo: run.remainderKobo.toString(),
      triggeredBy: run.triggeredBy,
      startedAt: run.startedAt,
      finishedAt: run.finishedAt,
      createdAt: run.createdAt,
      items: run.items.map((item) => ({
        id: item.id,
        priority: item.priority,
        destinationType: item.destinationType,
        requestedKobo: item.requestedKobo.toString(),
        amountKobo: item.amountKobo.toString(),
        status: item.status,
        skipReason: item.skipReason,
        beneficiary: item.beneficiary
          ? {
              id: item.beneficiary.id,
              label: item.beneficiary.label,
              bankCode: item.beneficiary.bankCode,
              bankName: item.beneficiary.bankName,
              maskedAccountNumber: `••••••${item.beneficiary.accountNumber.slice(-4)}`,
              resolvedAccountName: item.beneficiary.resolvedAccountName,
            }
          : null,
        savingsWallet: item.savingsWallet
          ? { id: item.savingsWallet.id, name: item.savingsWallet.name }
          : null,
        transfer: item.transfer
          ? {
              id: item.transfer.id,
              status: item.transfer.status,
              providerReference: item.transfer.providerReference,
              failureReason: item.transfer.failureReason,
            }
          : null,
      })),
    };
  }
}
