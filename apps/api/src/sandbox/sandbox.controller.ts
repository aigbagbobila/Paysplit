import {
  BadRequestException,
  Body,
  Controller,
  HttpCode,
  Get,
  Inject,
  NotFoundException,
  Post,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { formatKobo } from '@paysplit/shared';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import type { AuthenticatedUser } from '../auth/auth.types';
import { CurrentUser } from '../auth/current-user.decorator';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import { ENV } from '../config/env.module';
import type { Env } from '../config/env';
import { AccountsService } from '../accounts/accounts.service';
import { JobQueueService } from '../jobs/job-queue.service';
import { QUEUE_SPLIT_RUN } from '../jobs/queues';
import { NotificationsService } from '../notifications/notifications.service';
import { PayInsService } from '../payins/payins.service';

const simulateSchema = z.object({
  grossKobo: z
    .string()
    .regex(/^\d{1,15}$/, 'grossKobo must be a whole number of kobo')
    .transform((value) => BigInt(value))
    .refine((value) => value > 0n, 'grossKobo must be positive')
    .refine((value) => value <= 10_000_000_000n, 'grossKobo is above the provider cap'),
});

type SimulateInput = z.infer<typeof simulateSchema>;

@ApiTags('sandbox')
@ApiBearerAuth()
@Controller('sandbox')
export class SandboxController {
  constructor(
    @Inject(ENV) private readonly env: Env,
    private readonly accounts: AccountsService,
    private readonly payIns: PayInsService,
    private readonly notifications: NotificationsService,
    private readonly jobs: JobQueueService,
  ) {}

  @Get('status')
  @ApiOperation({ summary: 'Whether demo-only salary simulation is enabled in this environment' })
  status(): { enabled: boolean; demoOnly: true } {
    return { enabled: this.env.ENABLE_SANDBOX_SIMULATION, demoOnly: true };
  }

  @Post('pay-ins/simulate')
  @HttpCode(202)
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @ApiOperation({
    summary: 'Simulate a salary credit (demo-only, no provider funds move)',
    description:
      'DEMO ONLY. Demo action, enabled only when ENABLE_SANDBOX_SIMULATION=true. Runs the same pay-in, ' +
      'ledger and queued split path as a HePaid webhook using a synthetic provider ' +
      'transaction id, and clearly reports providerFundsMoved=false. Real sandbox credits ' +
      'come from paying the collection account at Monnify’s bank simulator; HePaid has no ' +
      'credit-simulation endpoint.',
  })
  async simulate(
    @CurrentUser() user: AuthenticatedUser,
    @Body(new ZodValidationPipe(simulateSchema)) body: SimulateInput,
  ): Promise<{
    simulated: true;
    demoOnly: true;
    providerFundsMoved: false;
    payInId: string | null;
    duplicate: boolean;
    ignored: boolean;
    message: string;
  }> {
    if (!this.env.ENABLE_SANDBOX_SIMULATION) {
      throw new NotFoundException();
    }

    const account = await this.accounts.findCollectionForUser(user.id);
    if (!account || account.status !== 'ACTIVE') {
      throw new BadRequestException({
        code: 'NO_COLLECTION_ACCOUNT',
        message: 'Provision the collection account before simulating a credit.',
      });
    }

    const transactionId = `sim_${randomUUID()}`;
    const result = await this.payIns.ingestCredit({
      virtualAccountReference: account.providerReference,
      providerTransactionId: transactionId,
      providerReference: transactionId,
      grossKobo: body.grossKobo,
      providerFeeKobo: 0n,
      netKobo: body.grossKobo,
      currency: 'NGN',
      senderName: 'PaySplit Demo (simulated)',
      senderAccountLast4: null,
      senderBankCode: null,
      occurredAt: new Date(),
      source: 'SANDBOX_SIM',
    });

    if (result.payInId && !result.ignored && !result.duplicate) {
      await this.notifications.notify({
        userId: user.id,
        type: 'PAY_IN_RECEIVED',
        title: 'Salary received (simulated)',
        body: `${formatKobo(body.grossKobo)} was simulated for this demo. No provider funds moved.`,
        metadata: { payInId: result.payInId },
      });
      // Same queued split path as a real HePaid credit webhook.
      await this.jobs.enqueue(QUEUE_SPLIT_RUN, { payInId: result.payInId });
    }

    return {
      simulated: true,
      demoOnly: true,
      providerFundsMoved: false,
      ...result,
      message:
        'Demo-only simulated credit (no provider funds moved). For a real sandbox credit, ' +
        'transfer from Monnify’s bank simulator to your Wema collection account.',
    };
  }
}
