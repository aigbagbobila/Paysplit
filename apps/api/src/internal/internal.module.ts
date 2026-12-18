import { Module } from '@nestjs/common';
import { SplitsModule } from '../splits/splits.module';
import { InternalController } from './internal.controller';

@Module({
  imports: [SplitsModule],
  controllers: [InternalController],
})
export class InternalModule {}
