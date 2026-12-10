import { Module } from '@nestjs/common';
import { SplitsModule } from '../splits/splits.module';
import { InternalController } from './internal.controller';
import { SchedulerService } from '../splits/scheduler.service';

@Module({
  imports: [SplitsModule],
  controllers: [InternalController],
  providers: [SchedulerService],
})
export class InternalModule {}
