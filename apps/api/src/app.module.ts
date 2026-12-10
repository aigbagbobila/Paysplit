import { Module } from '@nestjs/common';
import { EnvModule } from './config/env.module';
import { HealthController } from './health.controller';

@Module({
  imports: [EnvModule],
  controllers: [HealthController],
})
export class AppModule {}
