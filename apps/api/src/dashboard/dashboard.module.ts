import { Module } from '@nestjs/common';
import { AccountsModule } from '../accounts/accounts.module';
import { PayinsModule } from '../payins/payins.module';
import { SplitsModule } from '../splits/splits.module';
import { DashboardController } from './dashboard.controller';
import { DashboardService } from './dashboard.service';

@Module({
  imports: [AccountsModule, PayinsModule, SplitsModule],
  controllers: [DashboardController],
  providers: [DashboardService],
})
export class DashboardModule {}
