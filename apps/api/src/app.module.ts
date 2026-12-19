import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import { PostgresThrottlerStorage } from './common/postgres-throttler.storage';
import { AccountsModule } from './accounts/accounts.module';
import { AuditModule } from './audit/audit.module';
import { AuthModule } from './auth/auth.module';
import { BanksModule } from './banks/banks.module';
import { BeneficiariesModule } from './beneficiaries/beneficiaries.module';
import { EnvModule } from './config/env.module';
import { DashboardModule } from './dashboard/dashboard.module';
import { InternalModule } from './internal/internal.module';
import { JobsModule } from './jobs/jobs.module';
import { QueueModule } from './jobs/queue.module';
import { NotificationsModule } from './notifications/notifications.module';
import { SettingsModule } from './settings/settings.module';
import { StatementsModule } from './statements/statements.module';
import { HealthController, RootController } from './health.controller';
import { KycModule } from './kyc/kyc.module';
import { LedgerModule } from './ledger/ledger.module';
import { PayinsModule } from './payins/payins.module';
import { PrismaModule } from './prisma/prisma.module';
import { ProfileModule } from './profile/profile.module';
import { PrismaService } from './prisma/prisma.service';
import { HepaidModule } from './providers/hepaid/hepaid.module';
import { SandboxModule } from './sandbox/sandbox.module';
import { SplitsModule } from './splits/splits.module';
import { TransactionsModule } from './transactions/transactions.module';
import { TransfersModule } from './transfers/transfers.module';
import { WebhooksModule } from './webhooks/webhooks.module';

@Module({
  imports: [
    ThrottlerModule.forRootAsync({
      imports: [PrismaModule],
      inject: [PrismaService],
      useFactory: (prisma: PrismaService) => ({
        throttlers: [{ ttl: 60_000, limit: 100 }],
        storage: new PostgresThrottlerStorage(prisma),
      }),
    }),
    EnvModule,
    QueueModule,
    PrismaModule,
    AuditModule,
    LedgerModule,
    HepaidModule,
    AuthModule,
    AccountsModule,
    BeneficiariesModule,
    BanksModule,
    DashboardModule,
    SplitsModule,
    InternalModule,
    NotificationsModule,
    ProfileModule,
    SettingsModule,
    StatementsModule,
    TransactionsModule,
    TransfersModule,
    KycModule,
    PayinsModule,
    WebhooksModule,
    JobsModule,
    SandboxModule,
  ],
  controllers: [RootController, HealthController],
  providers: [{ provide: APP_GUARD, useClass: ThrottlerGuard }],
})
export class AppModule {}
