import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import type { DestinationType, RuleKind } from '@prisma/client';
import { allocate, validateSplitRules } from '@paysplit/shared';
import type { AllocationLine, AllocationRule, AllocationWarning } from '@paysplit/shared';
import { AuditService } from '../audit/audit.service';
import { NotificationsService } from '../notifications/notifications.service';
import { PrismaService } from '../prisma/prisma.service';
import type { PreviewRulesInput, ReplaceRulesInput, RuleDraft, ScheduleInput } from './rules.dto';
import { nextRunAt } from './schedule';

export interface RuleView {
  id: string;
  name: string;
  kind: RuleKind;
  fixedAmountKobo: string | null;
  percentBps: number | null;
  destinationType: DestinationType;
  priority: number;
  enabled: boolean;
  beneficiary: {
    id: string;
    label: string;
    resolvedAccountName: string;
    bankName: string;
    maskedAccountNumber: string;
  } | null;
  savingsWallet: { id: string; name: string } | null;
}

export interface PreviewLineView {
  ruleId: string;
  ruleName: string;
  priority: number;
  kind: RuleKind;
  destinationType: DestinationType;
  destination:
    | {
        type: 'BENEFICIARY';
        id: string;
        label: string;
        bankName: string;
        maskedAccountNumber: string;
      }
    | { type: 'SAVINGS'; id: string; name: string };
  requestedKobo: string;
  amountKobo: string;
  status: AllocationLine['status'];
  skipReason?: string;
}

export interface PreviewView {
  grossKobo: string;
  requestedKobo: string;
  allocatedKobo: string;
  remainderKobo: string;
  lines: PreviewLineView[];
  warnings: AllocationWarning[];
}

export interface ScheduleView {
  dayOfMonth: number;
  enabled: boolean;
  nextRunAt: Date;
  timezone: string;
}

interface BeneficiaryLite {
  id: string;
  label: string;
  resolvedAccountName: string;
  bankName: string;
  accountNumber: string;
}

interface SavingsLite {
  id: string;
  name: string;
}

interface ResolvedRule {
  draft: RuleDraft;
  priority: number;
  allocation: AllocationRule;
  destination: PreviewLineView['destination'];
}

function masked(accountNumber: string): string {
  return `••••••${accountNumber.slice(-4)}`;
}

@Injectable()
export class RulesService {
  private readonly logger = new Logger(RulesService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly notifications: NotificationsService,
  ) {}

  async list(userId: string): Promise<RuleView[]> {
    const rows = await this.prisma.splitRule.findMany({
      where: { userId },
      orderBy: { priority: 'asc' },
      include: {
        beneficiary: {
          select: {
            id: true,
            label: true,
            resolvedAccountName: true,
            bankName: true,
            accountNumber: true,
          },
        },
        savingsWallet: { select: { id: true, name: true } },
      },
    });

    return rows.map((row) => ({
      id: row.id,
      name: row.name,
      kind: row.kind,
      fixedAmountKobo: row.fixedAmountKobo?.toString() ?? null,
      percentBps: row.percentBps,
      destinationType: row.destinationType,
      priority: row.priority,
      enabled: row.enabled,
      beneficiary: row.beneficiary
        ? {
            id: row.beneficiary.id,
            label: row.beneficiary.label,
            resolvedAccountName: row.beneficiary.resolvedAccountName,
            bankName: row.beneficiary.bankName,
            maskedAccountNumber: masked(row.beneficiary.accountNumber),
          }
        : null,
      savingsWallet: row.savingsWallet
        ? { id: row.savingsWallet.id, name: row.savingsWallet.name }
        : null,
    }));
  }

