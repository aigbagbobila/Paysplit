import { Controller, Get } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { HepaidBank } from '../providers/hepaid/hepaid.client';
import { BanksService } from './banks.service';

@ApiTags('banks')
@ApiBearerAuth()
@Controller('banks')
export class BanksController {
  constructor(private readonly banks: BanksService) {}

  @Get()
  @ApiOperation({ summary: 'Supported payout banks (cached for an hour)' })
  list(): Promise<HepaidBank[]> {
    return this.banks.list();
  }
}
