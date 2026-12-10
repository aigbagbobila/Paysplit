import {
  BadRequestException,
  Controller,
  Headers,
  HttpCode,
  Inject,
  Post,
  Req,
  type RawBodyRequest,
} from '@nestjs/common';
import { ApiExcludeController } from '@nestjs/swagger';
import type { Request } from 'express';
import { z } from 'zod';
import { Public } from '../auth/public.decorator';
import { ENV } from '../config/env.module';
import type { Env } from '../config/env';
import { verifyHepaidSignature } from './hepaid-signature';
import { WebhookEventsService } from './webhook-events.service';

const envelopeSchema = z.object({
  id: z.string().min(1),
  type: z.string().min(1),
  data: z.unknown(),
});

@ApiExcludeController()
@Controller('webhooks')
export class WebhooksController {
  constructor(
    @Inject(ENV) private readonly env: Env,
    private readonly events: WebhookEventsService,
  ) {}

  @Public()
  @Post('hepaid')
  @HttpCode(200)
  async handle(
    @Req() request: RawBodyRequest<Request>,
    @Headers('hepaid-signature') signature?: string,
  ): Promise<{ received: true }> {
    const raw = request.rawBody;
    if (!raw) {
      throw new BadRequestException('Raw body unavailable');
    }
    if (!verifyHepaidSignature(raw, signature, this.env.HEPAID_WEBHOOK_SECRET)) {
      throw new BadRequestException('Invalid signature');
    }

    let payload: unknown;
    try {
      payload = JSON.parse(raw.toString('utf8'));
    } catch {
      throw new BadRequestException('Invalid payload');
    }

    const parsed = envelopeSchema.safeParse(payload);
    if (!parsed.success) {
      throw new BadRequestException('Invalid payload');
    }

    await this.events.handle({
      id: parsed.data.id,
      type: parsed.data.type,
      data: parsed.data.data,
    });
    return { received: true };
  }
}