  async replace(userId: string, input: ReplaceRulesInput): Promise<RuleView[]> {
    // An empty set is valid and clears every saved rule.
    const resolved = input.rules.length === 0 ? [] : await this.resolve(userId, input.rules);

    await this.prisma.$transaction(async (tx) => {
      await tx.splitRule.deleteMany({ where: { userId } });
      if (resolved.length === 0) return;
      await tx.splitRule.createMany({
        data: resolved.map((rule) => ({
          userId,
          name: rule.draft.name.trim(),
          kind: rule.draft.kind,
          fixedAmountKobo: rule.draft.kind === 'FIXED' ? rule.draft.fixedAmountKobo : null,
          percentBps: rule.draft.kind === 'PERCENT' ? rule.draft.percentBps : null,
          destinationType: rule.draft.destinationType,
          beneficiaryId:
            rule.draft.destinationType === 'BENEFICIARY' ? rule.draft.beneficiaryId : null,
          savingsWalletId:
            rule.draft.destinationType === 'SAVINGS' ? rule.draft.savingsWalletId : null,
          priority: rule.priority,
          enabled: rule.draft.enabled,
        })),
      });
    });

    await this.auditSafely({
      userId,
      actorType: 'USER',
      action: 'SPLIT_RULES_UPDATED',
      entityType: 'split_rules',
      after: { count: resolved.length },
    });

    await this.notifications.notify({
      userId,
      type: 'RULE_CHANGED',
      title: resolved.length === 0 ? 'Split rules cleared' : 'Split rules updated',
      body:
        resolved.length === 0
          ? 'No split rules are saved. Salary credits stay in your collection account until you add rules again.'
          : `Your next salary will be split across ${resolved.length} destination${resolved.length === 1 ? '' : 's'}.`,
    });

    return this.list(userId);
  }

  async preview(userId: string, input: PreviewRulesInput): Promise<PreviewView> {
    const resolved = await this.resolve(userId, input.rules);
    const byRuleId = new Map(resolved.map((rule) => [rule.allocation.id, rule]));
    const result = allocate(
      input.grossKobo,
      resolved.map((rule) => rule.allocation),
    );

    return {
      grossKobo: result.grossKobo.toString(),
      requestedKobo: result.requestedKobo.toString(),
      allocatedKobo: result.allocatedKobo.toString(),
      remainderKobo: result.remainderKobo.toString(),
      lines: result.lines.map((line) => {
        const rule = byRuleId.get(line.ruleId);
        return {
          ruleId: line.ruleId,
          ruleName: rule?.draft.name ?? 'Unknown rule',
          priority: line.priority,
          kind: line.kind,
          destinationType: line.destinationType,
          destination: rule?.destination ?? {
            type: 'SAVINGS',
            id: '',
            name: 'Unknown destination',
          },
          requestedKobo: line.requestedKobo.toString(),
          amountKobo: line.amountKobo.toString(),
          status: line.status,
          ...(line.skipReason ? { skipReason: line.skipReason } : {}),
        };
      }),
      warnings: result.warnings,
    };
  }

  async getSchedule(userId: string): Promise<ScheduleView | null> {
    const schedule = await this.prisma.paySchedule.findUnique({ where: { userId } });
    return schedule ? this.toScheduleView(schedule) : null;
  }

  async upsertSchedule(userId: string, input: ScheduleInput): Promise<ScheduleView> {
    const schedule = await this.prisma.paySchedule.upsert({
      where: { userId },
      create: {
        userId,
        dayOfMonth: input.dayOfMonth,
        enabled: input.enabled,
        nextRunAt: nextRunAt(input.dayOfMonth, new Date()),
      },
      update: {
        dayOfMonth: input.dayOfMonth,
        enabled: input.enabled,
        nextRunAt: nextRunAt(input.dayOfMonth, new Date()),
      },
    });

    await this.auditSafely({
      userId,
      actorType: 'USER',
      action: 'PAY_SCHEDULE_UPDATED',
      entityType: 'pay_schedule',
      entityId: schedule.id,
      after: { dayOfMonth: schedule.dayOfMonth, enabled: schedule.enabled },
    });

    return this.toScheduleView(schedule);
  }

  private toScheduleView(schedule: {
    dayOfMonth: number;
    enabled: boolean;
    nextRunAt: Date;
    timezone: string;
  }): ScheduleView {
    return {
      dayOfMonth: schedule.dayOfMonth,
      enabled: schedule.enabled,
      nextRunAt: schedule.nextRunAt,
      timezone: schedule.timezone,
    };
  }

