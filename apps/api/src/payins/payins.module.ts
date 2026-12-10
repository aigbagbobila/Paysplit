import { Module } from '@nestjs/common';
import { PayInsService } from './payins.service';

@Module({
  providers: [PayInsService],
  exports: [PayInsService],
})
export class PayinsModule {}
