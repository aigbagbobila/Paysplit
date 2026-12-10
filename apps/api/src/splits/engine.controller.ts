import {
  BadRequestException,
  Controller,
  Get,
  Headers,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiHeader, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { AuthenticatedUser } from '../auth/auth.types';
import { CurrentUser } from '../auth/current-user.decorator';
import { DisbursementGuard } from '../kyc/disbursement.guard';
import { SplitEngineService } from './engine.service';
import type { SplitRunView } from './engine.service';

@ApiTags('splits')
@ApiBearerAuth()
@Controller('splits')
export class SplitEngineController {
  constructor(private readonly engine: SplitEngineService) {}

  @Post('run')
  @HttpCode(201)
  @UseGuards(DisbursementGuard)
  @ApiHeader({ name: 'Idempotency-Key', required: true })
  @ApiOperation({
    summary: 'Split the current collection balance with the saved rules',
    description:
      'Requires VERIFIED KYC. The same Idempotency-Key always returns the same run. ' +
      'Savings move by ledger entry; beneficiaries are paid through HePaid.',
  })
  run(
    @CurrentUser() user: AuthenticatedUser,
    @Headers('idempotency-key') idempotencyKey?: string,
  ): Promise<SplitRunView> {
    if (!idempotencyKey || idempotencyKey.trim().length < 8) {
      throw new BadRequestException({
        code: 'IDEMPOTENCY_KEY_REQUIRED',
        message: 'Send an Idempotency-Key header of at least 8 characters.',
      });
    }
    return this.engine.runManual(user.id, idempotencyKey.trim());
  }

  @Get('runs')
  @ApiOperation({ summary: 'Recent split runs' })
  list(@CurrentUser() user: AuthenticatedUser): Promise<SplitRunView[]> {
    return this.engine.listRuns(user.id);
  }

  @Get('runs/:id')
  @ApiOperation({ summary: 'One split run with item and transfer statuses' })
  get(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<SplitRunView> {
    return this.engine.getRun(user.id, id);
  }
}
