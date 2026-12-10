import { Injectable } from '@nestjs/common';
import { AccountsService } from '../accounts/accounts.service';
import type { SavingsWalletView } from '../accounts/accounts.service';
import { PayInsService } from '../payins/payins.service';
import type { PayInView } from '../payins/payins.service';
import { PrismaService } from '../prisma/prisma.service';
import { SplitEngineService } from '../splits/engine.service';
import type { SplitRunView } from '../splits/engine.service';

export interface DashboardView {
  collection: {
    status: string;
    accountName: string;
    bankName: string;
    maskedAccountNumber: string;
    balanceKobo: string;
  } | null;
  savings: { totalKobo: string; wallets: SavingsWalletView[] };
  schedule: { dayOfMonth: number; enabled: boolean; nextRunAt: Date; timezone: string } | null;
  recentRuns: SplitRunView[];
  recentPayIns: PayInView[];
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
    const [collection, wallets, schedule, runs, credits] = await Promise.all([
      this.accounts.getCollection(userId),
      this.accounts.listSavings(userId),
      this.prisma.paySchedule.findUnique({ where: { userId } }),
      this.engine.listRuns(userId),
      this.payIns.listForUser(userId, 5),
    ]);

    const totalKobo = wallets.reduce((total, wallet) => total + BigInt(wallet.balanceKobo), 0n);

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
      schedule: schedule
        ? {
            dayOfMonth: schedule.dayOfMonth,
            enabled: schedule.enabled,
            nextRunAt: schedule.nextRunAt,
            timezone: schedule.timezone,
          }
        : null,
      recentRuns: runs.slice(0, 5),
      recentPayIns: credits,
    };
  }
}
