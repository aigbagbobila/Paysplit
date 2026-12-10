import { Module } from '@nestjs/common';
import { KycModule } from '../kyc/kyc.module';
import { TransfersModule } from '../transfers/transfers.module';
import { SplitEngineController } from './engine.controller';
import { SplitEngineService } from './engine.service';
import { RulesController, ScheduleController } from './rules.controller';
import { RulesService } from './rules.service';

@Module({
  imports: [KycModule, TransfersModule],
  controllers: [RulesController, ScheduleController, SplitEngineController],
  providers: [RulesService, SplitEngineService],
  exports: [RulesService, SplitEngineService],
})
export class SplitsModule {}
