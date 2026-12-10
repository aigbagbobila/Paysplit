import { Controller, Get, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { AuthenticatedUser } from '../auth/auth.types';
import { CurrentUser } from '../auth/current-user.decorator';
import { PayInsService } from './payins.service';
import type { PayInView } from './payins.service';

@ApiTags('pay-ins')
@ApiBearerAuth()
@Controller('pay-ins')
export class PayInsController {
  constructor(private readonly payIns: PayInsService) {}

  @Get()
  @ApiOperation({ summary: 'Recent salary credits, newest first' })
  list(
    @CurrentUser() user: AuthenticatedUser,
    @Query('limit') limit?: string,
  ): Promise<PayInView[]> {
    const parsed = Number.parseInt(limit ?? '', 10);
    const take = Number.isFinite(parsed) ? Math.min(Math.max(parsed, 1), 50) : 20;
    return this.payIns.listForUser(user.id, take);
  }
}