  /**
   * Checks ownership of every destination, assigns priorities from the array
   * order and validates the drafts with the same allocator the engine uses.
   */
  private async resolve(userId: string, drafts: RuleDraft[]): Promise<ResolvedRule[]> {
    const beneficiaryIds = [
      ...new Set(
        drafts
          .filter((draft) => draft.destinationType === 'BENEFICIARY' && draft.beneficiaryId)
          .map((draft) => draft.beneficiaryId as string),
      ),
    ];
    const walletIds = [
      ...new Set(
        drafts
          .filter((draft) => draft.destinationType === 'SAVINGS' && draft.savingsWalletId)
          .map((draft) => draft.savingsWalletId as string),
      ),
    ];

    const [beneficiaries, wallets] = await Promise.all([
      beneficiaryIds.length === 0
        ? Promise.resolve([])
        : this.prisma.beneficiary.findMany({
            where: { userId, status: 'ACTIVE', id: { in: beneficiaryIds } },
            select: {
              id: true,
              label: true,
              resolvedAccountName: true,
              bankName: true,
              accountNumber: true,
            },
          }),
      walletIds.length === 0
        ? Promise.resolve([])
        : this.prisma.savingsWallet.findMany({
            where: { userId, archivedAt: null, id: { in: walletIds } },
            select: { id: true, name: true },
          }),
    ]);

    const beneficiaryById = new Map(
      (beneficiaries as BeneficiaryLite[]).map((row) => [row.id, row]),
    );
    const walletById = new Map((wallets as SavingsLite[]).map((row) => [row.id, row]));
    const resolved: ResolvedRule[] = [];

    drafts.forEach((draft, index) => {
      const priority = index + 1;

      if (draft.destinationType === 'BENEFICIARY') {
        const beneficiary = draft.beneficiaryId
          ? beneficiaryById.get(draft.beneficiaryId)
          : undefined;
        if (!beneficiary) {
          this.invalid([
            {
              path: `rules.${index}.beneficiaryId`,
              message: 'Choose one of your active recipients.',
            },
          ]);
        }
        resolved.push({
          draft,
          priority,
          allocation: this.toAllocation(draft, index),
          destination: {
            type: 'BENEFICIARY',
            id: beneficiary.id,
            label: beneficiary.label,
            bankName: beneficiary.bankName,
            maskedAccountNumber: masked(beneficiary.accountNumber),
          },
        });
        return;
      }

      const wallet = draft.savingsWalletId ? walletById.get(draft.savingsWalletId) : undefined;
      if (!wallet) {
        this.invalid([
          {
            path: `rules.${index}.savingsWalletId`,
            message: 'Choose one of your savings wallets.',
          },
        ]);
      }
      resolved.push({
        draft,
        priority,
        allocation: this.toAllocation(draft, index),
        destination: { type: 'SAVINGS', id: wallet.id, name: wallet.name },
      });
    });

    const issues = validateSplitRules(resolved.map((rule) => rule.allocation));
    if (issues.length > 0) {
      this.invalid(
        issues.map((issue) => {
          const index = resolved.findIndex((rule) => rule.allocation.id === issue.ruleId);
          return {
            path: index >= 0 ? `rules.${index}` : 'rules',
            message: issue.message,
          };
        }),
      );
    }

    return resolved;
  }

  private toAllocation(draft: RuleDraft, index: number): AllocationRule {
    const base = {
      id: `rule_${index}`,
      priority: index + 1,
      destinationType: draft.destinationType,
      enabled: draft.enabled,
    };

    if (draft.kind === 'FIXED') {
      return { ...base, kind: 'FIXED', fixedAmountKobo: draft.fixedAmountKobo ?? 0n };
    }
    return { ...base, kind: 'PERCENT', percentBps: draft.percentBps ?? 0 };
  }

  private invalid(details: Array<{ path: string; message: string }>): never {
    throw new BadRequestException({
      code: 'INVALID_RULES',
      message: 'Check the split rules and try again.',
      details,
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
