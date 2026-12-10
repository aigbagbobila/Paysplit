import { Module } from '@nestjs/common';
import { PayinsModule } from '../payins/payins.module';
import { TransfersModule } from '../transfers/transfers.module';
import { WebhookEventsService } from './webhook-events.service';
import { WebhooksController } from './webhooks.controller';

@Module({
  imports: [PayinsModule, TransfersModule],
  controllers: [WebhooksController],
  providers: [WebhookEventsService],
})
export class WebhooksModule {}
