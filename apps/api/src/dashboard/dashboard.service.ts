import { Injectable } from '@nestjs/common';
import { AccountsService } from '../accounts/accounts.service';
import type { SavingsWalletView } from '../accounts/accounts.service';
import { PayInsService } from '../payins/payins.service';
import type { PayInView } from '../payins/payins.service';
import { PrismaService } from '../prisma/prisma.service';
import { SplitEngineService } from '../splits/engine.service';
import type { SplitRunView } from '../splits/engine.service';
import { nextRunAt } from '../splits/schedule';

export interface SalaryDistributionItem {
  destinationType: string;
  destinationId: string | null;
  ruleName: string;
  label: string;
  amountKobo: string;
  shareBps: number;
}

export interface SalaryDistributionView {
  payInId: string;
  occurredAt: Date;
  grossKobo: string;
  items: SalaryDistributionItem[];
  remainderKobo: string;
  remainderBps: number;
}

export interface CashFlowWindow {
  inflowKobo: string;
  outflowKobo: string;
  netKobo: string;
}

export interface DashboardView {
  collection: {
    status: string;
    accountName: string;
    bankName: string;
    maskedAccountNumber: string;
    balanceKobo: string;
  } | null;
  savings: { totalKobo: string; wallets: SavingsWalletView[] };
  totalWalletBalanceKobo: string;
  schedule: { dayOfMonth: number; enabled: boolean; nextRunAt: Date; timezone: string } | null;
  nextExpectedSplitDate: Date | null;
  salary: {
    employerName: string | null;
    expectedSalaryKobo: string | null;
    expectedPayday: number | null;
    lastPayInId: string | null;
    lastSalaryKobo: string | null;
    lastSalaryOccurredAt: Date | null;
  } | null;
  salaryDistribution: SalaryDistributionView | null;
  cashFlow: {
    last30Days: CashFlowWindow;
    last90Days: CashFlowWindow;
    lastSalary: {
      payInId: string;
      occurredAt: Date;
      grossKobo: string;
      netKobo: string;
      outflowKobo: string;
    } | null;
  };
  recentRuns: SplitRunView[];
  recentPayIns: PayInView[];
}

const DAY_MS = 86_400_000;

function bpsOf(amount: bigint, gross: bigint): number {
  if (gross <= 0n) return 0;
  const value = (amount * 10_000n) / gross;
  return Number(value > 10_000n ? 10_000n : value);
}

