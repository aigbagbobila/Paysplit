import { Module } from '@nestjs/common';
import { AccountsModule } from '../accounts/accounts.module';
import { DOJAH_CLIENT, HttpDojahClient } from './dojah.client';
import { DISBURSEMENT_GATE, KycDisbursementGate } from './disbursement.gate';
import { DisbursementGuard } from './disbursement.guard';
import { KycController } from './kyc.controller';
import { KycService } from './kyc.service';

@Module({
  imports: [AccountsModule],
  controllers: [KycController],
  providers: [
    KycService,
    { provide: DOJAH_CLIENT, useClass: HttpDojahClient },
    { provide: DISBURSEMENT_GATE, useClass: KycDisbursementGate },
    DisbursementGuard,
  ],
  exports: [KycService, DISBURSEMENT_GATE, DisbursementGuard],
})
export class KycModule {}
