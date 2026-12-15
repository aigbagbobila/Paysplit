import { Controller, Get, Header, HttpCode, Param, ParseUUIDPipe, Post, StreamableFile } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { AuthenticatedUser } from '../auth/auth.types';
import { CurrentUser } from '../auth/current-user.decorator';
import { TransfersService } from './transfers.service';
import type { TransferDetailView, TransferView } from './transfers.service';

@ApiTags('transfers')
@ApiBearerAuth()
@Controller('transfers')
export class TransfersController {
  constructor(private readonly transfers: TransfersService) {}

  @Get(':id/receipt.pdf')
  @Header('Content-Type', 'application/pdf')
  @Header('Content-Disposition', 'attachment; filename="paysplit-payout-receipt.pdf"')
  @ApiOperation({ summary: 'PDF receipt for one payout' })
  async receiptPdf(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<StreamableFile> {
    const pdf = await this.transfers.getReceiptPdf(user.id, id);
    return new StreamableFile(pdf);
  }

  @Get(':id')
  @ApiOperation({ summary: 'Transfer detail with recipient and run' })
  get(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<TransferDetailView> {
    return this.transfers.getForUser(user.id, id);
  }

  @Post(':id/refresh')
  @HttpCode(200)
  @ApiOperation({ summary: 'Poll the provider for a transfer’s latest status' })
  refresh(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<TransferView> {
    return this.transfers.refreshForUser(user.id, id);
  }
}