@Injectable()
export class DashboardService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly accounts: AccountsService,
    private readonly payIns: PayInsService,
    private readonly engine: SplitEngineService,
  ) {}

  async get(userId: string): Promise<DashboardView> {
    const now = new Date();
    const [collection, wallets, schedule, runs, credits, user, latestPayIn] = await Promise.all([
      this.accounts.getCollection(userId),
      this.accounts.listSavings(userId),
      this.prisma.paySchedule.findUnique({ where: { userId } }),
      this.engine.listRuns(userId),
      this.payIns.listForUser(userId, 5),
      this.prisma.user.findUnique({
        where: { id: userId },
        select: {
          employerName: true,
          expectedSalaryKobo: true,
          expectedPayday: true,
        },
      }),
      this.prisma.payIn.findFirst({
        where: { userId },
        orderBy: { occurredAt: 'desc' },
        include: {
          splitRun: {
            select: {
              id: true,
              status: true,
              remainderKobo: true,
              items: {
                orderBy: { priority: 'asc' },
                select: {
                  id: true,
                  ruleName: true,
                  destinationType: true,
                  beneficiaryId: true,
                  savingsWalletId: true,
                  amountKobo: true,
                  status: true,
                  beneficiary: { select: { label: true } },
                  savingsWallet: { select: { name: true } },
                  transfer: { select: { status: true } },
                },
              },
            },
          },
        },
      }),
    ]);

    const totalKobo = wallets.reduce((total, wallet) => total + BigInt(wallet.balanceKobo), 0n);

    const distribution = latestPayIn ? this.buildDistribution(latestPayIn) : null;

    const [last30, last90] = await Promise.all([
      this.cashFlowWindow(userId, new Date(now.getTime() - 30 * DAY_MS)),
      this.cashFlowWindow(userId, new Date(now.getTime() - 90 * DAY_MS)),
    ]);

    let lastSalaryOutflow = 0n;
    if (latestPayIn?.splitRun) {
      for (const item of latestPayIn.splitRun.items) {
        if (item.status !== 'SUCCEEDED') continue;
        if (item.destinationType === 'SAVINGS') {
          lastSalaryOutflow += item.amountKobo;
        } else if (
          item.transfer &&
          ['PENDING', 'PROCESSING', 'SUCCEEDED'].includes(item.transfer.status)
        ) {
          lastSalaryOutflow += item.amountKobo;
        }
      }
    }

    const nextExpectedSplitDate = schedule?.enabled
      ? schedule.nextRunAt
      : user?.expectedPayday
        ? nextRunAt(user.expectedPayday, now)
        : null;

    return {
      collection: collection
        ? {
            status: collection.status,
            accountName: collection.accountName,
            bankName: collection.bankName,
            maskedAccountNumber: `••••••${collection.accountNumber.slice(-4)}`,
            balanceKobo: collection.balanceKobo,
          }
        : null,
      savings: { totalKobo: totalKobo.toString(), wallets },
      totalWalletBalanceKobo: totalKobo.toString(),
      schedule: schedule
        ? {
            dayOfMonth: schedule.dayOfMonth,
            enabled: schedule.enabled,
            nextRunAt: schedule.nextRunAt,
            timezone: schedule.timezone,
          }
        : null,
      nextExpectedSplitDate,
      salary: user
        ? {
            employerName: user.employerName,
            expectedSalaryKobo: user.expectedSalaryKobo?.toString() ?? null,
            expectedPayday: user.expectedPayday,
            lastPayInId: latestPayIn?.id ?? null,
            lastSalaryKobo: latestPayIn?.grossKobo.toString() ?? null,
            lastSalaryOccurredAt: latestPayIn?.occurredAt ?? null,
          }
        : null,
      salaryDistribution: distribution,
      cashFlow: {
        last30Days: last30,
        last90Days: last90,
        lastSalary: latestPayIn
          ? {
              payInId: latestPayIn.id,
              occurredAt: latestPayIn.occurredAt,
              grossKobo: latestPayIn.grossKobo.toString(),
              netKobo: latestPayIn.netKobo.toString(),
              outflowKobo: lastSalaryOutflow.toString(),
            }
          : null,
      },
      recentRuns: runs.slice(0, 5),
      recentPayIns: credits,
    };
  }

  private buildDistribution(latestPayIn: {
    id: string;
    occurredAt: Date;
    grossKobo: bigint;
    splitRun: {
      remainderKobo: bigint;
      items: Array<{
        id: string;
        ruleName: string;
        destinationType: string;
        beneficiaryId: string | null;
        savingsWalletId: string | null;
        amountKobo: bigint;
        beneficiary: { label: string } | null;
        savingsWallet: { name: string } | null;
      }>;
    } | null;
  }): SalaryDistributionView {
    const gross = latestPayIn.grossKobo;
    const run = latestPayIn.splitRun;
    const items = (run?.items ?? []).map((item) => ({
      destinationType: item.destinationType,
      destinationId:
        item.destinationType === 'BENEFICIARY' ? item.beneficiaryId : item.savingsWalletId,
      ruleName: item.ruleName,
      label:
        item.destinationType === 'BENEFICIARY'
          ? (item.beneficiary?.label ?? item.ruleName)
          : (item.savingsWallet?.name ?? item.ruleName),
      amountKobo: item.amountKobo.toString(),
      shareBps: bpsOf(item.amountKobo, gross),
    }));
    const remainderKobo = run?.remainderKobo ?? gross;
    return {
      payInId: latestPayIn.id,
      occurredAt: latestPayIn.occurredAt,
      grossKobo: gross.toString(),
      items,
      remainderKobo: remainderKobo.toString(),
      remainderBps: bpsOf(remainderKobo, gross),
    };
  }

  private async cashFlowWindow(userId: string, from: Date): Promise<CashFlowWindow> {
    const [inflow, transfers, allocations] = await Promise.all([
      this.prisma.payIn.aggregate({
        where: { userId, occurredAt: { gte: from } },
        _sum: { grossKobo: true },
      }),
      this.prisma.transfer.aggregate({
        where: {
          userId,
          status: { in: ['PENDING', 'PROCESSING', 'SUCCEEDED'] },
          createdAt: { gte: from },
        },
        _sum: { amountKobo: true },
      }),
      this.prisma.splitRunItem.aggregate({
        where: {
          destinationType: 'SAVINGS',
          status: 'SUCCEEDED',
          updatedAt: { gte: from },
          splitRun: { userId },
        },
        _sum: { amountKobo: true },
      }),
    ]);
    const inflowKobo = inflow._sum.grossKobo ?? 0n;
    const outflowKobo = (transfers._sum.amountKobo ?? 0n) + (allocations._sum.amountKobo ?? 0n);
    return {
      inflowKobo: inflowKobo.toString(),
      outflowKobo: outflowKobo.toString(),
      netKobo: (inflowKobo - outflowKobo).toString(),
    };
  }
}
