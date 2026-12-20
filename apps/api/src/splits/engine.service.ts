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
    ruleId: string;
    ruleName: string;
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

  constructor(
    private readonly prisma: PrismaService,
    private readonly ledger: LedgerService,
    private readonly transfers: TransfersService,
  ) {}

  /**
   * Manual "Run split now": applies the saved rules to the oldest salary
   * credit that has not been split yet, under the same `payin:<payInId>`
   * cycle key the automatic path uses. A salary credit never splits twice, so
   * leftover collection money is never re-split and a second click can never
   * deduct a rule again.
   */
  async runManual(userId: string, idempotencyKey: string): Promise<SplitRunView> {
    const keyHash = createHash('sha256').update(idempotencyKey).digest('hex');
    const requestKey = `manual:${userId}:${keyHash}`;

    // Persisted API idempotency record (24h TTL cleanup); split_runs.cycle_key
    // remains the permanent financial guard against double execution.
    const replay = await this.prisma.idempotencyKey.findUnique({
      where: { key: requestKey },
      select: { resourceId: true },
    });
    if (replay?.resourceId) {
      const existing = await this.prisma.splitRun.findFirst({
        where: { id: replay.resourceId, userId },
        select: { id: true },
      });
      if (existing) {
        await this.executePending(existing.id, userId);
        return this.getRun(userId, existing.id);
      }
    }

    const unsplit = await this.prisma.payIn.findFirst({
      where: { userId, status: 'RECEIVED' },
      orderBy: { occurredAt: 'asc' },
      select: { id: true },
    });
    if (!unsplit) {
      const latest = await this.prisma.payIn.findFirst({
        where: { userId },
        orderBy: { occurredAt: 'desc' },
        select: { id: true },
      });
      if (latest) {
        throw new BadRequestException({
          code: 'ALREADY_SPLIT',
          message:
            'This salary has already been split. Each salary is split once, so leftover money stays in your collection account until your next salary arrives.',
        });
      }
      throw new BadRequestException({
        code: 'NO_BALANCE',
        message: 'There is no salary credit waiting to be split yet.',
      });
    }

    const run = await this.splitPayIn(unsplit.id, 'MANUAL', idempotencyKey);
    if (!run) {
      throw new BadRequestException({
        code: 'NO_BALANCE',
        message: 'There is no salary credit waiting to be split yet.',
      });
    }

    try {
      await this.prisma.idempotencyKey.upsert({
        where: { key: requestKey },
        create: {
          key: requestKey,
          userId,
          endpoint: 'POST /splits/run',
          resourceId: run.id,
          expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000),
        },
        update: {},
      });
    } catch {
      this.logger.warn('Could not record the idempotency key');
    }
    return run;
  }

  /**
   * Automatic path: called right after a pay-in is recorded. Bad rule or
   * balance states leave the pay-in unsplit for a later manual run or
   * scheduler catch-up.
   */
  async runForPayIn(payInId: string): Promise<SplitRunView | null> {
    try {
      return await this.splitPayIn(payInId, 'WEBHOOK');
    } catch (error) {
      if (error instanceof BadRequestException) {
        this.logger.warn('Automatic split skipped; the pay-in stays unsplit');
        return null;
      }
      throw error;
    }
  }

  /**
   * Splits one salary credit under `payin:<payInId>`. The webhook worker, the
   * scheduler catch-up and the manual button all converge here, so the pay-in
   * is the salary identity and can only ever produce one run.
   */
  private async splitPayIn(
    payInId: string,
    triggeredBy: 'WEBHOOK' | 'MANUAL',
    idempotencyKey: string | null = null,
  ): Promise<SplitRunView | null> {
    const payIn = await this.prisma.payIn.findUnique({
      where: { id: payInId },
      select: { id: true, userId: true, grossKobo: true },
    });
    if (!payIn) return null;

    // Link the run to the user's pay schedule (if any) for cycle reporting.
    const schedule = await this.prisma.paySchedule.findUnique({
      where: { userId: payIn.userId },
      select: { id: true },
    });

    return this.runWithKey(payIn.userId, `payin:${payIn.id}`, idempotencyKey, {
      triggeredBy,
      grossKobo: payIn.grossKobo,
      payInId: payIn.id,
      ...(schedule ? { scheduleId: schedule.id } : {}),
    });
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

    let runId: string;
    try {
      runId = await this.createRunWithRetry(userId, cycleKey, idempotencyKey, plan);
    } catch (error) {
      // A concurrent instance won the cycle-key unique constraint.
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        const raced = await this.prisma.splitRun.findUnique({ where: { cycleKey } });
        if (raced) {
          runId = raced.id;
        } else {
          throw error;
        }
      } else {
        throw error;
      }
    }

    await this.executePending(runId, userId);
    return this.getRun(userId, runId);
  }

  /** Retries serializable write conflicts from concurrent instances. */
  private async createRunWithRetry(
    userId: string,
    cycleKey: string,
    idempotencyKey: string | null,
    plan: RunPlan,
  ): Promise<string> {
    for (let attempt = 0; ; attempt += 1) {
      try {
        return await this.createRun(userId, cycleKey, idempotencyKey, plan);
      } catch (error) {
        const retryable =
          error instanceof Prisma.PrismaClientKnownRequestError &&
          (error.code === 'P2034' || (error.code === 'P2002' && attempt < 1));
        if (!retryable || attempt >= 2) throw error;
      }
    }
  }

  private async createRun(
    userId: string,
    cycleKey: string,
    idempotencyKey: string | null,
    plan: RunPlan,
  ): Promise<string> {
    return this.prisma.$transaction(
      async (tx) => {
        // Cross-instance serialization: the lock is held until the transaction
        // ends. A second API instance waits, then sees the cycle key below.
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`split:${userId}`}))`;

        const raced = await tx.splitRun.findUnique({ where: { cycleKey }, select: { id: true } });
        if (raced) return raced.id;

        const balance = await this.ledger.getBalanceInTransaction(
          tx,
          collectionAccountCode(userId),
        );
        const grossKobo = plan.grossKobo ?? balance;
        if (balance < MIN_TRANSFER_KOBO || grossKobo < MIN_TRANSFER_KOBO) {
          throw new BadRequestException({
            code: 'NO_BALANCE',
            message: 'There is no salary credit waiting to be split yet.',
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
              sourceRuleId: rule.id,
              ruleName: rule.name,
              destinationType: rule.destinationType,
              beneficiaryId: rule.destinationType === 'BENEFICIARY' ? rule.beneficiaryId : null,
              savingsWalletId: rule.destinationType === 'SAVINGS' ? rule.savingsWalletId : null,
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
          // Atomically claim the item so concurrent executors cannot both
          // call the provider (or log a spurious pending warning).
          const claimed = await this.prisma.splitRunItem.updateMany({
            where: { id: item.id, status: 'PENDING' },
            data: { status: 'PROCESSING' },
          });
          if (claimed.count === 0) continue;
          try {
            await this.transfers.initiate({
              userId,
              splitRunId: run.id,
              itemId: item.id,
              ruleId: item.sourceRuleId,
              amountKobo: item.amountKobo,
              beneficiary: {
                bankCode: item.beneficiary.bankCode,
                accountNumber: item.beneficiary.accountNumber,
                accountName: item.beneficiary.resolvedAccountName,
              },
            });
          } catch (error) {
            // If no transfer row was created, release the claim so another
            // attempt can retry; never leave a PENDING item silently stuck.
            const existing = await this.prisma.transfer.findUnique({
              where: { splitRunItemId: item.id },
              select: { id: true },
            });
            if (!existing) {
              await this.prisma.splitRunItem.updateMany({
                where: { id: item.id, status: 'PROCESSING' },
                data: { status: 'PENDING' },
              });
            }
            throw error;
          }
        }
      } catch {
        this.logger.warn('Split item execution deferred for retry');
      }
    }

    await this.transfers.refreshRunStatus(run.id);
  }

  private async executeSavings(
    userId: string,
    runId: string,
    item: {
      id: string;
      sourceRuleId: string;
      amountKobo: bigint;
      savingsWalletId: string | null;
    },
  ): Promise<void> {
    if (!item.savingsWalletId) return;
    const walletId = item.savingsWalletId;

    await this.prisma.$transaction(async (tx) => {
      const claimed = await tx.splitRunItem.updateMany({
        where: { id: item.id, status: 'PENDING' },
        data: { status: 'PROCESSING' },
      });
      if (claimed.count === 0) return;
      await this.ledger.ensureSavingsAccount(userId, walletId, tx);
      await this.ledger.postJournal(
        tx,
        savingsAllocationJournal({
          reference: splitItemReference(runId, item.sourceRuleId),
          splitRunId: runId,
          occurredAt: new Date(),
          amountKobo: item.amountKobo,
          collectionAccountCode: collectionAccountCode(userId),
          savingsAccountCode: savingsAccountCode(userId, walletId),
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
        ruleId: item.sourceRuleId,
        ruleName: item.ruleName,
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
