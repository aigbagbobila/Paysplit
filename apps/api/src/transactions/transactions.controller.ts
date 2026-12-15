import { Controller, Get, Param, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiQuery, ApiTags } from '@nestjs/swagger';
import type { AuthenticatedUser } from '../auth/auth.types';
import { CurrentUser } from '../auth/current-user.decorator';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import { listTransactionsSchema } from './transactions.dto';
import type { ListTransactionsInput } from './transactions.dto';
import { TransactionsService } from './transactions.service';
import type { TransactionDetailView, TransactionFeedView } from './transactions.service';

@ApiTags('transactions')
@ApiBearerAuth()
@Controller('transactions')
export class TransactionsController {
  constructor(private readonly transactions: TransactionsService) {}

  @Get()
  @ApiQuery({ name: 'type', required: false, enum: ['PAY_IN', 'TRANSFER', 'SAVINGS_ALLOCATION'] })
  @ApiQuery({ name: 'status', required: false })
  @ApiQuery({ name: 'from', required: false })
  @ApiQuery({ name: 'to', required: false })
  @ApiQuery({ name: 'destinationType', required: false, enum: ['WALLET', 'BENEFICIARY'] })
  @ApiQuery({ name: 'destinationId', required: false })
  @ApiQuery({ name: 'cursor', required: false })
  @ApiQuery({ name: 'limit', required: false })
  @ApiOperation({ summary: 'Unified incoming salary, payout and wallet-allocation feed' })
  list(
    @CurrentUser() user: AuthenticatedUser,
    @Query(new ZodValidationPipe(listTransactionsSchema)) query: ListTransactionsInput,
  ): Promise<TransactionFeedView> {
    return this.transactions.list(user.id, query);
  }

  @Get(':id')
  @ApiOperation({
    summary: 'Transaction detail with status timeline, provider reference and ledger entries',
  })
  detail(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
  ): Promise<TransactionDetailView> {
    return this.transactions.detail(user.id, id);
  }
}
