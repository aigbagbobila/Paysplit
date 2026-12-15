import { Module } from '@nestjs/common';
import { PayinsModule } from '../payins/payins.module';
import { SplitsModule } from '../splits/splits.module';
import { TransfersModule } from '../transfers/transfers.module';
import { WebhookEventsService } from './webhook-events.service';
import { WebhooksController } from './webhooks.controller';

@Module({
  imports: [PayinsModule, TransfersModule, SplitsModule],
  controllers: [WebhooksController],
  providers: [WebhookEventsService],
  exports: [WebhookEventsService],
})
export class WebhooksModule {}
