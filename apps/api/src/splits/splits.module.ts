import { Module } from '@nestjs/common';
import { RulesController, ScheduleController } from './rules.controller';
import { RulesService } from './rules.service';

@Module({
  controllers: [RulesController, ScheduleController],
  providers: [RulesService],
  exports: [RulesService],
})
export class SplitsModule {}
