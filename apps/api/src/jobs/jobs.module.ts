import { Module } from '@nestjs/common';
import { AccountsModule } from '../accounts/accounts.module';
import { AuditModule } from '../audit/audit.module';
import { PayinsModule } from '../payins/payins.module';
import { SplitsModule } from '../splits/splits.module';
import { TransfersModule } from '../transfers/transfers.module';
import { WebhooksModule } from '../webhooks/webhooks.module';
import { BalanceReconcilerService } from './balance-reconciler.service';
import { PayInPollerService } from './payin-poller.service';
import { TransferReconcilerService } from './transfer-reconciler.service';
import { WorkerService } from './worker.service';

@Module({
  imports: [
    AccountsModule,
    AuditModule,
    PayinsModule,
    SplitsModule,
    TransfersModule,
    WebhooksModule,
  ],
  providers: [
    TransferReconcilerService,
    PayInPollerService,
    BalanceReconcilerService,
    WorkerService,
  ],
  exports: [
    TransferReconcilerService,
    PayInPollerService,
    BalanceReconcilerService,
    WorkerService,
  ],
})
export class JobsModule {}
