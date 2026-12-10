import {
  BadRequestException,
  Body,
  Controller,
  HttpCode,
  Inject,
  NotFoundException,
  Post,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import type { AuthenticatedUser } from '../auth/auth.types';
import { CurrentUser } from '../auth/current-user.decorator';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import { ENV } from '../config/env.module';
import type { Env } from '../config/env';
import { AccountsService } from '../accounts/accounts.service';
import { PayInsService } from '../payins/payins.service';
import { SplitEngineService } from '../splits/engine.service';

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
    private readonly engine: SplitEngineService,
  ) {}

  @Post('pay-ins/simulate')
  @HttpCode(202)
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @ApiOperation({
    summary: 'Simulate a salary credit (no provider funds move)',
    description:
      'Development/demo only. Runs the same pay-in and ledger path as the HePaid webhook, ' +
      'using a synthetic provider transaction id. Real sandbox credits come from paying the ' +
      'collection account at Monnify’s bank simulator.',
  })
  async simulate(
    @CurrentUser() user: AuthenticatedUser,
    @Body(new ZodValidationPipe(simulateSchema)) body: SimulateInput,
  ): Promise<{
    simulated: true;
    providerFundsMoved: false;
    payInId: string | null;
    duplicate: boolean;
    ignored: boolean;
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
      senderName: 'PaySplit Sandbox',
      senderAccountLast4: null,
      senderBankCode: null,
      occurredAt: new Date(),
      source: 'SANDBOX_SIM',
    });

    if (result.payInId && !result.ignored && !result.duplicate) {
      // Same automation as a real webhook, so the demo behaves like production.
      await this.engine.runForPayIn(result.payInId);
    }

    return { simulated: true, providerFundsMoved: false, ...result };
  }
}
