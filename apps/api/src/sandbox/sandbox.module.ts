import { Module } from '@nestjs/common';
import { AccountsModule } from '../accounts/accounts.module';
import { PayinsModule } from '../payins/payins.module';
import { SandboxController } from './sandbox.controller';

@Module({
  imports: [AccountsModule, PayinsModule],
  controllers: [SandboxController],
})
export class SandboxModule {}
