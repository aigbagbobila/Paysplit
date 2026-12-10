import { Module } from '@nestjs/common';
import { PayInsController } from './payins.controller';
import { PayInsService } from './payins.service';

@Module({
  controllers: [PayInsController],
  providers: [PayInsService],
  exports: [PayInsService],
})
export class PayinsModule {}
