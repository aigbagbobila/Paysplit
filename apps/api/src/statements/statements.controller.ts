import {
  BadRequestException,
  Controller,
  Get,
  Header,
  Query,
  StreamableFile,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { AuthenticatedUser } from '../auth/auth.types';
import { CurrentUser } from '../auth/current-user.decorator';
import { StatementsService } from './statements.service';

function parseDate(value: string | undefined, field: string): Date | undefined {
  if (!value) return undefined;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    throw new BadRequestException({
      code: 'INVALID_DATE',
      message: `${field} must be an ISO date.`,
    });
  }
  return date;
}

@ApiTags('statements')
@ApiBearerAuth()
@Controller('statements')
export class StatementsController {
  constructor(private readonly statements: StatementsService) {}

  @Get('transactions.csv')
  @Header('Content-Type', 'text/csv; charset=utf-8')
  @Header('Content-Disposition', 'attachment; filename="paysplit-transactions.csv"')
  @ApiOperation({ summary: 'Download pay-ins and payouts as CSV' })
  transactions(
    @CurrentUser() user: AuthenticatedUser,
    @Query('from') from?: string,
    @Query('to') to?: string,
  ): Promise<string> {
    const range = { from: parseDate(from, 'from'), to: parseDate(to, 'to') };
    if (range.from && range.to && range.from > range.to) {
      throw new BadRequestException({
        code: 'INVALID_RANGE',
        message: 'from must be before to.',
      });
    }
    return this.statements.transactionsCsv(user.id, range);
  }

  @Get('transactions.pdf')
  @Header('Content-Type', 'application/pdf')
  @Header('Content-Disposition', 'attachment; filename="paysplit-transactions.pdf"')
  @ApiOperation({ summary: 'Download pay-ins and payouts as PDF' })
  async transactionsPdf(
    @CurrentUser() user: AuthenticatedUser,
    @Query('from') from?: string,
    @Query('to') to?: string,
  ): Promise<StreamableFile> {
    const range = { from: parseDate(from, 'from'), to: parseDate(to, 'to') };
    if (range.from && range.to && range.from > range.to) {
      throw new BadRequestException({
        code: 'INVALID_RANGE',
        message: 'from must be before to.',
      });
    }
    const pdf = await this.statements.transactionsPdf(user.id, range);
    return new StreamableFile(pdf);
  }
}
