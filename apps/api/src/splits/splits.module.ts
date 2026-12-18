import { Module } from '@nestjs/common';
import { KycModule } from '../kyc/kyc.module';
import { TransfersModule } from '../transfers/transfers.module';
import { SplitEngineController } from './engine.controller';
import { SplitEngineService } from './engine.service';
import { RulesController, ScheduleController } from './rules.controller';
import { RulesService } from './rules.service';
import { SchedulerService } from './scheduler.service';

@Module({
  imports: [KycModule, TransfersModule],
  controllers: [RulesController, ScheduleController, SplitEngineController],
  providers: [RulesService, SplitEngineService, SchedulerService],
  exports: [RulesService, SplitEngineService, SchedulerService],
})
export class SplitsModule {}
