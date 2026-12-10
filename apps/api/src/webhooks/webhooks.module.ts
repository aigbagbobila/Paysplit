import { Module } from '@nestjs/common';
import { PayinsModule } from '../payins/payins.module';
import { WebhookEventsService } from './webhook-events.service';
import { WebhooksController } from './webhooks.controller';

@Module({
  imports: [PayinsModule],
  controllers: [WebhooksController],
  providers: [WebhookEventsService],
})
export class WebhooksModule {}
