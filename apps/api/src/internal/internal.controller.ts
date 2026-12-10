import { Controller, Headers, HttpCode, Inject, Post, UnauthorizedException } from '@nestjs/common';
import { ApiExcludeController } from '@nestjs/swagger';
import { timingSafeEqual } from 'node:crypto';
import { Public } from '../auth/public.decorator';
import { ENV } from '../config/env.module';
import type { Env } from '../config/env';
import { SchedulerService } from '../splits/scheduler.service';
import type { TickResult } from '../splits/scheduler.service';

function secretMatches(provided: string | undefined, expected: string): boolean {
  if (!provided) return false;
  const left = Buffer.from(provided);
  const right = Buffer.from(expected);
  if (left.length !== right.length) return false;
  return timingSafeEqual(left, right);
}

@ApiExcludeController()
@Controller('internal')
export class InternalController {
  constructor(
    @Inject(ENV) private readonly env: Env,
    private readonly scheduler: SchedulerService,
  ) {}

  @Public()
  @Post('tick')
  @HttpCode(200)
  tick(@Headers('x-internal-tick-secret') secret?: string): Promise<TickResult> {
    if (!secretMatches(secret, this.env.INTERNAL_TICK_SECRET)) {
      throw new UnauthorizedException('Invalid tick secret');
    }
    return this.scheduler.tick();
  }
}
