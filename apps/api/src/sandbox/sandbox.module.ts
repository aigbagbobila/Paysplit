import { Module } from '@nestjs/common';
import { AccountsModule } from '../accounts/accounts.module';
import { PayinsModule } from '../payins/payins.module';
import { SplitsModule } from '../splits/splits.module';
import { SandboxController } from './sandbox.controller';

@Module({
  imports: [AccountsModule, PayinsModule, SplitsModule],
  controllers: [SandboxController],
})
export class SandboxModule {}
